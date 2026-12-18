// Regression tests. No HTTP listener, real browser, network, CRM, email, GTM or Meta SDK.
// The production-shaped environment below consists only of per-test synthetic values.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import propertyPage from '../api/property-page.js';
import inquiry, {createInquiryHandler,secureInquiry} from '../api/propstack-test-inquiry.js';
import consent from '../api/meta-consent.js';
import {securityStore,claimScript,finishScript,rateScript} from '../lib/form-security.mjs';
import {META_CONSENT_VERSION,buildMetaEvent,validEventId} from '../lib/meta-conversions.mjs';

const asset = name => readFileSync(new URL('../assets/'+name,import.meta.url),'utf8');
const detail = asset('propstack-preview.js');
const security = asset('form-security.js').replace('export async function formFetch','async function formFetch');
const tracking = asset('sls-tracking.js');
// Run the actual submit listener without evaluating the unrelated gallery or map.
const start = detail.indexOf('const reportedInquiryEvents = new Set();');
const end = detail.indexOf('if(floorplanImages.length)',start);
assert.ok(start > 0 && end > start);
assert.match(detail,/import\('\/assets\/form-security\.js'\).*module\.formFetch/);
const listener = detail.slice(start,end);
const path = '/api/propstack-test-inquiry/';
const listing = {id:123,title:'Wohnung in Essen',city:'Essen',zip_code:'45127',marketing_type:'BUY',
  archived:false,status:{id:7,name:'Vermarktung'},price:150000,rs_type:'APARTMENT',images:[]};
const fields = {firstName:'Synthetic',lastName:'Offline',email:'synthetic@example.invalid',phone:'000123456',privacy:'on'};
const formBody = {...fields,propertyId:'123',privacy:true,ownerInterest:false};
const active = {id:'123',inquiryEnabled:true,inquiryTestMode:false};
const response = (data,status=200) => ({status,ok:status>=200 && status<300,json:async()=>data});

function redis(values,command) {
  const [op,key,value,...args] = command;
  if (op === 'GET') return values.get(key) ?? null;
  if (op === 'SET' && /^(sls:meta:consent:|sls:security:review:last$)/.test(key)) {
    values.set(key,value);
    return 'OK';
  }
  assert.equal(op,'EVAL');
  const [record,second,third,alias] = args.slice(0,value);
  const [fingerprint,state,ttl] = args.slice(value);
  if (key === rateScript) {
    const n = (values.get(record) || 0)+1;
    values.set(record,n);
    return n;
  }
  assert.equal(value,4);
  assert.match(alias,/^sls:forms:result:/);assert.notEqual(alias,record);
  if (key === claimScript) {
    if (values.has(record)) return ['existing',values.get(record)];
    if (values.has(alias)) return ['legacy',''];
    if (values.has(second) && values.get(second)!==fingerprint) return ['changed',''];
    if (values.has(third)) return ['busy',''];
    assert.equal(state,'86400');
    assert.equal(ttl,'600');
    values.set(record,'{"pending":true}');
    values.set(alias,'{"pending":true}');
    values.set(second,fingerprint);
    values.set(third,fingerprint);
    return ['claimed',''];
  }
  assert.equal(key,finishScript);
  if (values.get(second) === fingerprint) values.delete(second);
  if (state==='release') {
    values.delete(record);
    values.delete(alias);
    values.delete(third);
  } else {
    assert.equal(ttl,'86400');
    values.set(record,state);
  }
  return 1;
}

