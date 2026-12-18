import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {prepareMetaCapiContainer} from '../scripts/prepare-meta-capi-container.mjs';

const original = JSON.parse(await readFile(process.env.SLS_GTM_EXPORT || new URL('../../outputs/tracking-kampagnen-2026-11-06/gtm-v23-live.json',import.meta.url),'utf8'));
const generated = prepareMetaCapiContainer(original).containerVersion;
const draft = process.env.SLS_GTM_DRAFT ?
  JSON.parse(await readFile(process.env.SLS_GTM_DRAFT,'utf8')).containerVersion : generated;
assert.deepEqual(draft,generated,'The tested GTM file must match this generator and source');
const pixel = '1405430514770033';
const html = id=>draft.tag.find(t=>t.tagId===id).parameter.find(p=>p.key==='html').value.replace(/<\/?script>/g,'');
const page = html('85'), lead = html('95');

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function deferred(){
  let resolve,reject;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no});
  return {resolve,reject,promise};
}
function browser({marketing=true,href='https://sls.de/kontakt/?utm_campaign=Test&fbclid=abc123',referrer='https://sls.de/',storage=new Map()}={}) {
  const scripts=[], history=[], requests=[], request=Promise.resolve();
  const window=Object.assign(new EventTarget(),{
    location:{href}, AbortSignal,
    SLSConsent:{allowed:k=>k==='marketing'?marketing:k==='analytics',metaRevision:randomUUID(),
      version:'2026-11-27.meta-capi.1',metaStatus:200,metaReady:()=>request},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}
  });
  const reply=(values={},status=200)=>({ok:status===200,status,redirected:false,json:async()=>({
    ok:true,version:window.SLSConsent.version,marketing:true,matching:false,revision:window.SLSConsent.metaRevision,...values
  })});
  const serve=fn=>{window.fetch=async(path,options)=>{
    requests.push({path,options});
    if(path!=='/api/meta-consent/')throw Error('Unexpected request');
    return await fn(path,options);
  }};
  serve(()=>reply());
  const head={appendChild(s){s.parentNode=head;scripts.push(s)},removeChild(s){s.parentNode=null}};
  const document={referrer,createElement:()=>({}),head};
  const run = script=>vm.runInNewContext(script,{window,document,URL},{timeout:2000});
  const fire=()=>run(page);
  function sdk(){
    const script=scripts.at(-1);
    if(!script)return;
    if(window.fbq)window.fbq.callMethod=(...args)=>history.push(JSON.parse(JSON.stringify(args)));
    script.onload();
  }
  const init=async()=>{fire();await tick();sdk()};
  const send = (id=randomUUID(),type='contact',name='contact_request_success')=>run(lead
    .replace('{{SLS Relaunch | Meta Event ID}}',id)
    .replace('{{SLS Relaunch | Meta Lead Type}}',type)
    .replace('{{SLS Relaunch | Conversion Name}}',name));
  const calls = ()=>history;
  const blocked=()=>{
    assert.equal(scripts.length,0);
    assert.deepEqual(history,[]);
    for (const key of ['fbq','_fbq','__slsMetaPixel']) assert.equal(window[key],undefined);
  };
  return {window,document,init,fire,send,scripts,calls,storage,blocked,sdk,reply,serve,requests};
}

