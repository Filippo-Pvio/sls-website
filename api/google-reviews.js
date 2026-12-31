// Protected C preview. Never fall back to a billable Maps credential.
const branch = 'preview/sls-bewertungen-c-261231';
const prefix = 'sls:preview:rating-c:v1:';
async function redis(...command) {
  const {KV_REST_API_URL:url,KV_REST_API_TOKEN:token}=process.env;
  if (!url || !token) throw Error('counter missing');
  const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(command),signal:AbortSignal.timeout(2200)});
  const data=await response.json();
  if (!response.ok || data.error) throw Error('counter unavailable');
  return data.result;
}
const reserve=`
local month=tonumber(redis.call('GET',KEYS[1]) or 0)
local day=tonumber(redis.call('GET',KEYS[2]) or 0)
if month>=900 or day>=80 then return -1 end
redis.call('INCR',KEYS[1])
redis.call('EXPIRE',KEYS[1],3456000)
redis.call('INCR',KEYS[2])
redis.call('EXPIRE',KEYS[2],259200)
return month+1`;
async function places(path,fields,body) {
  const parts=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const n=await redis('EVAL',reserve,2,prefix+parts.slice(0,7),prefix+parts);
  if(!Number.isInteger(n)||n<1||n>900)throw Error('limit');
  if([720,855,900].includes(n))console.warn('sls_rating_c_budget',n);
  const r=await fetch('https://places.googleapis.com/v1/'+path,{method:body?'POST':'GET',headers:{'X-Goog-Api-Key':process.env.SLS_C_DEMO_ONLY,'X-Goog-FieldMask':fields,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(4000)});
  if(!r.ok)throw Error('places '+r.status);
  return r.json();
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!==branch||!process.env.SLS_C_DEMO_ONLY)return res.status(404).end();
  if(req.method!=='GET')return res.status(405).end();
  try{
    let id=await redis('GET',prefix+'dorsten');
    if(!id){
      const lock=await redis('SET',prefix+'setup','1','NX','EX',15);
      if(lock!=='OK')throw Error('setup');
      const result=await places('places:searchText','places.id,places.displayName,places.formattedAddress',{textQuery:'SLS Immobilienpartner GmbH, Ubierweg 2, 46286 Dorsten',regionCode:'DE',languageCode:'de',maxResultCount:3});
      const match=result.places?.filter(p=>/SLS Immobilienpartner/i.test(p.displayName?.text)&&/Ubierweg 2, 46286 Dorsten/i.test(p.formattedAddress));
      if(match?.length!==1)throw Error('location');
      id=match[0].id;
      await redis('SET',prefix+'dorsten',id);
    }
    if(!/^[a-zA-Z0-9_-]{10,180}$/.test(id))throw Error('id');
    const data=await places('places/'+id+'?languageCode=de','rating,userRatingCount');
    if(!(data.rating>0&&data.rating<=5&&Number.isInteger(data.userRatingCount)))throw Error('rating missing');
    return res.status(200).json({rating:data.rating,userRatingCount:data.userRatingCount,placeId:id});
  }catch(e){console.warn('sls_rating_c_fallback',/^(counter missing|counter unavailable|limit|setup|places \d+|location|rating missing|id)$/.test(e.message)?e.message:'unavailable');return res.status(503).json({available:false})}
}