function fixture(t,options={}) {
  const original = process.env;
  const env = {
    NODE_ENV:'production', VERCEL_ENV:'production', META_CONSENT_SECRET:randomUUID(),
    META_CAPI_ENABLED:'false', META_ADVANCED_MATCHING_ENABLED:'false',
    KV_REST_API_URL:'https://synthetic.invalid', KV_REST_API_TOKEN:randomUUID(),
    PROPSTACK_PUBLIC_API_KEY:randomUUID(), PROPSTACK_INQUIRY_API_KEY:randomUUID(), PROPSTACK_INQUIRY_SOURCE_ID:'42'
  };
  if (options.preview) Object.assign(env,{VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'preview/sls-meta-capi-20261217'});
  if(options.environment)env.VERCEL_ENV=options.environment;
  if(options.mode)env.PROPSTACK_INQUIRY_MODE=options.mode;
  const host = env.VERCEL_ENV==='preview' ? 'sls-website-test.vercel.app' : 'sls.de';
  const base = {host,origin:'https://'+host,'content-type':'application/json','user-agent':'QA-Client','x-vercel-forwarded-for':'192.0.2.3'};
  const values = new Map(), writes=[], attempts=[], failures=[], posts=[], events=[];
  let cookie,revision;
  process.env=env;
  t.after(() => {
    process.env=original;
    // The application catches several upstream errors. Never let it swallow a fixture violation.
    assert.deepEqual(failures,[]);
  });
  t.mock.method(console,'warn',()=>{});
  t.mock.method(console,'error',()=>{});
  function guarded(fn) {
    return async (...args) => {
      try { return await fn(...args); }
      catch { failures.push('Unexpected request or fixture contract violation'); throw Error('Offline fixture rejected call'); }
    };
  }
  t.mock.method(globalThis,'fetch',guarded(async (url,init={}) => {
    if (url===env.KV_REST_API_URL) {
      assert.equal(init.method,'POST');
      assert.ok(init.headers.Authorization==='Bearer '+env.KV_REST_API_TOKEN);
      return response({result:redis(values,JSON.parse(init.body))});
    }
    const u = new URL(url);
    assert.equal(u.origin,'https://api.propstack.de');
    const route = (init.method||'GET')+' '+u.pathname;
    attempts.push(route);
    const read = ['GET /v1/property_statuses','GET /v1/units','GET /v1/units/123'].includes(route);
    assert.ok(init.headers['X-API-KEY']===(read?env.PROPSTACK_PUBLIC_API_KEY:env.PROPSTACK_INQUIRY_API_KEY));
    switch (route) {
      case 'GET /v1/property_statuses': return response([listing.status]);
      case 'GET /v1/units':
        assert.equal(u.searchParams.get('property_ids'),'123');
        return response({data:options.unavailable?[]:[listing]});
      case 'GET /v1/units/123': return response(listing);
      case 'GET /v1/contacts':
        assert.equal(u.searchParams.get('email'),fields.email);
        return response({data:options.createContact?[]:[{id:17,first_name:fields.firstName,last_name:options.conflict?'Other':fields.lastName}]});
      case 'POST /v1/contacts':
        writes.push(JSON.parse(init.body));
        return response({id:17});
      case 'GET /v1/contacts/17': return response({id:options.badContact?18:17});
      case 'GET /v1/client_properties':
        assert.equal(u.searchParams.get('client_id'),'17');
        assert.equal(u.searchParams.get('property_id'),'123');
        if (options.dealFailure) return response({},503);
        return response({data:options.newDeal && !writes.some(x=>x.task)?[]:[{id:77}]});
      case 'POST /v1/tasks':
        writes.push(JSON.parse(init.body));
        await options.onTask?.();
        return response(options.taskBody??{id:81,activity_id:91},options.taskStatus??201);
      case 'GET /v1/tasks/81':
        return response(options.taskRead??{},options.taskReadStatus??200);
      case 'GET /v1/activities/91':
        return response(options.activity??{id:91,activatable_type:'Task',activatable:{id:81,client_source_id:options.otherSource?43:42}},options.activityStatus??200);
      default: assert.fail('Unexpected provider operation');
    }
  }));

  async function invoke(handler,req) {
    const res={headers:{},code:200,
      setHeader(k,v){this.headers[k.toLowerCase()]=v;},
      status(code){this.code=code;return this;},
      json(body){this.data=body;return this;},
      end(body){this.data=body;return this;}};
    await handler(req,res);
    return res;
  }
  function keyOf(body) {
    const data=Object.fromEntries(Object.keys(body).sort().map(key=>[key,body[key]]));
    const hash=securityStore().hash('propstack-test-inquiry:'+JSON.stringify(data));
    return 'sls:forms:result:'+hash;
  }
  const headers = () => ({...base,...(cookie?{cookie}:{})});
  async function grant(allowed=true) {
    const res=await invoke(consent,{method:'POST',headers:headers(),
      body:{version:META_CONSENT_VERSION,marketing:allowed,matching:false}});
    assert.equal(res.code,200);
    cookie=res.headers['set-cookie'].split(';')[0];
    revision=res.data.revision;
  }
  async function property() {
    const res=await invoke(propertyPage,{method:'GET',headers:headers(),url:'/immobilie/wohnung-in-essen-essen-123/'});
    assert.equal(res.code,200);
    return JSON.parse(res.data.match(/id="pp-server-data" type="application\/json">([\s\S]*?)<\/script>/)[1]).property;
  }
  async function token() {
    const res=await invoke(inquiry,{method:'GET',headers:headers(),query:{formSecurity:'1'}});
    assert.equal(res.code,200);
    return res.data.securityToken;
  }
  async function submit(body,config={}) {
    const securityToken=config.token??await token();
    const metaRevision=Object.hasOwn(config,'revision')?config.revision:revision;
    const version=Object.hasOwn(config,'version')?config.version:'2';
    const req={method:'POST',headers:{...headers(),...(version?{'x-sls-inquiry-version':version}:{}),...(metaRevision?{'x-sls-meta-consent':metaRevision}:{})},
      body:{...body,securityToken}};
    const res=await invoke(config.handler??inquiry,req);
    posts.push({req,res});
    return res;
  }
  function browser(p,{marketing=true,analytics=false,demo=false,answer}={}) {
    const w=new EventTarget();
    w.SLSConsent={allowed:key=>key==='marketing'?marketing:key==='analytics'&&analytics,
      metaReady:async()=>{},get metaRevision(){return revision;}};
    w.addEventListener('sls:conversion',e=>events.push(e.detail));
    let onSubmit;
    const status={},button={},form={reset(){},querySelector:s=>s==='[role=status]'?status:button,
      addEventListener(name,fn){assert.equal(name,'submit');onSubmit=fn;}};
    const request=guarded(async (url,init) => {
      assert.equal(init.credentials,'same-origin');
      if (url===path+'?formSecurity=1' && !init.method) return response({securityToken:await token()});
      assert.equal(url,path);
      assert.equal(init.method,'POST');
      const body=JSON.parse(init.body);
      assert.equal(init.headers['X-SLS-Inquiry-Version'],'2');
      if(answer)return answer;
      const res=await submit(body,{token:body.securityToken,version:init.headers['X-SLS-Inquiry-Version'],revision:init.headers['X-SLS-Meta-Consent']});
      return response(res.data,res.code);
    });
    // An inert script element keeps the real tracking bridge offline. No SDK is loaded.
    const document={readyState:'complete',title:'Test',referrer:'',createElement:()=>({}),head:{append(){}}};
    const context={window:w,document,location:new URL('https://'+host+'/immobilie/wohnung-in-essen-essen-123/'),
      URL,URLSearchParams,CustomEvent,AbortSignal,fetch:request,p,demo,$:()=>form,
      FormData:class {entries(){return Object.entries(fields);}}};
    runInNewContext(tracking+'\n'+security+'\nconst secureFormFetch=formFetch;\n'+listener,context);
    return {
      async send(){await onSubmit({currentTarget:form,preventDefault(){}});return status.textContent;},
      leads:()=>w.dataLayer.filter(x=>x.sls_meta_event_id),
      analytics:()=>w.dataLayer.filter(x=>x.event==='property_inquiry_success')
    };
  }
  return {attempts,posts,writes,values,events,property,submit,grant,browser,token,keyOf};
}