test('GTM pins the single pixel, suppresses automatic configuration and removes the fallback image',async ()=>{
  const b=browser();
  await b.init(); await b.init();
  assert.equal(b.scripts.length,1);
  assert.equal(b.scripts[0].src,'https://connect.facebook.net/en_US/fbevents.js');
  assert.deepEqual(b.calls(),[['set','autoConfig',false,pixel],['init',pixel],['trackSingle',pixel,'PageView']]);
  assert.doesNotMatch(JSON.stringify(draft),/1640129720298425|facebook\.com\/tr\?/);
  assert.equal(draft.tag.filter(t=>JSON.stringify(t.parameter).includes('fbevents.js')).length,1);
  assert.equal(draft.tag.filter(t=>JSON.stringify(t.parameter).includes('eventID:')).length,1);
  assert.deepEqual(draft.variable.slice(0,-2),original.containerVersion.variable);
  assert.deepEqual(draft.variable.slice(-2).map(t=>t.parameter.find(p=>p.key==='name').value),['sls_meta_event_id','sls_meta_lead_type']);
  assert.deepEqual(draft.customTemplate,original.containerVersion.customTemplate);
  for (const t of original.containerVersion.tag) {
    const current=draft.tag.find(v=>v.tagId===t.tagId);
    for(const key of ['firingTriggerId','blockingTriggerId','consentSettings']) assert.deepEqual(current[key],t[key]);
  }
});

test('GTM gates both tags on consent, URL and referrer and stops after withdrawal',async ()=>{
  for (const options of [{marketing:false},{href:'https://sls.de/?email=private%40example.invalid'},
    {href:'https://sls.de/?utm_campaign=private%40example.invalid'},{href:'https://sls.de/#token=private'},
    {referrer:'https://sls.de/?name=private'},{referrer:'https://sls.de/person%40example.invalid/'}]) {
    const b=browser(options);
    await b.init(); b.send();
    assert.equal(b.scripts.length,0); assert.deepEqual(b.calls(),[]);
  }
  const b=browser(); b.send();
  assert.deepEqual(b.calls(),[]);
  await b.init(); b.window.SLSConsent.metaRevision=null; b.send();
  b.window.SLSConsent.metaRevision=randomUUID(); b.window.SLSConsent.allowed=()=>false; b.send();
  assert.equal(b.calls().length,3);
});

test('GTM sends only seven reviewed types, no input fields, with UUIDs stable across reloads',async ()=>{
  const b=browser();
  await b.init();
  b.send('not-an-id'); b.send(randomUUID(),'name','contact_request_success'); b.send(randomUUID(),'guide','contact_request_success');
  assert.equal(b.calls().length,3);
  const pairs=[['contact','contact_request_success'],['owner','contact_request_success'],['buyerfinder','buyerfinder_request_success'],
    ['guide','guide_request_success'],['search_profile','search_profile_success'],['property_inquiry','property_inquiry_success'],['sales_report','sales_report_success']];
  const ids=pairs.map(()=>randomUUID());
  for (const [i,[type,name]] of pairs.entries()) {
    b.send(ids[i],type,name); b.send(ids[i],type,name);
    assert.deepEqual(b.calls().at(-1),['trackSingle',pixel,'Lead',{content_name:name,lead_type:type},{eventID:ids[i]}]);
  }
  assert.equal(b.calls().length,10);
  assert.deepEqual(JSON.parse(b.storage.get('sls-meta-lead-ids-v1')),ids);
  const reload=browser({storage:b.storage}); await reload.init(); reload.send(ids[0]);
  assert.equal(reload.calls().length,3);
  const blocked=browser(); delete blocked.window.sessionStorage; await blocked.init(); blocked.send(ids[0]); blocked.send(ids[0]);
  assert.equal(blocked.calls().length,4);
});

test('GTM rejects changed consent, duplicate or unreviewed Meta tags and preserves unrelated changes',()=>{
  for (const change of [
    cv=>cv.container.publicId='GTM-OTHER',
    cv=>cv.tag.find(t=>t.tagId==='95').consentSettings={consentStatus:'NOT_SET'},
    cv=>cv.trigger.find(t=>t.triggerId==='78').filter=[],
    cv=>cv.variable.find(t=>t.variableId==='93').type='c',
    cv=>cv.tag.push({...cv.tag.at(-1),name:'Another tag',tagId:'100'}),
    cv=>cv.customTemplate.push({name:'New Facebook template'}),
    cv=>cv.variable.push({variableId:'103',name:'sls_meta_event_id'})
  ]) {
    const modified=structuredClone(original);
    change(modified.containerVersion);
    assert.throws(()=>prepareMetaCapiContainer(modified));
  }
  const fresh=structuredClone(original);
  fresh.containerVersion.containerVersionId='24';
  fresh.containerVersion.tag[0].name='Unrelated Google Ads change';
  fresh.containerVersion.tag.at(-1).fingerprint='changed';
  const next=prepareMetaCapiContainer(fresh).containerVersion;
  assert.deepEqual(next.tag[0],fresh.containerVersion.tag[0]);
  assert.doesNotMatch(JSON.stringify(original),/sls_meta_event_id/);
});

