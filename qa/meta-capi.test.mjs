import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID, createHash} from 'node:crypto';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {withFormSecurity, rateScript, claimScript, finishScript} from '../lib/form-security.mjs';
import consentHandler from '../api/meta-consent.js';
import {META_CONSENT_VERSION, META_DATASET, sessionCookie, consentKey, selectedContactHashes, buildMetaEvent, confirmedMetaType, makeMetaReceipt, deliverMeta} from '../lib/meta-conversions.mjs';
import {prepareMetaCapiContainer} from '../scripts/prepare-meta-capi-container.mjs';

// All HTTP is replaced. Any unexpected destination fails; no CRM, mail or Meta calls.
async function fixture(run) {
  const names=['NODE_ENV','VERCEL_ENV','KV_REST_API_URL','KV_REST_API_TOKEN','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','META_CONSENT_SECRET','META_CAPI_ENABLED','META_CAPI_ACCESS_TOKEN','META_CAPI_API_VERSION','META_ADVANCED_MATCHING_ENABLED'];
  const before=Object.fromEntries(names.map(k=>[k,process.env[k]])),oldFetch=global.fetch;
  Object.assign(process.env,{NODE_ENV:'production',VERCEL_ENV:'production',KV_REST_API_URL:'https://redis.invalid',KV_REST_API_TOKEN:'synthetic',META_CONSENT_SECRET:randomUUID(),META_CAPI_ENABLED:'true',META_CAPI_ACCESS_TOKEN:randomUUID(),META_CAPI_API_VERSION:'v27.0'});
  delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;delete process.env.META_ADVANCED_MATCHING_ENABLED;
  const values=new Map(),sent=[],commands=[];let rejectNext=false,revoking=false;
  const session=randomUUID(),revision=randomUUID(),cookie=sessionCookie(session).split(';')[0];
  const setConsent=(marketing=true,matching=false,rev=revision)=>values.set(consentKey(session),JSON.stringify({version:META_CONSENT_VERSION,at:Date.now(),revision:rev,marketing,matching}));
  setConsent();
  const command=async a=>{
    commands.push(a); const [op,k]=a;
    if(op==='GET')return values.get(k)||null;
    if(op==='SET'){if(a.includes('NX')&&values.has(k))return null;values.set(k,a[2]);return 'OK';}
    if(op==='EVAL'){
      const n=Number(a[2]),keys=a.slice(3,3+n),v=a.slice(3+n),get=k=>values.get(k),set=(k,v)=>values.set(k,v);
      if(a[1]===rateScript){const count=Number(get(keys[0])||0)+1;set(keys[0],count);return count;}
      if(a[1]===claimScript){if(get(keys[0]))return ['existing',get(keys[0])];if(get(keys[1])&&get(keys[1])!==v[0])return ['changed',''];if(get(keys[2]))return ['busy',''];set(keys[0],'{"pending":true}');set(keys[1],v[0]);set(keys[2],v[0]);return ['claimed',''];}
      if(a[1]===finishScript){if(get(keys[1])===v[0])values.delete(keys[1]);if(v[1]==='release'){values.delete(keys[0]);values.delete(keys[2]);}else set(keys[0],v[1]);return 1;}
      if(a[1].includes("redis.call('DEL',KEYS[1])")){if(get(keys[0])===v[0])values.delete(keys[0]);return 1;}
    }
    throw Error('Unexpected synthetic Redis command');
  };
  global.fetch=async(url,opts)=>{
    if(url==='https://redis.invalid')return {ok:true,json:async()=>({result:await command(JSON.parse(opts.body))})};
    assert.equal(url,`https://graph.facebook.com/v27.0/${META_DATASET}/events`);
    assert.ok(opts.headers.Authorization==='Bearer '+process.env.META_CAPI_ACCESS_TOKEN);assert.ok(!url.includes('token'));
    sent.push(JSON.parse(opts.body));if(revoking)setConsent(false,false,randomUUID());
    if(rejectNext){rejectNext=false;throw Error('synthetic network error containing private response data');}
    return {ok:true,json:async()=>({events_received:1})};
  };
  const req=(body={},headers={})=>({method:'POST',query:{},headers:{host:'sls.de',origin:'https://sls.de','content-type':'application/json',cookie,'x-sls-meta-consent':revision,'user-agent':'Synthetic QA agent','x-vercel-forwarded-for':'192.0.2.123',...headers},body});
  const request=async(handler,body={},headers={},method='POST')=>{const r=req(body,headers);r.method=method;r.query=method==='GET'?{formSecurity:'1'}:{};const res={headers:{},setHeader(k,v){this.headers[k]=v;},status(n){this.code=n;return this;},json(b){this.body=b;return this;}};await handler(r,res);return res;};
  try{await run({values,sent,commands,session,revision,cookie,setConsent,request,req,store:{command},rejectNext:()=>rejectNext=true,revokeDuringSend:()=>revoking=true});}
  finally{global.fetch=oldFetch;for(const k of names)if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}
}
const kinds=['contact','owner','owner','buyerfinder','guide','search_profile','property_inquiry','sales_report'];
const cases=[
  ['propstack-contact-request',{topic:'general'},{ok:true},'contact_request_success'],
  ['propstack-contact-request',{topic:'sale',landing:{page:'sale'}},{ok:true},'contact_request_success'],
  ['propstack-contact-request',{topic:'valuation',landing:{page:'valuation'}},{ok:true},'contact_request_success'],
  ['propstack-contact-request',{topic:'buyerfinder'},{ok:true},'buyerfinder_request_success'],
  ['propstack-guide-request',{}, {ok:true,status:'recorded'},'guide_request_success'],
  ['propstack-search-profile',{}, {ok:true,duplicate:false},'search_profile_success'],
  ['propstack-test-inquiry',{testMode:false},{ok:true,status:'received',testMode:false,portalInquiryTriggered:true,activityVerified:true},'property_inquiry_success'],
  ['sales-check-report',{}, {ok:true},'sales_report_success']
];
test('all eight confirmed form paths pass the protected handler; browser and server share a random ID; retry does not recount',()=>fixture(async f=>{
  for(const [scope,input,output,type] of cases){
    let writes=0;const h=withFormSecurity(scope,async(req,res)=>{writes++;res.status(200).json(output);});
    const securityToken=(await f.request(h,{}, {},'GET')).body.securityToken;
    const body={email:'synthetic@example.invalid',...input,securityToken};
    const first=await f.request(h,body),again=await f.request(h,body);
    assert.equal(first.code,200);assert.equal(writes,1);assert.equal(first.body.meta.type,type);
    assert.equal(first.body.meta.event_id,again.body.meta.event_id);
    const event=f.sent.at(-1).data[0];assert.equal(event.event_name,'Lead');assert.equal(event.event_id,first.body.meta.event_id);
    assert.equal(event.custom_data.content_name,type);
    assert.equal(event.custom_data.lead_type,kinds[f.sent.length-1]);
    assert.equal(first.body.meta.lead_type,event.custom_data.lead_type);assert.doesNotMatch(JSON.stringify(event),/synthetic@example|propertyId|criteria|"report":|phone|em"/);
  }
  assert.equal(f.sent.length,8);assert.equal(new Set(f.sent.map(p=>p.data[0].event_id)).size,8);
}));
test('stats only, no consent, forged cookie, missing revision and old version never send; no later replay',()=>fixture(async f=>{
  let seq=0;
  for(const headers of [{cookie:''},{cookie:f.cookie+'tampered'},{'x-sls-meta-consent':''}]){
    const h=withFormSecurity('propstack-contact-request',async(req,res)=>res.status(200).json({ok:true}),{postLimit:30});
    const token=(await f.request(h,{}, {},'GET')).body.securityToken;
    const body={email:`synthetic${seq++}@example.invalid`,securityToken:token};
    const r=await f.request(h,body,headers);assert.equal(r.code,200);assert.equal(r.body.meta,undefined);
    const replay=await f.request(h,body);assert.equal(replay.body.meta,undefined);
  }
  f.setConsent(false);const h=withFormSecurity('propstack-contact-request',async(req,res)=>res.status(200).json({ok:true}),{postLimit:30});
  let token=(await f.request(h,{}, {},'GET')).body.securityToken;
  const body={email:'stats@example.invalid',securityToken:token};assert.equal((await f.request(h,body)).body.meta,undefined);
  f.setConsent(true);assert.equal((await f.request(h,body)).body.meta,undefined);
  const old=JSON.parse(f.values.get(consentKey(f.session)));old.version='old';f.values.set(consentKey(f.session),JSON.stringify(old));
  token=(await f.request(h,{}, {},'GET')).body.securityToken;assert.equal((await f.request(h,{email:'old@example.invalid',securityToken:token})).body.meta,undefined);
  assert.equal(f.sent.length,0);
}));
test('consent granted during processing cannot authorize the earlier request; withdrawal and regrant invalidate receipt',()=>fixture(async f=>{
  f.setConsent(false);
  const h=withFormSecurity('propstack-contact-request',async(req,res)=>{f.setConsent(true);res.status(200).json({ok:true});});
  let token=(await f.request(h,{}, {},'GET')).body.securityToken;
  assert.equal((await f.request(h,{email:'early@example.invalid',securityToken:token})).body.meta,undefined);
  const h2=withFormSecurity('propstack-contact-request',async(req,res)=>{f.setConsent(false,false,randomUUID());res.status(200).json({ok:true});});
  token=(await f.request(h2,{}, {},'GET')).body.securityToken;
  const body={email:'revoked@example.invalid',securityToken:token};assert.equal((await f.request(h2,body)).body.meta,undefined);
  f.setConsent(true,false,randomUUID());assert.equal((await f.request(h2,body)).body.meta,undefined);assert.equal(f.sent.length,0);
}));
test('failed network retry retains exact event ID; disabled sender never calls Meta',()=>fixture(async f=>{
  const h=withFormSecurity('propstack-contact-request',async(req,res)=>res.status(200).json({ok:true}),{postLimit:30});
  const token=(await f.request(h,{}, {},'GET')).body.securityToken,body={email:'retry@example.invalid',securityToken:token};
  f.rejectNext();const a=await f.request(h,body),b=await f.request(h,body);
  assert.equal(a.body.meta.event_id,b.body.meta.event_id);assert.equal(f.sent.length,2);assert.equal(f.sent[0].data[0].event_id,f.sent[1].data[0].event_id);
  delete process.env.META_CAPI_ENABLED;assert.equal((await deliverMeta(f.req(),a.body.meta,f.store)).status,'disabled');assert.equal(f.sent.length,2);
}));
test('non-completions, duplicates, email challenge, test inquiry and careers are excluded',()=>{
  for(const [scope,input,output] of [['propstack-guide-request',{}, {ok:true,status:'recorded',duplicate:true}],['sales-check-report',{}, {ok:true,status:'email_confirmation_required'}],['propstack-guide-request',{}, {ok:true,status:'review_required'}],['propstack-search-profile',{}, {ok:true,duplicate:true}],['sales-check-report',{}, {status:'email_confirmation_required'}],['propstack-test-inquiry',{testMode:true},{ok:true,status:'received',testMode:false,portalInquiryTriggered:true,activityVerified:true}],['career-application',{}, {ok:true}]])assert.equal(confirmedMetaType(scope,{body:input},200,output),null);
  for(const [scope,input,output] of cases){assert.equal(confirmedMetaType(scope,{body:input},502,output),null);assert.equal(confirmedMetaType(scope,{body:input},200,{ok:false}),null);}
});
test('matching requires separate server switch AND consent; only selected email and international phone are hashed',()=>fixture(async f=>{
  const req=f.req({email:'  SYNTHETIC@example.invalid ',phone:'0049 170 1234567',message:'NEVER SEND',propertyId:'NEVER SEND',firstName:'NEVER SEND'});
  const c={marketing:true,matching:true,revision:f.revision},receipt=makeMetaReceipt('contact_request_success',c,req);
  assert.equal(buildMetaEvent(req,receipt,c).user_data.em,undefined);
  process.env.META_ADVANCED_MATCHING_ENABLED='true';assert.equal(buildMetaEvent(req,receipt,{...c,matching:false}).user_data.em,undefined);
  const event=buildMetaEvent(req,receipt,c);assert.deepEqual(event.user_data.em,[createHash('sha256').update('synthetic@example.invalid').digest('hex')]);
  assert.deepEqual(event.user_data.ph,[createHash('sha256').update('491701234567').digest('hex')]);assert.doesNotMatch(JSON.stringify(event),/NEVER SEND|SYNTHETIC|synthetic@example|0049/);
  assert.equal(selectedContactHashes({phone:'0170 1234567'}).ph,undefined);
}));
test('consent endpoint rejects old/foreign/ambiguous choices; records revocation and ignores matching while disabled',()=>fixture(async f=>{
  assert.equal((await f.request(consentHandler,{version:'old',marketing:true,matching:false})).code,400);
  assert.equal((await f.request(consentHandler,{version:META_CONSENT_VERSION,marketing:true,matching:false},{origin:'https://other.invalid'})).code,403);
  assert.equal((await f.request(consentHandler,{version:META_CONSENT_VERSION,marketing:false,matching:true})).code,400);
  const c=await f.request(consentHandler,{version:META_CONSENT_VERSION,marketing:true,matching:true});assert.equal(c.body.matching,false);assert.notEqual(c.body.revision,f.revision);assert.match(c.headers['Set-Cookie'],/Secure; HttpOnly; SameSite=Strict/);
  const r=await f.request(consentHandler,{version:META_CONSENT_VERSION,marketing:false,matching:false});assert.equal(r.body.marketing,false);assert.equal(JSON.parse(f.values.get(consentKey(f.session))).marketing,false);
}));
test('a concurrent worker finishing between GET and SET NX cannot cause a second delivery',()=>fixture(async f=>{
  const req=f.req(),receipt=makeMetaReceipt('contact_request_success',{marketing:true,revision:f.revision},req);
  const store={command:async args=>{
    const value=await f.store.command(args);
    if(args[0]==='SET'&&args.includes('NX'))f.values.set('sls:meta:sent:'+receipt.event_id,'1');
    return value;
  }};
  assert.equal((await deliverMeta(req,receipt,store)).status,'already_sent');
  assert.equal(f.sent.length,0);
}));
test('withdrawal during dispatch prevents browser release, even if the request was in flight',()=>fixture(async f=>{
  const h=withFormSecurity('propstack-contact-request',async(req,res)=>res.status(200).json({ok:true}));
  const securityToken=(await f.request(h,{}, {},'GET')).body.securityToken;
  f.revokeDuringSend();const result=await f.request(h,{email:'synthetic@example.invalid',securityToken});
  assert.equal(result.code,200);assert.equal(result.body.meta,undefined);assert.equal(f.sent.length,1);
}));
test('preview blocks real form writes and CAPI even when misconfigured',()=>fixture(async f=>{
  const ref=process.env.VERCEL_GIT_COMMIT_REF;
  try {
    process.env.VERCEL_ENV='preview';
    process.env.VERCEL_GIT_COMMIT_REF='preview/sls-meta-capi-20261217';
    let writes=0;
    for(const [scope] of cases){
      const h=withFormSecurity(scope,async()=>{writes++;});
      assert.equal((await f.request(h,{})).code,403);
    }
    const req=f.req(),receipt=makeMetaReceipt('contact_request_success',{marketing:true,revision:f.revision},req);
    assert.equal((await deliverMeta(req,receipt,f.store)).status,'disabled');
    assert.equal(f.sent.length,0);assert.equal(writes,0);
  } finally { if(ref===undefined)delete process.env.VERCEL_GIT_COMMIT_REF;else process.env.VERCEL_GIT_COMMIT_REF=ref; }
}));
test('GTM migrates the existing Meta tags to the owned pixel; unchanged GA4 and consent guards; ID passes to fbq',async()=>{
  const original=JSON.parse(await readFile(process.env.SLS_GTM_EXPORT || new URL('../../outputs/tracking-kampagnen-2026-11-06/gtm-v23-live.json',import.meta.url),'utf8'));
  const draft=prepareMetaCapiContainer(original),cv=draft.containerVersion,old=original.containerVersion;
  assert.equal(cv.tag.length,old.tag.length);assert.deepEqual(cv.trigger,old.trigger);
  const name='SLS Relaunch | Meta Lead (confirmed request)';
  const migrated=new Set([name,'2. Meta Pixel – Borlabs Consent','SLS Relaunch | Meta pixel (existing pixel)']);
  assert.deepEqual(cv.tag.filter(t=>!migrated.has(t.name)),old.tag.filter(t=>!migrated.has(t.name)));
  assert.doesNotMatch(JSON.stringify(cv.tag),/1640129720298425/);
  const legacy=cv.tag.find(t=>t.tagId==='56');
  assert.equal(legacy.paused,true);
  assert.doesNotMatch(JSON.stringify(legacy.parameter),/fbq|facebook/);
  const script=cv.tag.find(t=>t.tagId==='85').parameter.find(p=>p.key==='html').value;
  assert.match(script,/fbq\('init', '1405430514770033'\)/);
  assert.match(script,/fbq\('trackSingle', '1405430514770033', 'PageView'\)/);
  const tag=cv.tag.find(t=>t.name===name);assert.deepEqual(tag.consentSettings,old.tag.find(t=>t.name===name).consentSettings);
  const html=tag.parameter.find(p=>p.key==='html').value;const id=randomUUID(),calls=[];
  const window={__slsMetaPixel:META_DATASET,location:{href:'https://sls.de/kontakt/'},
    SLSConsent:{allowed:category=>category==='marketing',metaReady:()=>Promise.resolve(),metaRevision:randomUUID()},
    fbq:(...args)=>calls.push(args)};
  window.__slsMetaGate={consent:window.SLSConsent,whenReady:(revision,deliver)=>{
    assert.equal(revision,window.SLSConsent.metaRevision);deliver(window.fbq);
  }};
  vm.runInNewContext(html.replace(/<\/?script>/g,'').replace('{{SLS Relaunch | Meta Event ID}}',id)
    .replace('{{SLS Relaunch | Meta Lead Type}}','contact')
    .replace('{{SLS Relaunch | Conversion Name}}','contact_request_success'),{window,document:{referrer:''},URL});
  assert.equal(calls.length,1);assert.equal(calls[0][1],META_DATASET);assert.equal(calls[0][2],'Lead');assert.equal(calls[0][4].eventID,id);
  assert.throws(()=>prepareMetaCapiContainer(draft));
});

test('object inquiry needs the server-confirmed live receipt and verified activity',()=>{
  const scope='propstack-test-inquiry',req={body:{testMode:false}};
  const confirmed={ok:true,status:'received',testMode:false,portalInquiryTriggered:true,activityVerified:true};
  assert.equal(confirmedMetaType(scope,req,200,confirmed),'property_inquiry_success');
  for(const patch of [{status:'simulated'},{testMode:true},{activityVerified:false},{portalInquiryTriggered:false},{status:undefined}])
    assert.equal(confirmedMetaType(scope,req,200,{...confirmed,...patch}),null);
  assert.equal(confirmedMetaType(scope,req,200,{ok:true,portalInquiryTriggered:true}),null);
  assert.equal(confirmedMetaType(scope,req,202,confirmed),null);
});
