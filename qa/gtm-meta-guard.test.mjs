import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {prepareMetaCapiContainer} from '../scripts/prepare-meta-capi-container.mjs';

const original = JSON.parse(await readFile(process.env.SLS_GTM_EXPORT || new URL('../../outputs/tracking-kampagnen-2026-11-06/gtm-v23-live.json',import.meta.url),'utf8'));
const draft = prepareMetaCapiContainer(original).containerVersion;
const pixel = '1405430514770033';
const html = id=>draft.tag.find(t=>t.tagId===id).parameter.find(p=>p.key==='html').value.replace(/<\/?script>/g,'');
const page = html('85'), lead = html('95');

function browser({marketing=true,href='https://sls.de/kontakt/?utm_campaign=Test&fbclid=abc123',referrer='https://sls.de/',storage=new Map()}={}) {
  const scripts = [];
  const window = {
    location:{href},
    SLSConsent:{allowed:k=>k==='marketing'?marketing:k==='analytics',metaRevision:randomUUID(),metaReady:async()=>{}},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}
  };
  const document = {referrer,createElement:()=>({}),head:{appendChild:s=>scripts.push(s)}};
  const run = script=>vm.runInNewContext(script,{window,document,URL});
  const init = ()=>run(page);
  const send = (id=randomUUID(),type='contact',name='contact_request_success')=>run(lead
    .replace('{{SLS Relaunch | Meta Event ID}}',id)
    .replace('{{SLS Relaunch | Meta Lead Type}}',type)
    .replace('{{SLS Relaunch | Conversion Name}}',name));
  const calls = ()=>Array.from(window.fbq?.queue||[],args=>JSON.parse(JSON.stringify([...args])));
  return {window,init,send,scripts,calls,storage};
}

test('GTM pins the single pixel, suppresses automatic configuration and removes the fallback image',()=>{
  const b=browser();
  b.init(); b.init();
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

test('GTM gates both tags on consent, URL and referrer and stops after withdrawal',()=>{
  for (const options of [{marketing:false},{href:'https://sls.de/?email=private%40example.invalid'},
    {href:'https://sls.de/?utm_campaign=private%40example.invalid'},{href:'https://sls.de/#token=private'},
    {referrer:'https://sls.de/?name=private'},{referrer:'https://sls.de/person%40example.invalid/'}]) {
    const b=browser(options);
    b.init(); b.send();
    assert.equal(b.scripts.length,0); assert.deepEqual(b.calls(),[]);
  }
  const b=browser(); b.send();
  assert.deepEqual(b.calls(),[]);
  b.init(); b.window.SLSConsent.metaRevision=null; b.send();
  b.window.SLSConsent.metaRevision=randomUUID(); b.window.SLSConsent.allowed=()=>false; b.send();
  assert.equal(b.calls().length,3);
});

test('GTM sends only seven reviewed types, no input fields, with UUIDs stable across reloads',()=>{
  const b=browser();
  b.init();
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
  const reload=browser({storage:b.storage}); reload.init(); reload.send(ids[0]);
  assert.equal(reload.calls().length,3);
  const blocked=browser(); delete blocked.window.sessionStorage; blocked.init(); blocked.send(ids[0]); blocked.send(ids[0]);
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
