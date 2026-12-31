// Dedicated Places key. Preview and production share the same monthly allowance.
const branch = 'preview/sls-bewertungen-c-261231';
const prefix = 'sls:places:dorsten:v1:';
async function redis(...command) {
  const {KV_REST_API_URL:url,KV_REST_API_TOKEN:token}=process.env;
  if (!url || !token) throw Error('counter missing');
  const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(command),signal:AbortSignal.timeout(2200)});
  const data=await response.json();
  if (!response.ok || data.error) throw Error('counter unavailable');
  return data.result;
}
// Count attempts before calling Google, including failed requests. Never store Google data.
const monthlyLimit=5000;
const thresholds=[25,40,60];
// Planning assumption only. Net USD 20 per 1,000, no guaranteed currency conversion.
const estimate=n=>Math.max(0,n-1000)*2; // cents at a planning rate of EUR 1 per USD
const reserve=`
local m=tonumber(redis.call('GET',KEYS[1]) or 0)
local d=tonumber(redis.call('GET',KEYS[2]) or 0)
if m>=tonumber(ARGV[1]) then return -1 end
if d>=tonumber(ARGV[2]) then return -2 end
if redis.call('EXISTS',KEYS[3])==1 then return -3 end
local rate=redis.call('INCR',KEYS[4])
if rate==1 then redis.call('EXPIRE',KEYS[4],65) end
if rate>12 then return -4 end
local n=redis.call('INCR',KEYS[1])
redis.call('EXPIRE',KEYS[1],3456000)
redis.call('INCR',KEYS[2])
redis.call('EXPIRE',KEYS[2],259200)
return n`;
const warning=(event,fields={})=>console.warn(JSON.stringify({event:'sls_c_'+event,...fields}));
export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  const preview=process.env.VERCEL_ENV==='preview'&&process.env.VERCEL_GIT_COMMIT_REF===branch;
  if((!preview&&process.env.VERCEL_ENV!=='production')||!process.env.SLS_DORSTEN_PLACES_KEY)return res.status(404).end();
  if(req.method!=='GET')return res.status(405).end();
  const fail=(status)=>res.status(status).json({available:false});
  const now=new Date();
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const month=day.slice(0,7);
  const keys=[prefix+month,prefix+day,prefix+'cooldown',prefix+'minute:'+Math.floor(now.getTime()/60000)];
  try {
    if(req.query?.status==='kosten'){
      if(!preview)return res.status(404).end();
      const vals=await redis('MGET',...keys);
      if(!Array.isArray(vals)||vals.length!==4)throw Error('counter');
      const attempts=Number(vals[0]??0),today=Number(vals[1]??0);
      if(![attempts,today].every(x=>Number.isSafeInteger(x)&&x>=0))throw Error('counter');
      return res.status(200).json({preview:true,day,month,attempts,today,monthlyLimit,cooldown:!!vals[2],
        planningEURperUSD:1,projectedNetEUR:estimate(attempts)/100,
        alertsEUR:thresholds.filter(t=>estimate(attempts)>=t*100),thresholdsEUR:thresholds,
        note:'Nur Variante C. Prognose mit 1.000 freien Abrufen. Kein Rechnungsbetrag.'});
    }
    const h=req.headers;
    if(h['x-sls-rating']!=='dorsten'||(h['sec-fetch-site']&&h['sec-fetch-site']!=='same-origin')||
      /bot\b|crawler|spider|preview|headlesschrome|facebookexternalhit|lighthouse|slurp|bingbot|googlebot|semrush|ahrefs/i.test(h['user-agent']||'')||
      /prefetch|prerender/i.test([h.purpose,h['sec-purpose']].join(' ')))return res.status(204).end();
    const n=await redis('EVAL',reserve,4,...keys,monthlyLimit,monthlyLimit);
    if(!Number.isSafeInteger(n)||n===0||n>monthlyLimit)throw Error('counter');
    if(n<0)return fail(n===-3?503:429);
    for(const t of thresholds)if(estimate(n-1)<100*t && estimate(n)>=100*t)warning('budget',{month,n,thresholdEUR:t});
    if(n===monthlyLimit)warning('monthly_stop',{month,n});
    const id='ChIJg9Qqw21hGooR64XOwpRnmd8';
    const response=await fetch('https://places.googleapis.com/v1/places/'+id+'?languageCode=de',{headers:{
      'X-Goog-Api-Key':process.env.SLS_DORSTEN_PLACES_KEY,'X-Goog-FieldMask':'rating,userRatingCount'
    },cache:'no-store',signal:AbortSignal.timeout(4000)});
    if(!response.ok){
      warning('upstream',{status:response.status});
      await redis('SET',keys[2],'1','EX',[403,429].includes(response.status)?900:60);
      return fail(503);
    }
    const data=await response.json();
    if(!Number.isFinite(data.rating)||data.rating<=0||data.rating>5||!Number.isSafeInteger(data.userRatingCount)||data.userRatingCount<1)throw Error('rating');
    return res.status(200).json({rating:data.rating,userRatingCount:data.userRatingCount});
  }catch{warning('fallback');return fail(503)}
}