test('real production SSR, submit and bridge confirm one activity and acknowledge receipt only',async t=>{
  const f=fixture(t);
  await f.grant();
  const property=await f.property();
  assert.equal(property.inquiryEnabled,true);
  assert.equal(property.inquiryTestMode,false);
  const browser=f.browser(property,{analytics:true});
  const status=await browser.send();
  assert.match(status,/eingegangen/);
  assert.doesNotMatch(status,/Exposé|E-Mail|versandt|zugesandt/);
  const [{req,res}]=f.posts;
  assert.equal(req.body.testMode,false);
  assert.equal(res.code,200);
  assert.equal(res.data.status,'received');
  assert.equal(res.data.activityVerified,true);
  assert.equal(res.data.portalInquiryTriggered,true);
  assert.equal(f.writes.length,1);
  assert.ok(f.writes[0].task);
  assert.equal(f.attempts.filter(x=>x.startsWith('POST')).length,1);
  assert.equal(res.data.meta.event_id,browser.leads()[0].sls_meta_event_id);
  assert.equal(browser.analytics().length,1);
  assert.equal(browser.leads().length,1);
});

test('missing mode in the rendered property never defaults to a live submission',async t=>{
  const f=fixture(t);
  const p={...active};delete p.inquiryTestMode;
  assert.match(await f.browser(p).send(),/neu/);
  assert.deepEqual(f.posts,[]);assert.deepEqual(f.attempts,[]);
});

test('live mode verifies handler and receipt across retries',async t=>{
  const f=fixture(t,{createContact:true,newDeal:true});
  await f.grant();
  const p={...active};
  const browser=f.browser(p);
  await browser.send();
  await browser.send();
  assert.equal(f.posts.length,2);
  const [{req,res},retry]=f.posts;
  assert.equal(req.body.testMode,false);
  assert.equal(res.code,200);
  assert.equal(res.data.portalInquiryTriggered,true);
  assert.equal(res.data.activityVerified,true);
  assert.equal(res.data.dealDetected,true);
  assert.equal(res.data.hadDealBefore,false);
  assert.equal(res.data.contactReused,false);
  assert.equal(res.data.contactId,undefined);
  assert.equal(res.data.inquiryId,undefined);
  assert.equal(f.writes.length,2);
  assert.equal(f.writes[0].client.email,fields.email);
  assert.deepEqual(f.writes[1].task.client_ids,[17]);
  assert.deepEqual(f.writes[1].task.property_ids,[123]);
  assert.ok(f.writes[1].task.body.includes(fields.email));
  const {meta}=res.data;
  assert.ok(validEventId(meta.event_id));
  assert.equal(meta.type,'property_inquiry_success');
  assert.equal(meta.lead_type,'property_inquiry');
  assert.equal(meta.revision,req.headers['x-sls-meta-consent']);
  assert.ok(req.body.securityToken!==retry.req.body.securityToken);
  assert.equal(retry.res.data.meta.event_id,meta.event_id);
  assert.equal(retry.res.data.replayed,true);
  assert.equal(f.events.length,1);
  assert.equal(browser.leads().length,1);
  // Pure payload builder only. CAPI is disabled, so no delivery is attempted.
  const event=buildMetaEvent(req,meta,{matching:false});
  assert.equal(event.event_name,'Lead');
  assert.equal(event.event_id,browser.leads()[0].sls_meta_event_id);
  assert.equal(event.custom_data.lead_type,'property_inquiry');
  assert.deepEqual(Object.keys(event.user_data).sort(),['client_ip_address','client_user_agent']);
  const serialized=JSON.stringify([event,browser.leads(),f.events]);
  for (const value of [fields.email,fields.phone,fields.firstName,fields.lastName,req.body.securityToken])
    assert.ok(!serialized.includes(value));
});

