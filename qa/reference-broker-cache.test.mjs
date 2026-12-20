import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceCacheScope,referenceCacheGet,referenceCacheSet,REFERENCE_BROKER_TTL_MS,referenceRoleProjection} from '../lib/reference-broker-cache.mjs';
import references from '../api/propstack-sold-references.js';

test('verified projections expire strictly at 60 minutes and never cross API-key scope',()=>{
 const scope=referenceCacheScope('a'),other=referenceCacheScope('b');
 const p=referenceRoleProjection({broker:{id:6,name:'Nico Hryn',email:'private@example.invalid'},custom_fields:{verkaufsmakler:{value:{id:7,name:'Maximilian Werner',email:'private@example.invalid'}},einkaufsmakler:{value:6},secret:'private'}});
 assert.doesNotMatch(JSON.stringify(p),/private|email|secret/);
 referenceCacheSet(scope,'id',p,100);
 assert.deepEqual(referenceCacheGet(scope,'id',100+REFERENCE_BROKER_TTL_MS-1),p);
 assert.equal(referenceCacheGet(other,'id',100),null);
 assert.equal(referenceCacheGet(scope,'id',100+REFERENCE_BROKER_TTL_MS),null);
});
test('reference enrichment reuses only complete roles, preserves assignments and refreshes changed source versions',async()=>{
 const originalFetch=global.fetch,originalKey=process.env.PROPSTACK_PUBLIC_API_KEY;
 process.env.PROPSTACK_PUBLIC_API_KEY='reference-cache-test-unique';
 const units=Array.from({length:8},(_,i)=>({id:i+1,title:'Haus '+i,city:'Essen',marketing_type:'BUY',status:{id:8},broker_id:6,updated_at:'v1',
 images:[{is_private:false,medium_url:'https://example.invalid/synthetic.jpg'}]}));
 let detailReads=0,directoryReads=0,active=0,peak=0,fail=false;
 global.fetch=async(url)=>{
  const p=new URL(url).pathname;
  if(p.endsWith('property_statuses'))return Response.json([{id:8,name:'Verkauft'}]);
  if(p.endsWith('/units'))return Response.json({data:units,meta:{total_count:units.length}});
  if(p.endsWith('/brokers')){directoryReads++;return Response.json([{id:6,name:'Nico Hryn'},{id:7,name:'Maximilian Werner'}]);}
  detailReads++;active++;peak=Math.max(peak,active);
  await new Promise(r=>setTimeout(r,5));active--;
  if(fail)throw Object.assign(new Error('synthetic timeout'),{name:'TimeoutError'});
  const unit=units.find(u=>String(u.id)===p.split('/').pop());
  return Response.json({...unit,custom_fields:{einkaufsmakler:{value:6},verkaufsmakler:{value:7}}});
 };
 const call=async()=>{const res={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(body){this.body=body;return this}};await references({method:'GET',query:{}},res);assert.equal(res.code,200);return res;};
 try{
  const a=await call();assert.equal(detailReads,8);assert.equal(directoryReads,1);assert.equal(peak,4);
  for(const p of a.body.references)assert.deepEqual(p.participants,[{profile:'maximilian-werner',role:'sale'},{profile:'nico-hryn',role:'acquisition'}]);
  const b=await call();assert.deepEqual(b.body,a.body);assert.equal(detailReads,8);assert.equal(directoryReads,1);
  units[0].updated_at='v2';await call();assert.equal(detailReads,9);
  units.forEach(u=>u.updated_at='v3');fail=true;
  const c=await call();assert.equal(detailReads,13);assert.equal(c.body.references.length,8);assert.equal(c.headers['Cache-Control'],'no-store');
  const d=await call();assert.equal(detailReads,13);assert.equal(d.body.enrichmentComplete,false);assert.equal(d.body.references.length,8);
 }finally{global.fetch=originalFetch;if(originalKey===undefined)delete process.env.PROPSTACK_PUBLIC_API_KEY;else process.env.PROPSTACK_PUBLIC_API_KEY=originalKey;}
});

test('expanded roles join the verified public listing by ID without needing individual detail or republishing private cards',async()=>{
 const originalFetch=global.fetch,originalKey=process.env.PROPSTACK_PUBLIC_API_KEY;
 process.env.PROPSTACK_PUBLIC_API_KEY='expanded-shape-fixture';
 const units=[{id:1,title:'Haus',city:'Essen',marketing_type:'BUY',status:{id:8},images:[{is_private:false,medium_url:'https://example.invalid/synthetic.jpg'}]}];
 const calls=[];
 global.fetch=async(url)=>{
  const u=new URL(url);calls.push(u);
  if(u.pathname.endsWith('property_statuses'))return Response.json([{id:8,name:'Verkauft'}]);
  if(u.pathname.endsWith('/units')){
   if(u.searchParams.get('expand')==='1')return Response.json({data:[{id:1,broker_id:6,custom_fields:{einkaufsmakler:{value:6},verkaufsmakler:{value:7}}},{id:2,broker_id:7}],meta:{total_count:2}});
   return Response.json({data:units,meta:{total_count:1}});
  }
  if(u.pathname.endsWith('/brokers'))return Response.json([{id:6,name:'Nico Hryn'},{id:7,name:'Maximilian Werner'}]);
  throw Error('Must not fetch individual details');
 };
 const res={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},json(body){this.body=body;return this}};
 try{
  await references({method:'GET',query:{}},res);
  assert.equal(res.code,200);assert.equal(res.body.references.length,1);assert.equal(res.body.enrichmentComplete,true);
  assert.deepEqual(res.body.references[0].participants,[{profile:'maximilian-werner',role:'sale'},{profile:'nico-hryn',role:'acquisition'}]);
  assert.equal(calls.length,4);assert.ok(calls.some(u=>u.searchParams.get('expand')==='1'&&u.searchParams.get('property_ids')==='1'));
  assert.ok(calls.every(u=>!/^\/v1\/units\/\d+$/.test(u.pathname)));
 }finally{global.fetch=originalFetch;if(originalKey===undefined)delete process.env.PROPSTACK_PUBLIC_API_KEY;else process.env.PROPSTACK_PUBLIC_API_KEY=originalKey;}
});
