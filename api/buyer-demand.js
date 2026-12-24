import {logOperationalFailure} from '../lib/operational-log.mjs';
import {scopedPropstackKey} from '../lib/propstack-access.mjs';
import {withReadSecurity} from '../lib/form-security.mjs';
import {createHmac} from 'node:crypto';
import {parseDemand,countDemand,demandInventory} from '../lib/buyer-demand.mjs';
let snapshot=null,inflight=null;const limits=new Map();
async function profiles(key){
  if(snapshot&&snapshot.until>Date.now())return snapshot;if(inflight)return inflight;
  inflight=(async()=>{
    const deadline=Date.now()+39000,all=[],seen=new Set();
    const stop=new AbortController();
    async function page(number){
      for(let attempt=0;attempt<2;attempt++){
        const remaining=deadline-Date.now();
        if(remaining<=0)throw new Error('read_timeout');
        const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(Math.min(10000,remaining))]);
        try{
          const r=await fetch('https://api.propstack.de/v1/saved_queries?per=250&page='+number,{headers:{'X-API-KEY':key},signal});
          if(!r.ok)throw new Error('read_http_'+r.status);
          const data=await r.json(),rows=Array.isArray(data)?data:data.data;
          if(!Array.isArray(rows))throw new Error('unexpected_list_schema');
          return {rows,total:Number(data.meta?.total_count??NaN)};
        }catch(error){
          const transient=error.name==='TimeoutError'||error.message==='fetch failed'||/^read_http_(502|503|504)$/.test(error.message);
          if(stop.signal.aborted||attempt||!transient||deadline-Date.now()<2000)throw error;
          await new Promise(resolve=>setTimeout(resolve,250));
        }
      }
    }
    async function batch(start,length){
      try{return await Promise.all(Array.from({length},(_,i)=>page(start+i)));}
      catch(error){stop.abort();throw error;}
    }
    function append(rows){for(const row of rows){if(!row.id||seen.has(String(row.id)))throw new Error('pagination_repeated');seen.add(String(row.id));all.push(row);}}
    const first=await page(1);append(first.rows);
    if(Number.isFinite(first.total)){
      if(first.total>25000)throw new Error('pagination_limit');if(first.total>0&&!first.rows.length)throw new Error('empty_first_page');
      const size=first.rows.length||100,pages=Math.ceil(first.total/size);
      for(let start=2;start<=pages;start+=6){const group=await batch(start,Math.min(6,pages-start+1));for(const p of group)append(p.rows);}
      if(all.length!==first.total)throw new Error('pagination_incomplete');
    }else{
      const size=first.rows.length;let finished=size===0;
      for(let start=2;!finished;start+=6){
        if(start>250)throw new Error('pagination_limit');
        const group=await batch(start,Math.min(6,251-start));
        for(const p of group){if(finished){if(p.rows.length)throw new Error('pagination_inconsistent');continue;}append(p.rows);if(all.length>25000)throw new Error('pagination_limit');finished=p.rows.length<size;}
      }
    }
    const distribution={};for(const label of ['BUY','RENT','UNSET','OTHER']){const selected=all.filter(p=>{const type=String(p.marketing_type??'').trim();return label==='UNSET'?!type:label==='OTHER'?type&&!['BUY','RENT'].includes(type):type===label;});const clients=rows=>new Set(rows.filter(p=>Number.isSafeInteger(Number(p.client_id))&&Number(p.client_id)>0).map(p=>String(p.client_id))).size;distribution[label]={profiles:selected.length,activeProfiles:selected.filter(p=>p.active===true).length,clients:clients(selected),activeClients:clients(selected.filter(p=>p.active===true))};}const activeAll=all.filter(p=>p.active===true),unique=rows=>new Set(rows.filter(p=>Number.isSafeInteger(Number(p.client_id))&&Number(p.client_id)>0).map(p=>String(p.client_id))).size;
    console.info('SLS buyer demand distribution',JSON.stringify({profiles:all.length,clients:unique(all),activeClients:unique(activeAll),activeBuyOrUnsetClients:unique(activeAll.filter(p=>p.marketing_type==='BUY'||!String(p.marketing_type??'').trim())),distribution}));
    // Aggregate linkage coverage only. No IDs, object details or contact data in logs.
    if(process.env.VERCEL_ENV==='preview' && process.env.VERCEL_GIT_COMMIT_REF==='preview/phase-452-kaeuferfinder'){
      const unknown=activeAll.filter(p=>!String(p.marketing_type??'').trim());
      const fields=['inquiry_id','request_id','unit_id','property_id','real_estate_id','source_unit_id','origin_unit_id','inquiry','property','unit','source','automatic','auto_generated','created_at','last_inquiry_at','last_activity_at'];
      const coverage=Object.fromEntries(fields.map(field=>[field,unknown.filter(p=>p[field]!=null&&p[field]!=='').length]));
      console.info('buyer_link_coverage',JSON.stringify({profiles:unknown.length,coverage}));
    }
    snapshot={rows:all,checkedAt:new Date().toISOString(),until:Date.now()+300000};return snapshot;
  })().finally(()=>{inflight=null;});return inflight;
}
export async function handler(req,res){res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Robots-Tag','noindex, nofollow');if(req.method!=='GET')return res.status(405).json({error:'Methode nicht erlaubt.'});const host=String(req.headers?.host||'').toLowerCase();if(!['sls.de','www.sls.de','sls-website-eight.vercel.app'].includes(host)&&!(process.env.VERCEL_ENV==='preview'&&/^[a-z0-9-]+\.vercel\.app$/.test(host))&&!(process.env.NODE_ENV!=='production'&&/^localhost(?::\d+)?$/.test(host)))return res.status(403).json({error:'Anfrage nicht erlaubt.'});const key=scopedPropstackKey('PROPSTACK_DEMAND_API_KEY');if(!key)return res.status(503).json({error:'Der automatische Nachfragecheck ist gerade nicht verfügbar. Wir prüfen die Nachfrage gerne persönlich für Sie.'});const summary=req.query?.summary==='1';let criteria;try{if(!summary)criteria=parseDemand(req.query||{});}catch(error){return res.status(400).json({error:error.message});}const now=Date.now();for(const [k,v] of limits)if(v.until<now)limits.delete(k);const ip=String(req.headers?.['x-vercel-forwarded-for']||req.headers?.['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0],hash=createHmac('sha256',key).update(ip).digest('hex'),limit=limits.get(hash)||{count:0,until:now+900000};limit.count++;limits.set(hash,limit);if(limit.count>30)return res.status(429).json({error:'Bitte versuchen Sie den Nachfragecheck später erneut.'});try{const data=await profiles(key),analysedClients=demandInventory(data.rows);if(summary)return res.status(200).json({analysedClients,checkedAt:data.checkedAt});const result=countDemand(data.rows,criteria);return res.status(200).json({...result,analysedClients,checkedAt:data.checkedAt,method:'Nur aktive, ausdrücklich als Kauf markierte Suchprofile mit Suchorten oder Suchradien im 5-km-Umfeld. Fehlende Budgetgrenzen schränken den Abgleich nicht ein. Ortsmittelpunkte sind Näherungen. Personen werden einmal gezählt; weitere Wünsche und konkrete Lage werden persönlich geprüft.'});}catch(error){if(error.status===429)return res.status(429).json({error:error.message});logOperationalFailure('buyer_demand_failed',error,'warn'); return res.status(503).json({error:'Der automatische Nachfragecheck ist gerade nicht verfügbar. Wir prüfen die Nachfrage gerne persönlich für Sie.'});}}

export default withReadSecurity("buyer-demand",handler,30);
