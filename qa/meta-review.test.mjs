import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import handler from '../api/meta-review.js';
import {sessionCookie,META_CONSENT_VERSION} from '../lib/meta-conversions.mjs';
import {buildMetaReview} from '../scripts/build-meta-review.mjs';

const preview = {VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'preview/sls-meta-capi-20261217',VERCEL_URL:'sls-website-test.vercel.app'};
test('review files are absent outside the isolated preview',async()=>{
  const output = await mkdtemp(join(tmpdir(),'sls-meta-review-'));
  try {
    for(const env of [{...preview,VERCEL_ENV:'production'},{...preview,VERCEL_GIT_COMMIT_REF:'main'}]) {
      assert.equal(await buildMetaReview({output,env}),false);
      assert.deepEqual(await readdir(output),[]);
    }
    assert.equal(await buildMetaReview({output,env:preview}),true);
    const html = await readFile(join(output,'meta-pruefung/index.html'),'utf8');
    assert.match(html,/default-src 'self'/);
    assert.match(html,/noindex,nofollow/);
    assert.doesNotMatch(html,/https?:\/\//);
  } finally { await rm(output,{recursive:true,force:true}); }
});

test('preview simulation requires a scoped host and explicit consent, never forwards user data',async()=>{
  const before = process.env, original = global.fetch;
  try {
    process.env = {...preview,META_CONSENT_SECRET:randomUUID(),KV_REST_API_URL:'https://store.invalid',KV_REST_API_TOKEN:randomUUID()};
    const revision = randomUUID(), cookie = sessionCookie(randomUUID()).split(';')[0];
    const consent = {version:META_CONSENT_VERSION,at:Date.now(),marketing:true,matching:false,revision};
    const requests = [];
    global.fetch = async (url,{body}) => {
      requests.push(url);
      const [op] = JSON.parse(body);
      return {ok:true,json:async()=>({result:op==='GET'?JSON.stringify(consent):1})};
    };
    const call = async (body={scenario:'confirmed'},headers={}) => {
      const req = {method:'POST',body,headers:{host:preview.VERCEL_URL,origin:'https://'+preview.VERCEL_URL,
        cookie,'content-type':'application/json','x-sls-meta-consent':revision,...headers}};
      const res = {setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
      await handler(req,res);
      return res;
    };
    process.env.VERCEL_ENV = 'production';
    assert.equal((await call()).code,404);
    process.env.VERCEL_ENV = 'preview';
    assert.equal((await call(undefined,{host:'sls-website-other.vercel.app'})).code,404);
    assert.equal((await call(undefined,{origin:'https://other.invalid'})).code,403);
    assert.equal((await call({scenario:'confirmed',email:'synthetic@example.invalid'})).code,400);
    assert.equal(requests.length,0);
    const result = await call();
    assert.equal(result.code,200);
    assert.equal(result.data.rows.length,8);
    assert.equal(new Set(result.data.rows.map(row=>row.server.id)).size,8);
    assert.ok(result.data.rows.every(row=>row.meta.event_id===row.server.id));
    assert.doesNotMatch(JSON.stringify(result.data),/user_data|cookie|client_ip_address|user_agent|email/);
    const none = r=>assert.ok(r.data.rows.every(row=>!row.server && !row.meta));
    none(await call({scenario:'rejected'}));
    none(await call(undefined,{'x-sls-meta-consent':randomUUID()}));
    none(await call(undefined,{cookie:''}));
    consent.marketing=false;
    none(await call());
    assert.deepEqual([...new Set(requests)],['https://store.invalid']);
  } finally { global.fetch = original; process.env = before; }
});

test('review posts retain their origin and parse the three Node request formats safely',async()=>{
  const {metaJson} = await import('../lib/meta-request.mjs');
  const {Readable} = await import('node:stream');
  const headers={'content-type':'application/json; charset=utf-8'};
  const data={scenario:'confirmed'}, raw=JSON.stringify(data);
  for(const body of [data,raw,Buffer.from(raw)]) assert.deepEqual(await metaJson({headers,body}),data);
  const input=Readable.from([raw.slice(0,6),raw.slice(6)]);
  input.headers=headers;
  assert.deepEqual(await metaJson(input),data);
  for(const body of ['[1]','not-json',' '.repeat(401)+raw]) assert.equal(await metaJson({headers,body}),null);
  const page=await readFile(new URL('./meta-review.html',import.meta.url),'utf8');
  assert.match(page,/name="referrer" content="origin"/);
  for(const file of ['./meta-review.js','../assets/privacy-consent.js']){
    const source=await readFile(new URL(file,import.meta.url),'utf8');
    assert.match(source,/referrerPolicy:'origin'/);
  }
});

test('read-only examples exercise the bridge without any real site, identity, network or session',async()=>{
  const {runInNewContext}=await import('node:vm');
  const output=await mkdtemp(join(tmpdir(),'meta-vectors-'));
  try{
    await buildMetaReview({output,env:preview});
    const sample=await readFile(join(output,'meta-pruefung/example.js'),'utf8');
    assert.doesNotMatch(sample,/googletagmanager\.com|connect\.facebook|client_ip_address|user_agent|192\.0\.2\.1|__Host-|"user_data"/);
    const window={};
    runInNewContext(sample,{window,EventTarget,URL,URLSearchParams});
    for(const ads of [true,false])for(const scenario of ['confirmed','rejected']){
      const {target,rows}=window.slsReadOnlyExample(scenario,ads);
      assert.equal(rows.length,8);
      for(const row of rows)for(let i=0;i<2;i++){
        target.dispatchEvent(new CustomEvent('sls:conversion',{detail:{event:row.meta?.type || 'contact_request_success',meta:row.meta}}));
      }
      const leads=target.dataLayer.filter(x=>x.sls_meta_event_id);
      assert.equal(leads.length,ads&&scenario==='confirmed'?8:0);
      leads.forEach((x,i)=>assert.equal(x.sls_meta_event_id,rows[i].server.id));
      assert.equal(window.dataLayer,undefined);
    }
  }finally{await rm(output,{recursive:true,force:true});}
});