test('direct API rejects missing or nonboolean testMode before Propstack',async t=>{
  const f=fixture(t);
  for (const extra of [{},{testMode:null},{testMode:'false'},{testMode:0}]) {
    const res=await f.submit({...formBody,...extra});
    assert.equal(res.code,400);
    assert.equal(res.data.meta,undefined);
  }
  assert.deepEqual(f.attempts,[]);
});

test('demo and disabled forms never start a submission',async t=>{
  const f=fixture(t);
  await f.browser(active,{demo:true}).send();
  await f.browser({...active,inquiryEnabled:false}).send();
  assert.equal(f.posts.length,0);
  assert.equal(f.values.size,0);
});

test('isolated preview rejects both modes before any CRM read or write',async t=>{
  const f=fixture(t,{preview:true});
  for (const testMode of [true,false]) {
    const res=await f.submit({...formBody,testMode});
    assert.equal(res.code,403);
    assert.equal(res.data.meta,undefined);
  }
  assert.deepEqual(f.attempts,[]);
});

test('statistics only allow the independent event, never a Meta receipt or later backfill',async t=>{
  const f=fixture(t);
  await f.grant(false);
  const browser=f.browser(active,{marketing:false,analytics:true});
  await browser.send();
  assert.equal(browser.analytics().length,1);
  assert.equal(browser.leads().length,0);
  assert.equal(f.posts[0].req.headers['x-sls-meta-consent'],undefined);
  assert.equal(f.posts[0].res.data.meta,undefined);
  await f.grant();
  const retry=await f.submit({...formBody,testMode:false});
  assert.equal(retry.data.meta,undefined);
  assert.equal(f.writes.length,1);
});

test('a revoked revision cannot recover the cached receipt',async t=>{
  const f=fixture(t);
  await f.grant();
  const body={...formBody,testMode:false};
  const first=await f.submit(body);
  assert.ok(first.data.meta);
  await f.grant(false);
  const retry=await f.submit(body,{revision:first.data.meta.revision});
  assert.equal(retry.code,200);
  assert.equal(retry.data.meta,undefined);
  assert.equal(f.writes.length,1);
});

for (const [label,options,code,writes] of [
  ['unavailable listing',{unavailable:true},404,0],
  ['identity conflict',{conflict:true},409,0],
  ['contact created but verification failed',{createContact:true,badContact:true},502,1],
  ['task request rejected after contact creation',{createContact:true,taskStatus:503},502,2]
]) test(label+' yields no conversion',async t=>{
  const f=fixture(t,options);
  await f.grant();
  const browser=f.browser(active);
  await browser.send();
  assert.equal(f.posts[0].res.code,code);
  assert.equal(f.posts[0].res.data.meta,undefined);
  assert.equal(f.writes.length,writes);
  assert.equal(f.events.length,0);
  if (code>=500) {
    await browser.send();
    assert.equal(f.posts[1].res.code,409);
    assert.equal(f.writes.length,writes);
    assert.ok(f.values.has('sls:security:review:last'));
  }
});

const verifiedLink={id:91,activatable_id:81,activatable_type:'Task'};
for (const [label,options] of [
  ['empty task response',{taskBody:{},dealFailure:true}],
  ['zero ID',{taskBody:{id:0}}],
  ['boolean ID',{taskBody:{id:true}}],
  ['failed activity lookup',{activityStatus:503}],
  ['wrong activity source',{otherSource:true}],
  ['different activity ID',{activity:{...verifiedLink,id:92,source_id:42}}],
  ['missing activity ID',{activity:{...verifiedLink,id:undefined,source_id:42}}],
  ['missing source',{activity:{...verifiedLink}}],
  ['activity for other property',{activity:{...verifiedLink,source_id:42,task:{property_ids:[124]}}}],
  ['activity for other contact',{activity:{...verifiedLink,source_id:42,client_ids:[18]}}],
  ['wrong automation category',{activity:{...verifiedLink,source_id:42,task:{note_type_id:4711}}}]
]) test('unverifiable task stays pending and cannot trigger success, Meta or retry: '+label,async t=>{
  const f=fixture(t,options);
  await f.grant();
  const browser=f.browser(active,{analytics:true});
  const status=await browser.send();
  const [{res}]=f.posts;
  assert.equal(res.code,502);
  assert.equal(res.data.status,'review_required');
  assert.equal(res.data.ok,false);
  assert.equal(res.data.portalInquiryTriggered,false);
  assert.equal(res.data.meta,undefined);
  assert.deepEqual(f.events,[]);
  assert.equal(browser.leads().length,0);
  assert.equal(browser.analytics().length,0);
  assert.match(status,/nicht bestätigt/);
  assert.doesNotMatch(status,/zugesandt|eingegangen/);
  const retry=await f.submit({...formBody,testMode:false});
  assert.equal(retry.code,409);
  assert.equal(f.writes.length,1);
  assert.ok(f.values.has('sls:security:review:last'));
});

