import {get,put} from '@vercel/blob';
const path='telli/state-v1.json';
const slot=900000;
export async function openLedger(){
 const r=await get(path,{access:'private',useCache:false});
 if(r&&(!r.blob?.etag||!r.stream))throw Error('LEDGER');
 let etag=r?.blob.etag;
 const state=r?await new Response(r.stream).json():{ids:[],runs:[],lock:0};
 if(!state.ids.every(x=>Number.isSafeInteger(x)&&x>0)||!Array.isArray(state.runs))throw Error('LEDGER');
 if(state.lock>Date.now())throw Error('LOCK');
 const save=async()=>{
  const result=await put(path,JSON.stringify(state),{addRandomSuffix:false,access:'private',contentType:'application/json',...(etag?{allowOverwrite:true,ifMatch:etag}:{})});
  if(!result.etag)throw Error('LEDGER');
  etag=result.etag
 };
 return {
  ids:state.ids,
  async track(ids){
   state.ids=ids;state.lock=Date.now()+320000;
   await save()
  },
  async record(summary,rows,ids){
   const q=Math.floor(Date.parse(summary.started)/slot);
   state.ids=ids;state.lock=0;
   const changes=rows.filter(x=>['SET','REMOVE','REVIEW'].includes(x[3]));
   state.runs=state.runs.filter(x=>x.q>q-208);
   state.runs.push({q,...summary,changes,paused:rows.filter(x=>x[1]==='PAUSE').map(x=>x[0]),invalid:rows.filter(x=>x[1]!=='ACTIVE'&&['SET','KEEP_ON'].includes(x[3])).length});
   await save();
   const recent=state.runs.filter(x=>x.q>=q-191);
   const count=k=>recent.reduce((n,x)=>n+(x[k]||0),0);
   const timeSlots=new Set(recent.map(x=>x.q));
   const span=q-recent[0].q+1;
   const missing=Array.from({length:span},(_,i)=>q-i).filter(i=>!timeSlots.has(i));
   const unique=k=>[...new Set(recent.flatMap(r=>r.changes.filter(x=>x[3]===k).map(x=>x[0])))];
   const stats={from:recent[0].started,to:summary.started,runs:recent.length,slots:timeSlots.size,missing,
    checks:count('n'),failedReads:count('failedReads'),recovered:count('recovered'),free:count('FREE'),none:count('NONE'),full:count('FULL'),added:count('SET'),removed:count('REMOVE'),reviews:count('errors'),drift:recent.filter(x=>x.drift.length).length,
    paused:count('PAUSE'),invalid:count('invalid'),pausedObjects:[...new Set(recent.flatMap(x=>x.paused))],
    setObjects:unique('SET'),removedObjects:unique('REMOVE'),reviewObjects:unique('REVIEW')};
   console.log('CONTROL '+JSON.stringify(stats))
  }
 }
}
