// Standalone preview build. No HTTP handler, no writes, no scheduled production job.
// node audit.mjs --test or node audit.mjs --read-only (see preview dependencies below).
import assert from 'node:assert/strict';
const key=process.env.PROPSTACK_API_KEY;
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
  const rows=d.data??d.events;
  total??=d.meta?.total_count;
  if(!Number.isInteger(total)||total>=10000||total!==d.meta.total_count||!Array.isArray(rows))throw Error('invalid total');
  for(const item of rows){
   if(!item.id||byId.has(item.id))throw Error('pagination drift');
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
async function launch(){const {default:chromium}=await import('@sparticuz/chromium');const {chromium:engine}=await import('playwright-core');return engine.launch({args:chromium.args.filter(a=>a!=='--single-process'),executablePath:await chromium.executablePath(),headless:true,env:{PATH:process.env.PATH,HOME:'/tmp',LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH||''}})}
async function pageText(browser,url){
 if(new URL(url).origin!=='https://crm.propstack.de') throw Error('origin');
 const page=await browser.newPage({locale:'de-DE',timezoneId:'Europe/Berlin',serviceWorkers:'block'});
 try{
 await page.route('**/*',route=>{
 const r=route.request(),u=new URL(r.url());
 const ok=r.method()==='GET'&&u.protocol==='https:'&&(u.hostname==='propstack.de'||u.hostname.endsWith('.propstack.de'))&&!['image','font','media'].includes(r.resourceType());
 return ok?route.continue():route.abort();
 });
 await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
 await page.waitForFunction(()=>/\d{1,2}:\d\d|nicht mehr verfügbar|ausgebucht/.test(document.body.innerText),null,{timeout:8000}).catch(()=>{});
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
 if(!shown.length||shown.length!==free.length||!free.every(t=>shown.includes(t)))return 'MISMATCH';
 return 'FREE'
}
function advice(states,marked){
 if(typeof marked!=='boolean')return 'REVIEW';
 if(states.includes('FREE'))return marked?'KEEP_ON':'SET';
 if(states.some(s=>s!=='FULL'))return 'REVIEW';
 return marked?'REMOVE':'KEEP_OFF'
}
async function audit(){
 const now=Date.now(),end=now+14*86400000;
 const active=await all('units',{expand:1,cf_telli_anrufassistent:'true'});
 if(active.some(u=>u.custom_fields?.telli_anrufassistent?.value!==true||!/^SLS\s*\d+$/.test(u.unit_id)))throw Error('scope');
 const browser=await launch(),cache=new Map(),report=[];
 try{
 for(const u of active){
 let states=[];
 try{
 const events=await all('events',{property:u.id,note_type:321136,ends_at_after:new Date(now).toISOString(),starts_at_before:new Date(end).toISOString()});
 for(const e of events){
 if(e.state==='cancelled'||Date.parse(e.ends_at)<=now||Date.parse(e.starts_at)>=end)continue;
 if(Number(e.note_type_id)!==321136||!e.mass_viewing_url){states.push('UNKNOWN');continue}
 if(!cache.has(e.id))cache.set(e.id,await pageText(browser,e.mass_viewing_url));
 states.push(compare(e,u.unit_id,cache.get(e.id),now,end))
 }
 }catch(err){states.push(/^HTTP_\d+$/.test(err.message)?err.message:'UNKNOWN');if(err.message==='HTTP_429')throw err}
 const marked=Array.isArray(u.group_ids)?u.group_ids.map(String).includes('769862'):undefined;
 report.push([u.id,u.unit_id,advice(states,marked),states.join('+')||'NONE']);
 await new Promise(resolve=>setTimeout(resolve,300))
 }
 }finally{await browser.close()}
 const check=await all('units',{expand:1,cf_telli_anrufassistent:'true'});
 assert.deepEqual(check.map(u=>u.id).sort(),active.map(u=>u.id).sort());
 console.log('SUMMARY',new Date(now).toISOString(),new Date(end).toISOString(),report.length,cache.size);
 for(let i=0;i<report.length;i+=7)console.log('RESULT',JSON.stringify(report.slice(i,i+7)))
}

function test(){
 const e={starts_at:'2027-01-07T15:00:00+01:00',ends_at:'2027-01-07T16:00:00+01:00',slot_step:30,max_participants_per_slot:1,viewings:[],mass_viewing:true,state:'neutral',mass_viewing_url:'fixture'};
 const testPage=s=>compare(e,'SLS 1',s,0,Infinity);
 assert.equal(testPage('SLS 1\n15:00\n15:30'),'FREE');
 assert.equal(testPage('SLS 10\n15:00\n15:30'),'MISMATCH');
 e.viewings.push({viewing_date:e.starts_at});
 assert.equal(testPage('SLS 1\n15:30 - 16:00\nTerminvorschlag abschicken'),'FREE');
 e.viewings.push({viewing_date:'2027-01-07T15:30:00+01:00'});
 assert.equal(testPage('SLS 1 nicht mehr verfügbar'),'FULL');
 assert.equal(testPage(''),'UNKNOWN');
 e.max_participants_per_slot=2;
 assert.equal(testPage('SLS 1\n15:00\n15:30'),'FREE');
 assert.equal(advice(['UNKNOWN'],true),'REVIEW');
 assert.equal(advice(['FULL','FREE'],false),'SET');
 assert.equal(advice([],true),'REMOVE');
 assert.equal(advice([],false),'KEEP_OFF');
 console.log('CHECK tests passed')
}
test();
if(process.argv.includes('--read-only')&&process.env.VERCEL_ENV==='preview'){
 try{await audit()}catch(e){console.error('ERROR audit stopped',/^(HTTP_\d+|NO_KEY|scope|invalid total|pagination drift|partial result)$/.test(e.message)?e.message:e.name);process.exitCode=1}
}