test('a concurrent duplicate is blocked while the first task is pending',async t=>{
  let pending;
  const body={...formBody,testMode:false};
  const f=fixture(t,{onTask:async()=>{pending=await f.submit(body);}});
  await f.grant();
  const first=await f.submit(body);
  assert.equal(first.code,200);
  assert.equal(pending.code,409);
  assert.equal(pending.data.meta,undefined);
  assert.equal(f.writes.length,1);
});

test('mode changes with fresh tokens cannot duplicate an existing task or replay a live receipt in test mode',async t=>{
  const f=fixture(t);
  await f.grant();
  const send=testMode=>f.submit({...formBody,testMode});
  assert.equal((await send(true)).code,409);
  assert.equal(f.attempts.length,0);
  const first=await send(false);
  assert.equal(first.code,200);
  assert.ok(first.data.meta);
  assert.ok(first.data.hadDealBefore);
  process.env.PROPSTACK_INQUIRY_MODE='test';
  const simulation=await send(true);
  assert.equal(simulation.data.status,'simulated');
  assert.equal(simulation.data.meta,undefined);
  const spoofed=await send(false);
  assert.equal(spoofed.code,409);
  assert.equal(spoofed.data.meta,undefined);
  process.env.PROPSTACK_INQUIRY_MODE='live';
  const repeated=await send(false);
  assert.equal(repeated.data.meta.event_id,first.data.meta.event_id);
  assert.equal(f.writes.length,1);
});

const withOwner={...formBody,ownerInterest:true,ownerStreet:'Testweg',ownerHouseNumber:'1',
  ownerCity:'Teststadt',ownerZip:'00000',ownerType:'HOUSE'};

for(const options of [{environment:'preview',mode:'live'},{environment:'development'},{mode:'test'}]){
  test('test mode validates only, including owner requests, without CRM or mail: '+JSON.stringify(options),async t=>{
    const f=fixture(t,options);
    await f.grant();
    let calls=0;
    const ownerFlow={prepare(){calls++},async run(){calls++}};
    const handler=secureInquiry(createInquiryHandler({ownerFlow}));
    const res=await f.submit({...withOwner,testMode:true},{handler});
    assert.equal(res.code,200);
    assert.deepEqual(res.data,{ok:true,status:'simulated',testMode:true,portalInquiryTriggered:false});
    assert.equal((await f.submit({...withOwner,testMode:false},{handler})).code,409);
    assert.equal((await f.submit({...withOwner,testMode:true,ownerZip:'x'},{handler})).code,400);
    const browser=f.browser({...active,inquiryTestMode:true},{analytics:true});
    assert.match(await browser.send(),/Testdaten geprüft/);
    assert.deepEqual(f.attempts,[]);
    assert.deepEqual(f.events,[]);
    assert.equal(calls,0);
    assert.equal([...f.values.keys()].some(key=>key.startsWith('sls:forms:result:')),false);
  });
}

test('live owner processing does not start after an ambiguous task',async t=>{
  const f=fixture(t,{taskBody:{}});
  let calls=0;
  const ownerFlow={prepare(){},async run(){calls++}};
  const handler=secureInquiry(createInquiryHandler({ownerFlow}));
  const res=await f.submit({...withOwner,testMode:false},{handler});
  assert.equal(res.code,502);
  assert.equal(calls,0);
  assert.equal(f.writes.length,1);
});

test('owner failure leaves the confirmed buyer receipt intact and is never resubmitted',async t=>{
  const f=fixture(t);
  await f.grant();
  let called=0;
  const ownerFlow={prepare(){},async run(){called++;throw Error('Synthetic owner failure');}};
  const handler=secureInquiry(createInquiryHandler({ownerFlow}));
  const res=await f.submit({...withOwner,testMode:false},{handler});
  const retry=await f.submit({...withOwner,testMode:false},{handler});
  assert.equal(called,1);
  assert.equal(res.code,200);
  assert.equal(res.data.ownerInquiryStatus,'review_required');
  assert.equal(res.data.portalInquiryTriggered,true);
  assert.equal(res.data.meta.event_id,retry.data.meta.event_id);
  assert.equal(f.writes.length,1);
});

test('no marketing selection: the request succeeds without any Meta receipt',async t=>{
  const f=fixture(t);
  const browser=f.browser(active,{marketing:false});
  await browser.send();
  assert.equal(f.writes.length,1);
  assert.equal(f.posts[0].res.code,200);
  assert.equal(f.posts[0].res.data.meta,undefined);
  assert.equal(f.events[0].event,'property_inquiry_success');
  assert.equal(browser.leads().length,0);
  assert.equal(browser.analytics().length,0);
});

