import assert from 'node:assert/strict';
process.env.PROPSTACK_API_KEY='fixture';
const {compare,attempt,advice,status,nextGroups,update}=await import('./sync.mjs');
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
async function retryTests(){
 let calls=0;const pause=async()=>{},log=()=>{};
 const output=await attempt('events',0,async()=>{if(++calls<3)throw new DOMException('timeout','TimeoutError');return []},pause,log);
 assert.deepEqual(output,[]);assert.equal(calls,3);
 calls=0;
 await assert.rejects(attempt('booking',0,async()=>{calls++;throw Error('HTTP_503')},pause,log));assert.equal(calls,3);
 calls=0;
 await assert.rejects(attempt('events',0,async()=>{calls++;throw Error('HTTP_403')},pause,log));assert.equal(calls,1);
 assert.equal(advice(['ERROR_TIMEOUT'],true),'REVIEW');
 assert.equal(advice(['ERROR_NO_LINK'],false),'REVIEW');
 assert.equal(advice(['FULL'],true),'REMOVE');
 assert.equal(advice(['ERROR_TIMEOUT','FREE'],false),'REVIEW');
 console.log('CHECK retry tests passed')
}
await retryTests();

const unit={id:123,unit_id:'SLS 1',archived:false,property_status:{name:'Vermarktung'},custom_fields:{telli_anrufassistent:{value:true}},group_ids:[1234,98]};
const pause={...unit,property_status:{name:'Vermarktungspause'}};
assert.equal(status(unit),'ACTIVE');
assert.equal(status(pause),'PAUSE');
assert.equal(advice(['FREE'],true,status(pause)),'REMOVE');
assert.equal(advice(['FREE'],false,status(pause)),'KEEP_OFF');
assert.equal(advice(['FREE'],true,'DISABLED'),'REMOVE');
assert.equal(advice([],true,'UNKNOWN'),'REVIEW');
assert.equal(advice(['FREE','ERROR_TIMEOUT'],true),'REVIEW');
assert.throws(()=>nextGroups(pause,'SET'));
assert.throws(()=>nextGroups({...unit,group_ids:null},'SET'));
let record=structuredClone(unit),writes=0;
globalThis.fetch=async(url,opt)=>{
 const route=new URL(url);
 assert.equal(route.origin,'https://api.propstack.de');
 if(opt.method==='PUT'){
  assert.equal(route.pathname,'/v1/units/123');
  const body=JSON.parse(opt.body);
  const target=writes++===0?[98,1234,769862]:[98,1234];
  assert.deepEqual(body,{property:{group_ids:target}});
  record.group_ids=target;
  return new Response(null,{status:204})
 }
 return Response.json(route.pathname.endsWith('/123')?{id:123,property_groups:record.group_ids.map(id=>({id}))}:{meta:{total_count:1},data:[record]})
};
await update(unit,'SET');
await assert.rejects(update(unit,'SET'),/CONFLICT/);
record.property_status=pause.property_status;
await update(structuredClone(record),'REMOVE');
assert.equal(writes,2);
assert.deepEqual(record.group_ids,[98,1234]);
console.log('CHECK scope, preservation, conflict, verification passed')

assert.equal(advice(['FREE','UNKNOWN'],false),'REVIEW');
assert.equal(advice(['FULL','FULL'],true),'REMOVE');
assert.equal(advice(['FREE'],true,'ACTIVE'),'KEEP_ON');
assert.equal(advice(['FREE'],false,'INACTIVE'),'KEEP_OFF');
assert.equal(advice(['FREE'],true,'ARCHIVED'),'REMOVE');
assert.equal(status({...unit,archived:true}),'ARCHIVED');
assert.equal(status({...unit,property_status:{name:'Reserviert'}}),'INACTIVE');
assert.equal(status({...unit,property_status:null}),'UNKNOWN');
assert.equal(status({...unit,custom_fields:{}}),'UNKNOWN');
assert.equal(status({...unit,custom_fields:{},confirmedOff:true}),'DISABLED');
assert.equal(status({...unit,custom_fields:{telli_anrufassistent:{value:false}}}),'DISABLED');
console.log('CHECK status transitions passed')
process.env.VERCEL_ENV='production';
process.env.CRON_SECRET='x'.repeat(48);
const {default:handler}=await import('./api/sync.mjs');
for(const [method,authorization] of [['GET',''],['GET','Bearer '+'z'.repeat(48)],['POST','Bearer '+process.env.CRON_SECRET]]){
 const res={setHeader(){},status(code){assert.equal(code,401);return this},end(){this.done=true}};
 await handler({method,headers:{authorization}},res);
 assert.equal(res.done,true)
}
console.log('CHECK authorization passed')