test('85 waits for both the latest consent write and the same-origin readback, once per page',async()=>{
  const b=browser(), c=b.window.SLSConsent, post=deferred(), get=deferred(), json=deferred();
  c.metaStatus=0; c.metaRevision=null; c.metaReady=()=>post.promise;
  b.serve(()=>get.promise);
  for(let i=0;i<5;i++)b.fire();
  await tick();b.blocked();assert.equal(b.requests.length,0);
  c.metaStatus=200;c.metaRevision=randomUUID();
  await tick();b.blocked();assert.equal(b.requests.length,0);
  post.resolve();await tick();b.blocked();b.fire();
  assert.equal(b.requests.length,1);
  const {path,options}=b.requests[0];
  assert.equal(path,'/api/meta-consent/');
  assert.deepEqual([options.method,options.mode,options.credentials,options.cache,options.redirect],
    ['GET','same-origin','same-origin','no-store','error']);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(options.body,undefined);
  get.resolve({...b.reply(),json:()=>json.promise});await tick();b.blocked();
  json.resolve(await b.reply().json());await tick();
  assert.equal(b.scripts.length,1);assert.deepEqual(b.calls(),[]);
  assert.equal(b.window.fbq.queue.length,0);
  const id=randomUUID();b.send(id);b.send(id);
  assert.deepEqual(b.calls(),[]);
  b.fire(); b.sdk(); b.sdk(); b.fire(); await tick();
  assert.deepEqual(b.calls().map(x=>x[0]==='trackSingle'?x[2]:x[0]),['set','init','PageView','Lead']);
  assert.equal(b.calls()[3].at(-1).eventID,id);
  assert.equal(b.scripts.length,1);assert.equal(b.requests.length,1);
});

for (const [label,change] of [
  ['pending status despite a resolved promise',c=>c.metaStatus=0],
  ['HTTP 403 on initial confirmation',c=>c.metaStatus=403],
  ['origin check failure',c=>c.metaStatus='403 / Herkunft'],
  ['unavailable backend',c=>c.metaStatus=503],
  ['missing revision',c=>c.metaRevision=null],
  ['invalid revision',c=>c.metaRevision='bad'],
  ['synchronous exception',c=>c.metaReady=()=>{throw Error('offline')}],
  ['no promise',c=>c.metaReady=()=>null],
  ['unstable promise identity',c=>c.metaReady=()=>Promise.resolve()],
  ['transport failure',c=>{const p=Promise.reject(Error('offline'));c.metaReady=()=>p}],
  ['explicit refusal',c=>{const p=Promise.resolve({ok:false});c.metaReady=()=>p}]
])test('85 blocks '+label,async()=>{
  const b=browser();change(b.window.SLSConsent);await b.init();b.blocked();assert.equal(b.requests.length,0);
});

for(const [label,server] of [
  ['HTTP 403',b=>b.reply({},403)],
  ['server failure',b=>b.reply({},503)],
  ['redirect',b=>({...b.reply(),redirected:true})],
  ['network error',()=>{throw new TypeError('offline')}],
  ['timeout',()=>{throw new DOMException('timeout','TimeoutError')}],
  ['malformed JSON',b=>({...b.reply(),json:async()=>{throw SyntaxError()}})],
  ['unsuccessful body',b=>b.reply({ok:false})],
  ['missing cookie or session',b=>b.reply({revision:null,marketing:false})],
  ['different revision',b=>b.reply({revision:randomUUID()})],
  ['different consent version',b=>b.reply({version:'old'})],
  ['advanced matching returned',b=>b.reply({matching:true})],
  ['marketing not confirmed',b=>b.reply({marketing:false})]
])test('85 fails closed on readback with '+label,async()=>{
  const b=browser();b.serve(()=>server(b));await b.init();b.send();
  assert.equal(b.requests.length,1);b.blocked();
});