test('missing form privacy acceptance blocks even a marketing-authorized request',async t=>{
  const f=fixture(t);
  await f.grant();
  const res=await f.submit({...formBody,testMode:false,privacy:false});
  assert.equal(res.code,400);
  assert.equal(res.data.meta,undefined);
  assert.equal(f.attempts.length,0);
});

test('revocation while Propstack is processing prevents browser release without replaying the task',async t=>{
  const f=fixture(t,{onTask:()=>f.grant(false)});
  await f.grant();
  const browser=f.browser(active);
  await browser.send();
  assert.equal(f.posts[0].res.code,200);
  assert.equal(f.posts[0].res.data.meta,undefined);
  assert.equal(browser.leads().length,0);
  assert.equal(f.writes.length,1);
});

test('a different form body with the same token is rejected before a second CRM write',async t=>{
  const f=fixture(t);
  const token=await f.token();
  const first=await f.submit({...formBody,testMode:false},{token});
  const changed=await f.submit({...formBody,testMode:true},{token});
  assert.equal(first.code,200);
  assert.equal(changed.code,409);
  assert.equal(changed.data.meta,undefined);
  assert.equal(f.writes.length,1);
});

for(const oldMode of [true,false])for(const pending of [true,false]){
  test('legacy record blocks re-submission and stale Meta receipts, previous mode='+oldMode+', pending='+pending,async t=>{
    const f=fixture(t);
    await f.grant();
    const previous={ok:true,portalInquiryTriggered:true,activityVerified:false,
      meta:{event_id:randomUUID(),type:'property_inquiry_success',lead_type:'property_inquiry'}};
    f.values.set(f.keyOf({...formBody,testMode:oldMode}),JSON.stringify(pending?{pending:true}:{status:200,body:previous}));
    const attempt=await f.submit({...formBody,testMode:false});
    assert.equal(attempt.code,409);assert.equal(attempt.data.meta,undefined);
    assert.deepEqual(f.attempts,[]);assert.deepEqual(f.writes,[]);
  });
}

test('successful live claim protects both legacy keys, discards IDs and keeps the original event ID',async t=>{
  const f=fixture(t);
  await f.grant();
  const live={...formBody,testMode:false};
  const first=await f.submit(live);
  const old=JSON.parse(f.values.get(f.keyOf({...live,testMode:true})));
  assert.deepEqual(old,{pending:true});
  const current=JSON.parse(f.values.get(f.keyOf(live)));
  assert.equal(current.body.status,'received');
  for(const field of ['email','firstName','lastName','phone','inquiryId','contactId','sourceId','dealId'])
    assert.equal(current.body[field],undefined);
  assert.equal(current.body.meta.event_id,first.data.meta.event_id);
  const browser=f.browser(active);
  await browser.send();await browser.send();
  assert.equal(browser.leads().length,1);
  assert.equal(browser.leads()[0].sls_meta_event_id,first.data.meta.event_id);
  assert.equal(f.writes.length,1);
});

test('rejecting an unavailable listing before writes releases both mode aliases for a later valid request',async t=>{
  const options={unavailable:true},f=fixture(t,options);
  const live={...formBody,testMode:false};
  assert.equal((await f.submit(live)).code,404);
  assert.equal(f.values.has(f.keyOf(live)),false);
  assert.equal(f.values.has(f.keyOf({...live,testMode:true})),false);
  options.unavailable=false;
  assert.equal((await f.submit(live)).code,200);
  assert.equal(f.writes.length,1);
});

test('matching server-side simulation never consumes the subsequent live claim',async t=>{
  const f=fixture(t,{mode:'test'});
  const simulation=await f.submit({...formBody,testMode:true});
  assert.equal(simulation.data.status,'simulated');
  assert.equal(f.attempts.length,0);
  process.env.PROPSTACK_INQUIRY_MODE='live';
  assert.equal((await f.submit({...formBody,testMode:false})).code,200);
  assert.equal((await f.submit({...formBody,testMode:false})).data.replayed,true);
  assert.equal(f.writes.length,1);
});

test('changing mode and token while a task is pending cannot start a second task',async t=>{
  const f=fixture(t,{onTask:async()=>{
    assert.equal((await f.submit({...formBody,testMode:true})).code,409);
    assert.equal((await f.submit({...formBody,testMode:false})).code,409);
  }});
  const first=await f.submit({...formBody,testMode:false});
  assert.equal(first.code,200);assert.equal(f.writes.length,1);
});

test('server-approved activity is a receipt even if no deal status is available, never proof of mail',async t=>{
  const f=fixture(t,{taskBody:{id:'81',activity_id:'91',emailSent:true},activity:{id:'91',activatable_type:'Task',task:{id:'81',client_source_id:'42',note_type_id:739127,client_ids:[17],property_ids:['123']}},dealFailure:true});
  const status=await f.browser(active).send();
  assert.equal(f.posts[0].res.data.dealDetected,false);
  assert.equal(f.posts[0].res.data.activityVerified,true);
  assert.match(status,/eingegangen/);
  assert.doesNotMatch(status,/Exposé|E-Mail|zugesandt/);
  assert.equal(f.writes.length,1);
});

