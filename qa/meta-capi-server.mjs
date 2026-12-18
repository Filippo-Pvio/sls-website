// Loopback-only synthetic preview. Never build or deploy this file. All outbound fetches blocked.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {withFormSecurity, rateScript, claimScript, finishScript} from '../lib/form-security.mjs';
import consentHandler from '../api/meta-consent.js';
import {prepareMetaCapiContainer} from '../scripts/prepare-meta-capi-container.mjs';
const root=path.resolve(import.meta.dirname,'..');
const values=new Map(),serverEvents=[];
Object.assign(process.env,{NODE_ENV:'test',KV_REST_API_URL:'https://synthetic-redis.invalid',KV_REST_API_TOKEN:'qa-only',META_CONSENT_SECRET:randomUUID(),META_CAPI_ACCESS_TOKEN:randomUUID(),META_CAPI_API_VERSION:'v27.0',META_CAPI_ENABLED:'true'});
delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;delete process.env.META_ADVANCED_MATCHING_ENABLED;
global.fetch=async(url,options)=>{
 if(url==='https://synthetic-redis.invalid'){
  const a=JSON.parse(options.body),get=k=>values.get(k),set=(k,v)=>values.set(k,v);let result;
  if(a[0]==='GET')result=get(a[1])||null;
  else if(a[0]==='SET'){result=a.includes('NX')&&values.has(a[1])?null:(set(a[1],a[2]),'OK');}
  else if(a[0]==='EVAL'){
   const n=Number(a[2]),keys=a.slice(3,3+n),v=a.slice(3+n);
   if(a[1]===rateScript){result=Number(get(keys[0])||0)+1;set(keys[0],result);}
   else if(a[1]===claimScript){if(get(keys[0]))result=['existing',get(keys[0])];else if(get(keys[1])&&get(keys[1])!==v[0])result=['changed',''];else if(get(keys[2]))result=['busy',''];else{set(keys[0],'{"pending":true}');set(keys[1],v[0]);set(keys[2],v[0]);result=['claimed',''];}}
   else if(a[1]===finishScript){if(get(keys[1])===v[0])values.delete(keys[1]);if(v[1]==='release'){values.delete(keys[0]);values.delete(keys[2]);}else set(keys[0],v[1]);result=1;}
   else if(a[1].includes("redis.call('DEL',KEYS[1])")){if(get(keys[0])===v[0])values.delete(keys[0]);result=1;}
   else throw Error('QA unknown store command');
  } else throw Error('QA unknown store command');
  return {ok:true,json:async()=>({result})};
 }
 if(url==='https://graph.facebook.com/v27.0/1405430514770033/events'){
  serverEvents.push(JSON.parse(options.body).data[0]);return {ok:true,json:async()=>({events_received:1})};
 }
 throw Error('QA blocks every real external request');
};
const types={sale:['propstack-contact-request',{topic:'sale',landing:{page:'sale'}},{ok:true},'contact_request_success'],valuation:['propstack-contact-request',{topic:'valuation',landing:{page:'valuation'}},{ok:true},'contact_request_success'],contact:['propstack-contact-request',{topic:'general'},{ok:true},'contact_request_success'],buyer:['propstack-contact-request',{topic:'buyerfinder'},{ok:true},'buyerfinder_request_success'],guide:['propstack-guide-request',{}, {ok:true,status:'recorded'},'guide_request_success'],search:['propstack-search-profile',{}, {ok:true,duplicate:false},'search_profile_success'],property:['propstack-test-inquiry',{testMode:false},{ok:true,status:'received',testMode:false,portalInquiryTriggered:true,activityVerified:true},'property_inquiry_success'],report:['sales-check-report',{}, {ok:true},'sales_report_success']};
const handlers=Object.fromEntries(Object.entries(types).map(([name,[scope,,output]])=>[name,withFormSecurity(scope,async(req,res)=>res.status(200).json(output),{postLimit:60})]));
const baseline=JSON.parse(await readFile(process.env.SLS_GTM_EXPORT || path.join(root,'../outputs/tracking-kampagnen-2026-11-06/gtm-v23-live.json'),'utf8'));
const tag=prepareMetaCapiContainer(baseline).containerVersion.tag.find(t=>t.name==='SLS Relaunch | Meta Lead (confirmed request)').parameter.find(p=>p.key==='html').value.replace(/<\/?script>/g,'').replace("'{{SLS Relaunch | Meta Event ID}}'",'entry.sls_meta_event_id').replace("'{{SLS Relaunch | Conversion Name}}'",'entry.sls_conversion_name').replace("'{{SLS Relaunch | Meta Lead Type}}'",'entry.sls_meta_lead_type');
const fakeGtm=`window.__slsMetaPixel='1405430514770033';window.qaPixel=[];window.fbq=(...args)=>window.qaPixel.push(args);window.__slsMetaGate={consent:window.SLSConsent,whenReady:function(revision,deliver){
  if(window.SLSConsent.metaStatus===200&&window.SLSConsent.allowed('marketing')&&revision===window.SLSConsent.metaRevision)deliver(window.fbq);
}};function qaFire(entry){if(entry.event!=='sls_marketing_conversion')return;${tag}};for(const entry of window.dataLayer)qaFire(entry);const originalPush=window.dataLayer.push.bind(window.dataLayer);window.dataLayer.push=(...entries)=>{for(const entry of entries)qaFire(entry);return originalPush(...entries);};`;
const html=`<!doctype html><html lang="de"><head><meta charset="utf-8"><title>SLS Meta Vorschau</title><script src="/assets/privacy-consent.js"></script><script src="/assets/sls-tracking.js"></script><link rel="stylesheet" href="/assets/privacy-consent.css"><style>body{font:17px system-ui;margin:40px;background:#f4f7f6;color:#183e39}button,select{font:inherit;padding:10px;margin:6px}pre{white-space:pre-wrap;word-break:break-word;background:white;padding:20px}h1{font-size:28px}</style></head><body><h1>Meta Vorschau · ausschließlich synthetisch</h1><p>Keine Verbindung zu Meta, CRM oder E-Mail-Versand. Browser und Server werden lokal simuliert.</p><button data-privacy-settings>Datenschutzeinstellungen</button><select id="kind">${Object.keys(types).map(k=>`<option>${k}</option>`).join('')}</select><button id="confirm">Bestätigten Abschluss simulieren</button><pre id="result">Noch kein Abschluss.</pre><script type="module">
import {formFetch} from '/assets/form-security.js';
const types=${JSON.stringify(types)};
document.getElementById('confirm').onclick=async()=>{const kind=document.getElementById('kind').value,[,input,,event]=types[kind];const response=await formFetch('/api/qa/'+kind,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'synthetic-'+crypto.randomUUID()+'@example.invalid',...input})});const result=await response.json();if(result.ok)window.dispatchEvent(new CustomEvent('sls:conversion',{detail:{event,meta:result.meta}}));const server=await fetch('/qa/results').then(r=>r.json());document.getElementById('result').textContent=JSON.stringify({marketing:window.SLSConsent.allowed('marketing'),analytics:window.SLSConsent.allowed('analytics'),response:result,browserLeads:window.qaPixel||[],serverLeads:server,analyticsEvents:window.dataLayer.filter(e=>e.event&&e.event.endsWith('_success'))},null,2);};
</script></body></html>`;
createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost');res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/')return res.end(html);
  if(url.pathname==='/qa/fake-gtm.js'){res.setHeader('Content-Type','application/javascript');return res.end(fakeGtm);}
  if(url.pathname==='/qa/results'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(serverEvents));}
  if(url.pathname.startsWith('/assets/')){
   const filename=url.pathname.slice(8);if(!['privacy-consent.js','privacy-consent.css','sls-tracking.js','form-security.js'].includes(filename)){res.statusCode=404;return res.end();}
   let data=await readFile(path.join(root,'assets',filename),'utf8');
   if(filename==='sls-tracking.js')data=data.replace('const enabled = hosts.has(location.hostname);','const enabled = true;').replace("'https://www.googletagmanager.com/gtm.js?id=' + container","'/qa/fake-gtm.js'");
   res.setHeader('Content-Type',filename.endsWith('.css')?'text/css':'application/javascript');return res.end(data);
  }
  const name=url.pathname.replace(/^\/api\/qa\//,'').replace(/\/$/,'');
  const handler=url.pathname==='/api/meta-consent/'?consentHandler:handlers[name];
  if(handler){const chunks=[];for await(const chunk of req){chunks.push(chunk);if(chunks.reduce((n,c)=>n+c.length,0)>10000)throw Error('QA request too large');}req.body=chunks.length?JSON.parse(Buffer.concat(chunks).toString()):{};req.query=Object.fromEntries(url.searchParams);req.headers['x-vercel-forwarded-for']='192.0.2.123';res.status=code=>{res.statusCode=code;return res;};res.json=body=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(body));return res;};return await handler(req,res);}
  res.statusCode=404;res.end();
 }catch{res.statusCode=500;res.end('Synthetic QA failed');}
}).listen(4187,'127.0.0.1',()=>console.log('Synthetic Meta preview at http://localhost:4187 — all external fetches intercepted.'));
