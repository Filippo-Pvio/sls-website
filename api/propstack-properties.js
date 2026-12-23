import {pilotEnabled} from '../lib/region-release.mjs'
import {inquiryMode} from '../lib/property-inquiry.mjs';
import {readPublicPropstack,withPublicReadBudget} from '../lib/public-propstack-read.mjs';
import {logOperationalFailure} from '../lib/operational-log.mjs';
import {propertyCard,queryProperties,cachedCatalog,propertyFilters} from '../lib/property-catalog.mjs';
import {similarProperties} from '../assets/property-similarity.mjs';
import {publicUnit} from '../lib/propstack-preview.mjs';
import {publicPropertyFacts,publicPropertySourceFields} from '../lib/public-property-facts.mjs';

const LIST_PAGE_SIZE=9;
const PUBLIC_STATUS_NAME='vermarktung';

const read=(path,key)=>readPublicPropstack(path,key);
const readMaybe=(path,key)=>readPublicPropstack(path,key,{allowMissing:true});

function explicitlyUnavailable(unit,statusId){
  return unit.archived===true || (typeof unit.marketing_type==='string' && unit.marketing_type!=='' && unit.marketing_type!=='BUY') ||
    (unit.status?.id!=null && String(unit.status.id)!==String(statusId)) || unit.status?.nonpublic===true;
}
function notFound(res){return res.status(404).json({error:'Objekt nicht gefunden',code:'PROPERTY_NOT_FOUND'});}
function withdrawn(res){return res.status(410).json({
    error:'Dieses Objekt ist nicht mehr verfügbar.',
    code:'PROPERTY_UNAVAILABLE'
  });
}
async function unavailableResponse(id,key,statusId,res){
  const raw=await readMaybe(`units/${encodeURIComponent(id)}?new=1`,key);
  if(raw===null)return notFound(res);
  if(String(raw?.id)!==String(id))throw new Error('Invalid property detail');
  if(explicitlyUnavailable(raw,statusId))return withdrawn(res);
  // A missing public listing and a detail that does not confirm withdrawal
  // are inconsistent or incomplete provider data, not proof of unavailability.
  throw new Error('Inconsistent public property listing');
}

const normalise=value=>String(value||'').trim().toLocaleLowerCase('de-DE');

async function resolvePublicStatus(key){
  const result=await read('property_statuses',key);
  const statuses=Array.isArray(result.data)?result.data:Array.isArray(result)?result:[];
  const matches=statuses.filter(status=>
    normalise(status?.name)===PUBLIC_STATUS_NAME &&
    status?.nonpublic!==true
  );
  if(matches.length!==1||!/^\d+$/.test(String(matches[0].id)))throw new Error('Aktiver Vermarktungsstatus in Propstack nicht eindeutig gefunden');
  return matches[0];
}

function isPublished(unit){
  return Boolean(
    unit &&
    /^\d+$/.test(String(unit.id||'')) &&
    unit.archived!==true &&
    unit.marketing_type==='BUY' &&
    unit.status?.nonpublic!==true
  );
}

async function listingById(id,key,statusId){
  const query=new URLSearchParams({
    with_meta:'1',
    expand:'1',
    property_ids:String(id),
    status:String(statusId),
    marketing_type:'BUY',
    archived:'-1',
    per:'100'
  });
  const result=await read(`units?${query}`,key);
  if(!Array.isArray(result?.data))throw new Error('Invalid property listing response');
  return result.data.find(unit=>
    String(unit.id)===String(id) && isPublished(unit) &&
    // Propstack may omit the nested status in filtered/expanded list rows.
    // The exact status filter is authoritative unless the payload contradicts it.
    (unit.status?.id==null || String(unit.status.id)===String(statusId))
  )||null;
}

async function pageListings(key,statusId,page,per,sort,regionalFeatures=false){
  const sortMap={
    'default':['updated_at','desc'],
    'newest':['updated_at','desc'],
    'price-asc':['price','asc'],
    'price-desc':['price','desc'],
    'area-desc':['living_space','desc']
  };
  const [sortBy,order]=sortMap[sort]||sortMap.default;
  const query=new URLSearchParams({
    with_meta:'1',
    expand:'1',
    status:String(statusId),
    marketing_type:'BUY',
    archived:'-1',
    per:String(per),
    page:String(page),
    sort_by:sortBy,
    order
  });
  const result=await read(`units?${query}`,key);
  if(!Array.isArray(result?.data))throw new Error('Invalid property listing response');
  const rows=result.data;
  const items=rows.filter(isPublished).map(unit=>publicUnit(unit,{imageSize:'medium'})).map(p=>{
    const card=propertyCard(p);
    if(regionalFeatures){
      card.featuresPublic=p.amenities.filter(a=>['Balkon','Garage','Garten'].includes(a));
      if(p.objectFacts.some(f=>f.label==='Terrassen'&&Number(f.value)>0))card.featuresPublic.push('Terrasse');
    }
    return card;
  });
  const metaTotal=Number(result.meta?.total_count);
  const total=Number.isFinite(metaTotal)?metaTotal:((page-1)*per+rows.length+(rows.length===per?1:0));
  return {
    items,
    total,
    page,
    per,
    hasMore:page*per<total && rows.length>0
  };
}