test('unknown configuration never enables writes',async t=>{
  const f=fixture(t,{mode:'production-typo'});
  const p=await f.property();assert.equal(p.inquiryEnabled,false);
  const reads=f.attempts.length;
  for(const testMode of [true,false])assert.equal((await f.submit({...formBody,testMode})).code,503);
  assert.equal(f.attempts.length,reads);assert.equal(f.writes.length,0);
});

const received={ok:true,status:'received',testMode:false,activityVerified:true,portalInquiryTriggered:true};
for(const [label,body,code] of [
  ['old success',{ok:true,portalInquiryTriggered:true},200],
  ['no activity',{...received,activityVerified:false},200],
  ['test acknowledgement',{...received,testMode:true},200],
  ['pending',{...received,status:'review_required'},200],
  ['HTTP 202',received,202],
  ['no receipt',{...received,portalInquiryTriggered:false},200]
])test('the browser rejects ambiguous success: '+label,async t=>{
  const f=fixture(t);
  const browser=f.browser(active,{answer:response(body,code),analytics:true});
  const status=await browser.send();
  assert.match(status,/unbestätigt/);assert.doesNotMatch(status,/zugesandt|eingegangen/);
  assert.deepEqual(f.events,[]);assert.deepEqual(f.writes,[]);
});
for(const [ownerInquiryStatus,expected] of [
  ['created',/separat erfasst/],['submitted',/weitergeleitet/],['review_required',/nicht erneut/]
])test('neutral buyer confirmation preserves owner status '+ownerInquiryStatus,async t=>{
  const f=fixture(t);
  const browser=f.browser(active,{answer:response({...received,ownerInquiryStatus})});
  const status=await browser.send();
  assert.match(status,/eingegangen/);assert.match(status,expected);
  assert.doesNotMatch(status,/Exposé|E-Mail|zugesandt/);
});

for(const mode of ['test','live'])test('old pages never misread a '+mode+' acknowledgement as a sent email',async t=>{
  const f=fixture(t,{mode});
  await f.grant();
  for(const version of [null,'1']){
    const result=await f.submit({...formBody,testMode:mode==='test'},{version});
    assert.equal(result.code,409);
    assert.equal(result.data.code,'INQUIRY_VERSION_CHANGED');
    assert.match(result.data.error,/neu/);
    assert.equal(result.data.meta,undefined);
  }
  assert.deepEqual(f.attempts,[]);
  assert.equal([...f.values.keys()].some(key=>key.startsWith('sls:forms:result:')),false);
});

// Same contact, property, source and note category as the request. The task
// and its containing activity use independent identifier namespaces.
const createdTask={id:81,activity_id:91};
const taskFields={id:81,note_type_id:739127,client_source_id:42,client_ids:[17],property_ids:[123]};
const detailActivity={id:91,activatable_type:'Task',activatable_id:81,activatable:taskFields};
const dual={...detailActivity,source_id:42};

for(const [label,activity,expected] of [
  ['wrong activatable.note_type_id',{...dual,activatable:{...taskFields,note_type_id:13}},502],
  ['wrong activatable.client_source_id',{...dual,activatable:{...taskFields,client_source_id:43}},502],
  ['non-Task activatable_type',{...dual,activatable_type:'Email'},502],
  ['top-level property mismatch despite task',{...dual,property_ids:[124],task:taskFields},502],
  ['activatable_id disagrees with POST task ID',{...dual,activatable_id:82},502],
  ['only nested activatable.client_source_id supplied',detailActivity,200],
  ['matching task and activity control',{...dual,task:taskFields,property_ids:[123]},200]
])test('activity verification / '+label,async t=>{
  const f=fixture(t,{taskBody:createdTask,activity});
  await f.grant();
  const ui=f.browser(active,{analytics:true});
  const message=await ui.send(),res=f.posts[0].res;
  const accepted=expected===200;
  assert.deepEqual({code:res.code,receipt:!!res.data.meta,message:/eingegangen/.test(message),
    leads:ui.leads().length,events:f.events.length,analytics:ui.analytics().length},
    {code:expected,receipt:accepted,message:accepted,leads:+accepted,events:+accepted,analytics:+accepted});
  assert.equal(f.attempts.filter(x=>x==='GET /v1/activities/91').length,1);
  assert.equal(f.writes.length,1);
  assert.equal(res.data.status,accepted?'received':'review_required');
  if(accepted)assert.equal(res.data.meta.event_id,ui.leads()[0].sls_meta_event_id);
  const retry=await f.submit({...formBody,testMode:false});
  assert.equal(retry.code,accepted?200:409);
  assert.equal(retry.data.meta?.event_id,res.data.meta?.event_id);
  assert.equal(f.writes.length,1);
});