for (const [label,change] of [
  ['withdrawal',b=>b.window.SLSConsent.allowed=()=>false],
  ['withdraw and regrant before resolution',b=>{b.window.dispatchEvent(new Event('sls:consent-change'));b.window.SLSConsent.allowed=()=>true}],
  ['another consent sync',b=>{const p=Promise.resolve();b.window.SLSConsent.metaReady=()=>p}],
  ['replaced consent manager',b=>b.window.SLSConsent={...b.window.SLSConsent}],
  ['different revision',b=>b.window.SLSConsent.metaRevision=randomUUID()],
  ['disabled tracking',b=>b.window.SLSTracking={disabled:true}],
  ['cross-tab withdrawal',b=>b.window.dispatchEvent(Object.assign(new Event('storage'),{key:'sls-privacy-choice-v1'}))],
  ['page exit',b=>b.window.dispatchEvent(new Event('pagehide'))],
  ['changed URL',b=>b.window.location.href='https://sls.de/andere/'],
  ['unsafe referrer',b=>b.document.referrer='https://sls.de/?email=private']
])test('85 invalidates all waiting stages on '+label,async()=>{
  for (const phase of ['consent','readback','parse','sdk']) {
    const b=browser(),d=deferred(),c=b.window.SLSConsent;
    const valid=await b.reply().json();
    if(phase==='consent')c.metaReady=()=>d.promise;
    if(phase==='readback')b.serve(()=>d.promise);
    if(phase==='parse')b.serve(()=>({...b.reply(),json:()=>d.promise}));
    b.fire();await tick();
    if(phase==='sdk'){assert.equal(b.scripts.length,1);b.send();assert.equal(b.window.fbq.queue.length,0)}
    else b.blocked();
    change(b);d.resolve(phase==='readback'?b.reply(valid):valid);await tick();b.sdk();b.send();
    if(phase!=='sdk')b.blocked();
    assert.deepEqual(b.calls(),[]);assert.equal(b.window.__slsMetaPixel,undefined);
  }
});

test('85 stale success never supersedes a new request and a failed retry cannot replay leads',async()=>{
  const b=browser(),old=deferred(),next=deferred(),c=b.window.SLSConsent;
  c.metaRevision=null;c.metaReady=()=>old.promise;b.fire();b.send();
  c.metaReady=()=>next.promise;b.fire();b.send();
  c.metaRevision=randomUUID();old.resolve();await tick();b.blocked();
  next.resolve();await tick();b.sdk();assert.equal(b.scripts.length,1);assert.equal(b.calls().length,3);
  assert.equal(b.requests.length,1);
});

test('85 leaves existing pixels alone and never initializes after failed SDK load',async()=>{
  for(const name of ['fbq','_fbq','__slsMetaPixel']){
    const b=browser();const existing=()=>{};b.window[name]=existing;await b.init();
    assert.equal(b.window[name],existing);assert.equal(b.scripts.length,0);assert.equal(b.requests.length,0);
  }
  const b=browser();b.fire();await tick();b.send();b.scripts[0].onerror();b.sdk();
  assert.equal(b.window.__slsMetaPixel,undefined);assert.deepEqual(b.calls(),[]);
});