const getCatalog=cachedCatalog(async(key,statusId)=>{
  const items=[];
  for(let page=1;page<=50;page++){
    const result=await pageListings(key,statusId,page,100,'default');
    items.push(...result.items);
    if(!result.hasMore)return [...new Map(items.map(p=>[String(p.id),p])).values()];
  }
  throw new Error('Public catalog exceeds safety limit');
});

function mergeDetail(summary,detail){
  const combined={...summary,...detail,status:summary.status,images:detail.images?.length?detail.images:summary.images};
  combined.broker={...(summary.broker||{}),...(detail.broker||{})};
  const unwrap=value=>value&&typeof value==='object'&&'value' in value?value.value:value;
  for(const field of new Set([
    'price','object_price','living_space','property_space_value','number_of_rooms',
    'number_of_bed_rooms','number_of_bath_rooms','plot_area','construction_year',
    'rs_type','rs_category','city','zip_code',...publicPropertySourceFields
  ])){
    const detailValue=unwrap(combined[field]);
    const summaryValue=unwrap(summary[field]);
    if((detailValue==null||detailValue==='')&&summaryValue!=null&&summaryValue!=='')combined[field]=summary[field];
  }
  return combined;
}

export default function handler(req,res){return withPublicReadBudget(()=>handle(req,res));}
async function handle(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if(req.method!=='GET')return res.status(405).json({error:'Methode nicht erlaubt'});

  const key=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
  if(!key)return res.status(503).json({error:'Propstack ist noch nicht verbunden.'});

  try{
    const status=await resolvePublicStatus(key);
    const id=req.query.id;
    if(req.query.summary){
      const summary=String(req.query.summary);
      if(!/^\d+$/.test(summary))return res.status(404).json({error:'Objekt nicht gefunden'});
      const row=await listingById(summary,key,status.id);
      if(!row)return await unavailableResponse(summary,key,status.id,res);
      res.setHeader('Cache-Control','public, s-maxage=60');
      return res.status(200).json({items:[propertyCard(publicUnit(row,{imageSize:'medium'}))]});
    }


    if(id)return await detailResponse(id,key,status,res);

    // Complete public website selection for unattended displays, never a partial page.
    if(req.query.display==='1'){
      const items=await getCatalog(key,status.id);
      res.setHeader('Cache-Control','public, s-maxage=60');
      return res.status(200).json({items,total:items.length});
    }

    const page=Math.max(1,Number.parseInt(req.query.page||'1',10)||1);
    const requestedPer=Number.parseInt(req.query.per||String(LIST_PAGE_SIZE),10)||LIST_PAGE_SIZE;
    const per=Math.min(LIST_PAGE_SIZE,Math.max(1,requestedPer));
    const sort=String(req.query.sort||'default');
    let result;
    if(req.query.filters==='1'){
      const filters=propertyFilters(await getCatalog(key,status.id));
      res.setHeader('Cache-Control','public, s-maxage=300, stale-while-revalidate=600');
      return res.status(200).json({filters});
    }
    const needsCatalog=req.query.map==='1'||req.query.similarTo||['query','city','type','subtype','price','area','rooms'].some(k=>Boolean(req.query[k]));
    if(needsCatalog){
      const catalog=await getCatalog(key,status.id);
      if(req.query.similarTo){
        const current=catalog.find(p=>String(p.id)===String(req.query.similarTo));
        result={items:current?similarProperties(current,catalog):[]};
      }else{
        const found=queryProperties(catalog,req.query);
        result=req.query.map==='1'
          ?{items:found.map(({id,zip,city,price})=>({id,zip,city,price})),total:found.length}
          :{items:found.slice((page-1)*per,page*per),total:found.length,page,per,hasMore:page*per<found.length};
      }
    }else result=await pageListings(key,status.id,page,per,sort);
    res.setHeader('Cache-Control','public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json(result);
  }catch(error){
    logOperationalFailure('property_feed_failed',error);
    return res.status(502).json({error:'Propstack-Objekte sind momentan nicht abrufbar.',code:'PROPERTY_SERVICE_UNAVAILABLE'});
  }
}

async function detailResponse(id,key,status,res){
      if(!/^\d+$/.test(String(id)))return res.status(404).json({error:'Objekt nicht gefunden'});
      const summary=await listingById(id,key,status.id);
      if(!summary)return await unavailableResponse(id,key,status.id,res);

      const detail=await readMaybe(`units/${encodeURIComponent(id)}?new=1`,key);
      // A filtered public row and a missing detail contradict each other.
      // Do not claim removal on an inconsistent provider snapshot.
      if(detail===null)throw new Error('Inconsistent public property detail');
      if(String(detail?.id)!==String(id))throw new Error('Invalid property detail');
      if(explicitlyUnavailable(detail,status.id))return withdrawn(res);

      const combined=mergeDetail(summary,detail);
      const brokerId=detail.broker_id||summary.broker_id||combined.broker?.id;
      if(brokerId&&(!combined.broker?.phone||!combined.broker?.email)){
        try{
          const brokers=await read('brokers',key);
          const all=Array.isArray(brokers)?brokers:(brokers.data||[]);
          const full=all.find(b=>String(b.id)===String(brokerId));
          if(full)combined.broker={...full,...Object.fromEntries(Object.entries(combined.broker||{}).filter(([,value])=>value))};
        }catch(error){
          logOperationalFailure('property_broker_details_failed',error,'warn');
        }
      }

      const publicListing=publicUnit(summary);
      const publicDetail=publicUnit(combined);
      for(const field of ['price','area','rooms','city','zip']){
        if(publicListing[field]!=null&&publicListing[field]!=='')publicDetail[field]=publicListing[field];
      }
      if(publicListing.type!=='Immobilie'){publicDetail.type=publicListing.type;publicDetail.rs_type=publicListing.rs_type;}
      if(publicListing.rs_category){publicDetail.rs_category=publicListing.rs_category;publicDetail.subtype=publicListing.subtype;}
      for(const field of ['bedrooms','baths','year']){
        if(publicDetail[field]==null)publicDetail[field]=publicListing[field];
      }
      publicDetail.objectFacts=publicPropertyFacts(combined,publicDetail);
      const mode=inquiryMode();
      publicDetail.inquiryEnabled=mode!=='disabled';
      publicDetail.inquiryTestMode=mode!=='live';

      return res.status(200).json({items:[publicDetail]});

}

export function propertyDetailResult(id){return withPublicReadBudget(()=>detailWithinBudget(id));}
async function detailWithinBudget(id){
  const result={status:200,body:null};
  const res={status(code){result.status=code;return this},json(body){result.body=body;return result}};
  if(!/^\d+$/.test(String(id)))return res.status(404).json({code:'PROPERTY_NOT_FOUND'});
  const key=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
  if(!key)return res.status(503).json({code:'PROPERTY_SERVICE_UNAVAILABLE'});
  try{return await detailResponse(id,key,await resolvePublicStatus(key),res)}
  catch(error){logOperationalFailure('property_html_failed',error);return res.status(502).json({code:'PROPERTY_SERVICE_UNAVAILABLE'})}
}

export function publicCatalogResult(){return withPublicReadBudget(publicCatalogWithinBudget);}
async function publicCatalogWithinBudget(){
  const key=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
  if(!key)return {status:503,items:[]};
  try{return {status:200,items:await getCatalog(key,(await resolvePublicStatus(key)).id)}}
  catch(error){logOperationalFailure('property_catalog_failed',error);return {status:503,items:[]}}
}

// Used only by the regional index. Reuse public status, visibility and field selection.
// The current inventory spans two pages. Read at most two at once within the same budget.
export function regionalCatalogResult(){
  return withPublicReadBudget(async()=>{
    const key=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
    if(!key)return {status:503,items:[]};
    try{
      const {id}=await resolvePublicStatus(key);
      const load=page=>pageListings(key,id,page,100,'default',pilotEnabled());
      const [first,second]=await Promise.allSettled([load(1),load(2)]);
      if(first.status==='rejected')throw first.reason;
      const result=first.value;
      const rows=[...result.items];
      if(result.hasMore){
        if(second.status==='rejected')throw second.reason;
        rows.push(...second.value.items);
        let more=second.value.hasMore;
        for(let page=3;more&&page<=50;page++){
          const next=await load(page);
          rows.push(...next.items);
          more=next.hasMore;
        }
        if(more)throw Error('Regional catalog page limit');
      }
      return {status:200,items:[...new Map(rows.map(p=>[String(p.id),p])).values()]};
    }catch(error){
      logOperationalFailure('property_catalog_failed',error);
      return {status:503,items:[]};
    }
  });
}