for(const [label,options,reads] of [
  ['POST without task ID',{taskBody:{activity_id:91}},[]],
  ['missing reverse activity ID',{taskBody:{id:81},taskRead:{id:81}},['tasks/81']],
  ['wrong task readback',{taskBody:{id:81},taskRead:{id:82,activity_id:91}},['tasks/81']],
  ['failed task readback',{taskBody:{id:81},taskReadStatus:403},['tasks/81']],
  ['contradictory task readback',{taskBody:{id:81},taskRead:{...createdTask,client_source_id:43}},['tasks/81']],
  ['different nested task in readback',{taskBody:{id:81},taskRead:{...createdTask,task:{id:82}}},['tasks/81']],
  ['source conflict in nested POST data',{taskBody:{...createdTask,activatable:{id:81,client_source_id:43}}},[]],
  ['returned source contradicts activity',{taskBody:{...createdTask,client_source_id:99}},[]],
  ['invalid activity ID',{taskBody:{id:81,activity_id:true}},[]],
  ['task ID supplied as activity ID in GET',{activity:{...dual,id:81}},['activities/91']],
  ['missing task link',{activity:{id:91,activatable_type:'Task',source_id:42}},['activities/91']],
  ['missing type',{activity:{...dual,activatable_type:undefined}},['activities/91']],
  ['wrong nested task id',{activity:{...dual,activatable:{...taskFields,id:91}}},['activities/91']],
  ['contradictory task object',{activity:{...dual,task:{id:82}}},['activities/91']],
  ['category mismatch',{activity:{...dual,category_id:13}},['activities/91']],
  ['same level conflicting source',{activity:{...dual,client_source_id:43}},['activities/91']],
  ['activity source contradicts nested source',{activity:{...dual,source_id:43}},['activities/91']],
  ['different nested activity ID',{activity:{...dual,activatable:{...taskFields,activity_id:81}}},['activities/91']],
  ['invalid nested object',{activity:{...dual,activatable:[]}},['activities/91']],
  ['different top-level contact',{activity:{...dual,client_ids:[18],task:taskFields}},['activities/91']],
  ['extra linked property',{activity:{...dual,property_ids:[123,124]}},['activities/91']],
  ['conflicting nested association',{activity:{...dual,task:taskFields,activatable:{...taskFields,client_ids:[18]}}},['activities/91']],
  ['wrong type on supplied task',{activity:{...dual,task:{activatable_type:'Message'}}},['activities/91']]
])test('no lead, no second task / '+label,async t=>{
  const f=fixture(t,options);
  await f.grant();
  const ui=f.browser(active,{analytics:true});
  assert.match(await ui.send(),/nicht bestätigt/);
  const first=f.posts[0].res;
  assert.equal(first.code,502);assert.equal(first.data.status,'review_required');
  assert.equal(first.data.meta,undefined);assert.equal(ui.leads().length,0);
  assert.equal(ui.analytics().length,0);assert.deepEqual(f.events,[]);
  assert.deepEqual(f.attempts.filter(x=>/^GET \/v1\/(tasks|activities)\//.test(x)),reads.map(x=>'GET /v1/'+x));
  assert.equal((await f.submit({...formBody,testMode:false})).code,409);
  assert.equal(f.writes.length,1);
});

for(const [label,options,reads] of [
  ['id-only POST with explicit task readback',{taskBody:{id:81},taskRead:createdTask},['tasks/81','activities/91']],
  ['nullable source with nested proof',{activity:{...detailActivity,source_id:null}},['activities/91']],
  ['nested task ID without activatable_id',{activity:{...detailActivity,activatable_id:undefined}},['activities/91']],
  ['independent namespaces with coincidentally equal IDs',{taskBody:{id:91,activity_id:91},activity:{
    id:91,activatable_type:'Task',activatable:{id:91,client_source_id:42}}},['activities/91']]
])test('verified receipt / '+label,async t=>{
  const f=fixture(t,options);await f.grant();
  const ui=f.browser(active,{analytics:true});
  assert.match(await ui.send(),/eingegangen/);
  const first=f.posts[0].res;
  assert.equal(first.code,200);assert.equal(first.data.taskVerified,true);
  assert.equal(first.data.meta.event_id,ui.leads()[0].sls_meta_event_id);
  await ui.send();
  assert.equal(ui.leads().length,1);assert.equal(ui.analytics().length,1);
  assert.equal(f.writes.length,1);
  assert.deepEqual(f.attempts.filter(x=>/^GET \/v1\/(tasks|activities)\//.test(x)),reads.map(x=>'GET /v1/'+x));
});

test('legacy 678843c receipt has no verified task binding and cannot trigger Meta replay or a rewrite',async t=>{
  const f=fixture(t);await f.grant();
  const body={...formBody,testMode:false};
  f.values.set(f.keyOf(body),JSON.stringify({status:200,body:{...received,meta:{
    event_id:randomUUID(),lead_type:'property_inquiry',type:'property_inquiry_success'}}}));
  const ui=f.browser(active,{analytics:true});
  await ui.send();
  assert.equal(f.posts[0].res.code,409);assert.equal(f.posts[0].res.data.meta,undefined);
  assert.equal(f.attempts.length,0);assert.equal(f.events.length,0);
});