test('95 holds only verified receipts in memory and records them once after 85 is ready',async()=>{
  const b=browser(),get=deferred(),id=randomUUID();b.serve(()=>get.promise);
  b.fire();await tick();b.send(id);b.send(id);
  assert.equal(b.storage.size,0);b.blocked();
  get.resolve(b.reply());await tick();assert.equal(b.storage.size,0);
  b.sdk();b.send(id);
  assert.deepEqual(b.calls().map(r=>r[2]).slice(2),['PageView','Lead']);
  assert.deepEqual(JSON.parse(b.storage.get('sls-meta-lead-ids-v1')),[id]);
});
for(const phase of ['readback','sdk','consent-change'])test('95 never marks a pending lead as sent after failed '+phase,async()=>{
  const b=browser(),get=deferred(),id=randomUUID();b.serve(()=>get.promise);
  b.fire();await tick();b.send(id);assert.equal(b.storage.size,0);
  if(phase==='consent-change')b.window.dispatchEvent(new Event('sls:consent-change'));
  get.resolve(b.reply({},phase==='readback'?403:200));await tick();
  if(phase==='sdk')b.scripts[0].onerror();
  b.sdk();b.send(id);assert.deepEqual(b.calls(),[]);assert.equal(b.storage.size,0);
});

test('95 permits safe fragment navigation after initialization but rejects unsafe queries',async()=>{
  const b=browser();await b.init();
  b.window.location.href+='#pp-inquiry';b.send(randomUUID(),'property_inquiry','property_inquiry_success');
  assert.equal(b.calls().length,4);
  b.window.location.href='https://sls.de/?email=synthetic%40example.invalid';b.send();
  assert.equal(b.calls().length,4);
});

test('85 renews a retained marketing choice without replay and releases only new receipts',async()=>{
  const b=browser(),c=b.window.SLSConsent,stale=deferred(),latest=deferred(),oldId=randomUUID(),id=randomUUID();
  await b.init();
  function change(get){
    const p=Promise.resolve();c.metaReady=()=>p;c.metaRevision=randomUUID();
    b.serve(()=>get.promise);b.window.dispatchEvent(new Event('sls:consent-change'));
  }
  change(stale);await tick();b.send(oldId);const old=b.reply({revision:c.metaRevision});
  change(latest);await tick();b.send(id);stale.resolve(old);await tick();
  b.window.fbq('trackSingle',pixel,'PageView');
  assert.equal(b.storage.size,0);assert.equal(b.calls().length,3);
  latest.resolve(b.reply());await tick();b.send(id);
  assert.equal(b.requests.length,3);assert.equal(b.scripts.length,1);
  assert.deepEqual(b.calls().slice(2).map(row=>row[2]),['PageView','Lead']);
  assert.deepEqual(JSON.parse(b.storage.get('sls-meta-lead-ids-v1')),[id]);
});
test('85 reconfirms after page restore and drops leads on stale cookie without a second PageView',async()=>{
  for(const valid of [false,true]){
    const b=browser(),get=deferred();await b.init();b.serve(()=>get.promise);
    b.window.dispatchEvent(Object.assign(new Event('pagehide'),{persisted:true}));b.send();
    b.window.dispatchEvent(Object.assign(new Event('pageshow'),{persisted:true}));await tick();b.send();
    assert.equal(b.calls().length,3);assert.equal(b.requests.length,2);
    get.resolve(b.reply(valid?{}:{revision:randomUUID()}));await tick();
    assert.equal(b.calls().length,valid?4:3);assert.equal(b.scripts.length,1);
    assert.equal(b.calls().filter(row=>row[2]==='PageView').length,1);
  }
});

