import {AsyncLocalStorage} from 'node:async_hooks';
const diagnostics=new AsyncLocalStorage();
const key=process.env.PROPSTACK_API_KEY;
function reason(e){
 const msg=e?.message||'';
 if(/^(HTTP_\d{3}|invalid total|pagination drift|partial result|origin|NO_KEY|LOCK|LEDGER|TIMEOUT|CONFLICT|TAG|SCOPE|VERIFY|CHANGED|INVALID_EVENT|NO_LINK|BAD_RESPONSE|MISMATCH)$/.test(msg))return msg.replaceAll(' ','_');
 if(/Timeout|Abort/.test(e?.name)||/timeout/i.test(msg))return 'TIMEOUT';
 if(e instanceof SyntaxError)return 'INVALID_JSON';
 const code=e?.cause?.code;
 if(['ECONNRESET','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','UND_ERR_CONNECT_TIMEOUT'].includes(code))return code;
 return 'REQUEST_FAILED'
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function attempt(stage,id,fn,pause=sleep,log=console.log){
 for(let n=1;n<=3;n++){
  const start=Date.now();
  try{
   const result=await fn();
   if(n>1&&diagnostics.getStore())diagnostics.getStore().recovered++;
   if(n>1)log('DIAG',JSON.stringify({stage,id,n,reason:'RECOVERED',ms:Date.now()-start}));
   return result
  }catch(e){
   const code=reason(e);
   if(diagnostics.getStore())diagnostics.getStore().failedReads++;
   const again=n<3&&!/^(NO_KEY|origin|NO_LINK|INVALID_EVENT|HTTP_4(?!08|29))/.test(code);
   log('DIAG',JSON.stringify({at:new Date().toISOString(),stage,id,n,reason:code,ms:Date.now()-start,again}));
   if(!again)throw e;
   await pause(code==='HTTP_429'?15000*n:1000*2**n)
  }
 }
}
async function get(path,params={}){
 if(!key)throw Error('NO_KEY');
 const url=new URL('https://api.propstack.de/v1/'+path);url.search=new URLSearchParams(params);
 const r=await fetch(url,{headers:{'X-API-KEY':key},redirect:'error',signal:AbortSignal.timeout(18000)});
 if(!r.ok)throw Error('HTTP_'+r.status);
 return r.json()
}

async function all(path,params){
 const byId=new Map();let total;
 for(let page=1;page<=100;page++){
  const d=await get(path,{...params,with_meta:1,page,per:100});
  const rows=path==="events"?d.events:d.data;
  total??=d.meta?.total_count;
  if(!Number.isInteger(total)||total>=10000||total!==d.meta.total_count||!Array.isArray(rows))throw Error('invalid total');
  for(const item of rows){
   if(!Number.isSafeInteger(item.id)||byId.has(item.id))throw Error('pagination drift');
   byId.set(item.id,item)
  }
  if(byId.size===total)return [...byId.values()];
  if(!rows.length)break
 }
 throw Error('partial result')
}
const berlin=new Intl.DateTimeFormat('de-DE',{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit'});
function slots(e,now,until){
 const start=Date.parse(e.starts_at),end=Date.parse(e.ends_at),step=Number(e.slot_step)*60000,max=Number(e.max_participants_per_slot);
 if(!Number.isFinite(start+end)||end<=start||step<60000||!Number.isInteger(step)||!Number.isInteger(max)||max<1||end-start>86400000||!Array.isArray(e.viewings)||e.mass_viewing!==true||e.state!=='neutral')return null;
 const counts=new Map();
 for(const v of e.viewings){
 const t=Date.parse(v.viewing_date);
 if(!Number.isFinite(t)||t<start||t>=end||(t-start)%step)return null;
 counts.set(t,(counts.get(t)||0)+1)
 }
 let free=[];
 for(let t=start;t+step<=end;t+=step)if(t>now&&t<until&&(counts.get(t)||0)<max)free.push(berlin.format(t));
 return free
}
async function launch(){const {default:chromium}=await import('@sparticuz/chromium');const {chromium:engine}=await import('playwright-core');return engine.launch({args:chromium.args.filter(a=>a!=='--single-process'),executablePath:await chromium.executablePath(),headless:true,env:{PATH:process.env.PATH,HOME:'/tmp',FONTCONFIG_PATH:process.env.FONTCONFIG_PATH||'/tmp/fonts',LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH||''}})}
async function pageText(browser,url){
 if(new URL(url).origin!=='https://crm.propstack.de') throw Error('origin');
 const page=await browser.newPage({locale:'de-DE',timezoneId:'Europe/Berlin',serviceWorkers:'block'});
 try{
 const counts={},failures=new Set();
 page.on('pageerror',e=>failures.add(['SyntaxError','TypeError','ReferenceError','RangeError'].includes(e.name)?e.name:'pageerror'));
 page.on('response',r=>{const k=r.request().resourceType()+'_'+r.status();counts[k]=(counts[k]||0)+1});
 page.on('requestfailed',r=>{const code=r.failure()?.errorText?.match(/net::ERR_[A-Z_]+/)?.[0];if(code)failures.add(r.resourceType()+'_'+code)});
 await page.route('**/*',route=>{
 const r=route.request(),u=new URL(r.url());
 const ok=r.method()==='GET'&&u.protocol==='https:'&&(u.hostname==='propstack.de'||u.hostname.endsWith('.propstack.de'))&&!['image','font','media'].includes(r.resourceType());
 return ok?route.continue():route.abort();
 });
 const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
 if(!response?.ok())throw Error(response?"HTTP_"+response.status():"BAD_RESPONSE");
 await page.waitForFunction(()=>/\d{1,2}:\d\d|nicht mehr verfügbar|ausgebucht/.test(document.body.innerText),null,{timeout:10000}).catch(async err=>{
  const body=await page.locator('body').innerText({timeout:1500}).catch(()=>'');
  console.log('BOOKING_DIAG',JSON.stringify({counts,failures:[...failures],size:body.length,dom:await page.evaluate(()=>[document.body.textContent.length,document.querySelectorAll('button').length,/SLS\s*\d+/.test(document.body.textContent),/\d\d:\d\d/.test(document.body.textContent),document.fonts.status]).catch(()=>[]),sls:/SLS\s*\d+/.test(body),region:process.env.VERCEL_REGION}));
  throw err
 });
 return await page.locator('body').innerText()
 }finally{await page.close().catch(()=>{})}
}

function compare(e,unit,s,now,end){
 const free=slots(e,now,end);
 if(!free||!s||!e.mass_viewing_url)return 'UNKNOWN';
 const labels=s.match(/SLS\s*\d+\b/g)||[];
 if(!labels.some(x=>x.replace(/\s/g,'')===unit.replace(/\s/g,'')))return 'MISMATCH';
 if(/nicht mehr verfügbar|ausgebucht/i.test(s))return free.length?'MISMATCH':'FULL';
 const single=s.match(/(\d\d:\d\d)\s*[-–]\s*\d\d:\d\d/);
 let shown=single&&/Terminvorschlag abschicken/.test(s)?[single[1]]:s.split('\n').map(l=>l.trim()).filter(l=>/^\d\d:\d\d$/.test(l));
 if(new Set(shown).size!==shown.length||!shown.length||shown.length!==free.length||!free.every(t=>shown.includes(t)))return 'MISMATCH';
 return 'FREE'
}

const tag=769862;
const activeParams={expand:1,cf_telli_anrufassistent:'true'};
const markedParams={expand:1,archived:-1,group:tag};
function groups(u){
 const g=u.group_ids;
 if(!Array.isArray(g)||!g.every(x=>Number.isSafeInteger(x)&&x>0)||new Set(g).size!==g.length)throw Error('SCOPE');
 return g.slice().sort((a,b)=>a-b);
}
const marked=u=>groups(u).includes(tag);
const flag=u=>u.custom_fields?.telli_anrufassistent?.value;
function status(u){
 const name=u.property_status?.name?.trim();
 if(name==='Vermarktungspause')return 'PAUSE';
 if(u.archived===true)return 'ARCHIVED';
 if(flag(u)===false||u.confirmedOff===true)return 'DISABLED';
 if(!name||u.archived!==false)return 'UNKNOWN';
 if(name!=='Vermarktung')return 'INACTIVE';
 if(flag(u)!==true)return 'UNKNOWN';
 return 'ACTIVE'
}
function advice(states,on,kind='ACTIVE'){
 if(typeof on!=='boolean'||kind==='UNKNOWN')return 'REVIEW';
 if(kind==='ACTIVE'){
  if(states.some(s=>!['FREE','FULL'].includes(s)))return 'REVIEW';
  if(states.includes('FREE'))return on?'KEEP_ON':'SET'
 }
 return on?'REMOVE':'KEEP_OFF'
}
function same(a,b){
 return a.id===b.id&&a.unit_id===b.unit_id&&a.property_status?.name===b.property_status?.name&&
 a.archived===b.archived&&flag(a)===flag(b)&&groups(a).join()===groups(b).join()
}
async function scope(known=[]){
 const listed=await get('groups',{entity:'for_properties'});
 const tags=Array.isArray(listed)?listed:listed.data;
 if(!Array.isArray(tags)||!tags.some(g=>g.id===tag&&g.name==='telli – Freie Besichtigungstermine'))throw Error('TAG');
 const active=await all('units',activeParams),tagged=await all('units',markedParams),units=new Map();
 if(!active.length&&tagged.some(u=>flag(u)===true&&!u.archived))throw Error('SCOPE');
 for(const u of active){
  if(flag(u)!==true||u.archived!==false)throw Error('SCOPE');
  units.set(u.id,u)
 }
 // A fresh unit may expose the tag before the group search index does.
 const candidates=new Set(known);
 const recent=await get('units',{archived:-1,expand:1,sort_by:'updated_at',order:'desc',page:1,per:100,with_meta:1});
 if(!Array.isArray(recent.data))throw Error('SCOPE');
 for(const u of recent.data)if(u.group_ids?.includes(tag))candidates.add(u.id);
 const seen=new Set([...units.keys(),...tagged.map(u=>u.id)]);
 for(const id of candidates){
  if(seen.has(id))continue;
  const match=await all('units',{expand:1,archived:-1,property_ids:String(id)});
  if(!match.length){console.log('MISSING',id);continue}
  if(match.length!==1||match[0].id!==id)throw Error('SCOPE');
  const u=match[0];
  if(marked(u))tagged.push(u)
 }
 for(const u of tagged){
  if(!marked(u)||units.has(u.id)&&!same(u,units.get(u.id)))throw Error('CONFLICT');
  if(flag(u)===true&&!u.archived&&!units.has(u.id))throw Error('CONFLICT');
  if(flag(u)==null&&!u.archived&&active.length>0){
   const off=await all('units',{expand:1,property_ids:String(u.id),cf_telli_anrufassistent:'false'});
   u.confirmedOff=off.length===1&&same(off[0],u)
  }
  units.set(u.id,u)
 }
 for(const u of units.values()){
  if(!/^SLS\s*\d+$/.test(u.unit_id)||u.id<=0)throw Error('SCOPE');
  groups(u)
 }
 return [...units.values()].sort((a,b)=>Number(status(a)==='ACTIVE')-Number(status(b)==='ACTIVE'))
}
async function fresh(id){
 const list=await all('units',{expand:1,archived:-1,property_ids:String(id)});
 if(list.length!==1||list[0].id!==id)throw Error('CONFLICT');
 return list[0]
}
async function detail(id){
 const u=await get('units/'+id,{expand:1});
 if(u.id!==id||!Array.isArray(u.property_groups))throw Error('VERIFY');
 return groups({group_ids:u.property_groups.map(g=>g.id)})
}
function nextGroups(u,action){
 if(action==='SET'&&!marked(u)&&status(u)==='ACTIVE')return [...groups(u),tag].sort((a,b)=>a-b);
 if(action==='REMOVE'&&marked(u)&&status(u)!=='UNKNOWN')return groups(u).filter(v=>v!==tag);
 throw Error('CONFLICT')
}
async function update(u,action){
 const current=await attempt('before',u.id,()=>fresh(u.id));
 if(!same(u,current)||groups(current).join()!==(await detail(u.id)).join())throw Error('CONFLICT');
 if(u.confirmedOff&&flag(current)==null)current.confirmedOff=true;
 const expected=nextGroups(current,action);
 const r=await fetch('https://api.propstack.de/v1/units/'+u.id,{
  method:'PUT',redirect:'error',signal:AbortSignal.timeout(15000),
  headers:{'X-API-KEY':key,'Content-Type':'application/json'},
  body:JSON.stringify({property:{group_ids:expected}})
 });
 if(!r.ok)throw Error('HTTP_'+r.status);
 await attempt('verify',u.id,async()=>{
  if(expected.join()!==(await detail(u.id)).join())throw Error('VERIFY')
 });
 console.log('VERIFIED',u.unit_id,action)
}
async function eventsFor(id,now,end){
 const rows=await attempt('events',id,()=>all('events',{property:id,note_type:321136,ends_at_after:new Date(now).toISOString(),starts_at_before:new Date(end).toISOString()}));
 return rows.filter(e=>e.state!=='cancelled'&&!(Date.parse(e.ends_at)<=now||Date.parse(e.starts_at)>=end))
}
function fingerprint(rows){
 return JSON.stringify(rows.map(e=>[e.id,e.property?.id,e.note_type_id,e.state,e.mass_viewing,e.starts_at,e.ends_at,e.slot_step,e.max_participants_per_slot,e.mass_viewing_url,e.viewings?.map(v=>v.viewing_date).sort()]).sort((a,b)=>a[0]-b[0]))
}
async function run(write=false,ledger){
 return diagnostics.run({failedReads:0,recovered:0},()=>processUnits(write,ledger))
}
async function processUnits(write,ledger){
 const now=Date.now(),end=now+336*3600000;
 const units=await attempt('scope',0,()=>scope(ledger?.ids)),report=[];
 if(write)await ledger.track(units.map(u=>u.id));
 let browser,errors=0;
 const started=new Date(now).toISOString();
 console.log('START',started,units.length,write?'LIVE':'CHECK');
 try{
  for(const u of units){
   if(Date.now()-now>245000)throw Error('TIMEOUT');
   const kind=status(u),states=[];
   let events=[];
   if(kind==='ACTIVE'){
    try{
     events=await eventsFor(u.id,now,end);
     for(const e of events){
      try{
       if(!Number.isSafeInteger(e.property?.id)||Number(e.note_type_id)!==321136||!slots(e,now,end))throw Error('INVALID_EVENT');
       if(!e.mass_viewing_url)throw Error('NO_LINK');
       const state=await attempt('booking',u.id,async()=>{
        if(!browser?.isConnected())browser=await launch();
        const body=await pageText(browser,e.mass_viewing_url);
        const label=compare(e,u.unit_id,body,now,end);
        if(label!=='FREE'&&label!=='FULL')throw Error('MISMATCH');
        return label
       });
       states.push(state)
      }catch(e){states.push('ERROR_'+reason(e));if(e.message==='HTTP_429')throw e}
     }
    }catch(e){if(e.message==='HTTP_429')throw e;states.push('ERROR_'+reason(e))}
   }
   let action=advice(states,marked(u),kind);
   if(action==='SET'||action==='REMOVE'){
    try{
     if(kind==='ACTIVE'&&fingerprint(events)!==fingerprint(await eventsFor(u.id,now,end)))throw Error('CHANGED');
     if(write)await update(u,action);
     else if(!same(u,await fresh(u.id))||groups(u).join()!==(await detail(u.id)).join())throw Error('CONFLICT')
    }catch(e){
     console.log('ISSUE',u.unit_id,action,reason(e));
     if(!['CHANGED','CONFLICT'].includes(e.message))throw e;
     states.push('ERROR_'+reason(e));action='REVIEW'
    }
   }
   if(action==='REVIEW')errors++;
   report.push([u.unit_id.replace(/\s/g,''),kind,states.join('+')||(kind==='ACTIVE'?'NONE':'SKIP'),action]);
   await sleep(300)
  }
 }finally{if(browser)await browser.close().catch(()=>{})}
 const after=await attempt('final',0,()=>scope(units.filter(u=>marked(u)).map(u=>u.id)));
 const map=new Map(after.map(u=>[u.unit_id.replace(/\s/g,''),u]));
 const drift=[];
 for(const [name,kind,,action] of report){
  const u=map.get(name);map.delete(name);
  if(!u&&['KEEP_OFF','REMOVE'].includes(action)&&!['PAUSE','ACTIVE'].includes(kind))continue;
  if(!u||status(u)!==kind||write&&action!=='REVIEW'&&marked(u)!==['SET','KEEP_ON'].includes(action))drift.push(name)
 }
 for(const name of map.keys())drift.push(name);
 const summary={started,...diagnostics.getStore(),live:write,n:report.length,errors,drift,elapsed:Date.now()-now};
 for(const [name,kind,state,action] of report){
  for(const k of [kind,action,...(state==='NONE'?['NONE']:state.includes('FREE')?['FREE']:state.startsWith('FULL')&&!state.includes('ERROR')?['FULL']:[])])summary[k]=(summary[k]||0)+1
 }
 if(write)await ledger.record(summary,report,after.map(u=>u.id));
 console.log('RESULT '+JSON.stringify(report));
 console.log('SUMMARY '+JSON.stringify(summary));
 return summary
}
export {reason,attempt,compare,slots,advice,status,nextGroups,run,update,scope,marked};