// Run the actual website code. Only DOM, network, GTM trigger and SDK are simulated.
const privacy=await readFile(new URL('../assets/privacy-consent.js',import.meta.url),'utf8');
const bridge=await readFile(new URL('../assets/sls-tracking.js',import.meta.url),'utf8');
function site(b,fetch,saved=false){
  const controls=new Map(),storage=new Map(),rev=randomUUID();
  let reloads=0;
  if(saved)storage.set('sls-privacy-choice-v1',JSON.stringify({version:'2026-11-27.meta-capi.1',
    at:Date.now()-100,media:false,maps:false,tools:false,analytics:false,clarity:false,marketing:true,comfort:false}));
  function control(key){
    if(!controls.has(key))controls.set(key,Object.assign(new EventTarget(),{focus(){}}));
    return controls.get(key);
  }
  const dialog=Object.assign(new EventTarget(),{setAttribute(){},querySelector:control,
    showModal(){this.open=true},close(){this.open=false}});
  const location=Object.assign(new URL(b.window.location.href),{reload(){reloads++}});
  const localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const document=Object.assign(b.document,{readyState:'complete',cookie:'',addEventListener(){},
    body:{append(){},classList:{add(){},remove(){}}},createElement:key=>key==='dialog'?dialog:{}});
  document.head.append=node=>assert.ok(node.src.startsWith('https://www.googletagmanager.com/'));
  const layer=b.window.dataLayer=[];
  layer.push=(...items)=>{
    const count=Array.prototype.push.apply(layer,items);
    for(const entry of items){
      if(entry.event==='sls_marketing_ready')b.fire();
      if(entry.event==='sls_marketing_conversion'&&entry.sls_meta_event_id)
        b.send(entry.sls_meta_event_id,entry.sls_meta_lead_type,entry.sls_conversion_name);
    }
    return count;
  };
  const ctx=vm.createContext({window:b.window,document,localStorage,location,URL,URLSearchParams,AbortSignal,
    sessionStorage:{length:0},fetch,CustomEvent:class extends Event{constructor(type,options){super(type);this.detail=options.detail}},
    MutationObserver:class{observe(){}}});
  vm.runInContext(privacy,ctx);vm.runInContext(bridge,ctx);
  const click=key=>control('[data-privacy-'+key+']').dispatchEvent(new Event('click'));
  const convert=(revision=rev)=>b.window.dispatchEvent(Object.assign(new Event('sls:conversion'),{detail:{
    event:'contact_request_success',meta:{revision,event_id:randomUUID(),type:'contact_request_success',lead_type:'contact'}}}));
  return {click,convert,rev,reloads:()=>reloads};
}

for (const saved of [true,false]) for(const status of [200,403,'offline','revoke']){
  test('site manager + tracking + 85/95: '+(saved?'stored GET':'new POST')+' / '+status,async()=>{
    const b=browser(),pending=deferred(),writes=[];
    const ui=site(b,async(path,options)=>{
      writes.push([path,options.method,options.body&&JSON.parse(options.body).marketing]);
      if(writes.length>1)return b.reply({marketing:false,revision:randomUUID()});
      return pending.promise;
    },saved);
    if(!saved){await tick();b.blocked();assert.equal(writes.length,0);ui.click('accept');}
    await tick();b.blocked();assert.equal(b.requests.length,0);
    assert.deepEqual(writes,[['/api/meta-consent/',saved?'GET':'POST',saved?undefined:true]]);
    ui.convert();
    if(status==='revoke')ui.click('reject');
    if(status==='offline')pending.reject(new TypeError('offline'));
    else pending.resolve(b.reply({revision:ui.rev},status==='revoke'?200:status));
    await b.window.SLSConsent.metaReady();await tick();b.sdk();ui.convert();
    if(status===200){
      assert.deepEqual(b.calls().slice(2).map(row=>row[2]),['PageView','Lead']);
      assert.equal(b.requests.length,1);assert.equal(b.scripts.length,1);
      ui.click('reject');ui.convert();await b.window.SLSConsent.metaReady();await tick();ui.convert();
      assert.equal(b.calls().length,5);assert.deepEqual(b.calls().at(-1),['consent','revoke']);
      assert.equal(ui.reloads(),1);
    }else{
      b.blocked();assert.equal(b.requests.length,0);
      if(status==='revoke'){
        assert.deepEqual(writes[1],['/api/meta-consent/','POST',false]);assert.equal(ui.reloads(),1);
      }
    }
  });
}
