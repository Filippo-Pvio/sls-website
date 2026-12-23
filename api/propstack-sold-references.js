import {readPublicPropstack,withPublicReadBudget} from '../lib/public-propstack-read.mjs';
import {referenceParticipants,hasReferenceRoles} from '../lib/profile-reference-roles.mjs';
import {logOperationalFailure} from '../lib/operational-log.mjs';
import {cachedCatalog} from '../lib/property-catalog.mjs';
import {readSharedReferences,writeSharedReferences} from '../lib/shared-reference-cache.mjs';
import {referenceDisplayItem} from '../lib/reference-display.mjs';
import {referenceCacheScope,referenceCacheGet,referenceCacheSet,brokerDirectory,referenceRoleProjection} from '../lib/reference-broker-cache.mjs';
const PAGE_SIZE = 100;
const MAX_PAGES = 40;
// Match completed sales only. Never interpret "in Vermarktung" or "reserviert" as sold.
const SOLD_NAMES = new Set(['verkauft', 'erfolgreich vermarktet']);

const propstack=(path,key,options)=>readPublicPropstack(path,key,options);

function safeImage(images) {
  for (const item of Array.isArray(images) ? images : []) {
    if (item.is_private !== false || item.is_floorplan === true) continue;
    const value = item.medium_url || item.medium || item.big_url || item.big || item.url;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:') return url.href;
    } catch {
      // Ignore invalid or relative image URLs.
    }
  }
  return null;
}

function publicReference(unit, soldStatusIds) {
  if (!/^\d+$/.test(String(unit?.id)) ||
      !soldStatusIds.has(String(unit?.status?.id)) ||
      unit.marketing_type !== 'BUY') return null;
  const image = safeImage(unit.images);
  if (!image) return null;
  const title = String(unit.title?.value ?? unit.title ?? '').trim().slice(0, 130);
  const city = String(unit.city ?? '').trim().slice(0, 70);
  const zip = String(unit.zip_code ?? unit.zip ?? '').trim().slice(0, 12);
  if (!title || !city) return null;
  const brokerName = String(unit.broker?.name || '').trim().slice(0, 100);
  const brokerId = String(unit.broker_id || unit.broker?.id || '').trim();
  return { id: String(unit.id), title, city, zip: zip || null, image, brokerName: brokerName || null, brokerId: brokerId || null };
}

async function soldListings(key, statusIds, ordered = false, expanded = false, deadline = Infinity, propertyIds = []) {
  const units = [];
  const seen = new Set();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = new URLSearchParams({
      with_meta: '1', status: [...statusIds].join(','),
      marketing_type: 'BUY', archived: '-1',
      per: String(PAGE_SIZE), page: String(page)
    });
    if (ordered) { query.set('sort_by','unit_id.raw'); query.set('order','asc'); }
    if (expanded) query.set('expand','1');
    if (propertyIds.length) query.set('property_ids',propertyIds.join(','));
    const response = await propstack(`units?${query}`, key, {deadline});
    if (!Array.isArray(response.data)) throw new Error('Propstack listing format changed');
    for (const unit of response.data) {
      if (seen.has(String(unit.id))) throw new Error('Propstack pagination repeated a property');
      seen.add(String(unit.id));
      units.push(unit);
    }
    const total = Number(response.meta?.total_count);
    if (Number.isFinite(total) && total >= 0 && units.length >= total) return units;
    if (response.data.length === 0) {
      if (Number.isFinite(total) && units.length < total) throw new Error('Incomplete Propstack results');
      return units;
    }
    // Without reliable total_count, keep reading until Propstack returns the final page.
    if (!Number.isFinite(total) && response.data.length < PAGE_SIZE) return units;
  }
  throw new Error('Too many Propstack result pages for a complete selection');
}

// Home and city cards use this strict, public-only projection. They do not need CRM roles.
const cardCatalog=cachedCatalog(async(key,status)=>{
  const ids=new Set(status.split(','));
  return (await soldListings(key,ids)).map(unit=>publicReference(unit,ids)).filter(Boolean)
    .map(({id,title,city,zip,image})=>({id,title,city,zip,image}));
});
const roleCooldown=new Map();
const COOLDOWN_MS=30000;

// The gallery reads only the requested slice; other consumers keep the complete feed.
const GALLERY_SIZE = 12;
const GALLERY_MAX_PAGE = Math.ceil(PAGE_SIZE * MAX_PAGES / GALLERY_SIZE);
const displayCatalog=cachedCatalog(async(key,status)=>{
  const ids=new Set(status.split(','));
  return (await soldListings(key,ids,true)).map(unit=>{
    const item=publicReference(unit,ids);
    return item?referenceDisplayItem(unit,item):null;
  }).filter(Boolean);
});
async function galleryPage(key, statusIds, cursor) {
  let [page, offset] = cursor.split(':').map(Number);
  const references = [], seen = new Set();
  // Bound sparse/invalid results without skipping them: return a continuation cursor.
  for (let scanned = 0; scanned < 8 && page <= GALLERY_MAX_PAGE; scanned++) {
    const query = new URLSearchParams({with_meta:'1', status:[...statusIds].join(','),
      marketing_type:'BUY', archived:'-1', per:String(GALLERY_SIZE), page:String(page),
      sort_by:'unit_id.raw', order:'asc'});
    const result = await propstack(`units?${query}`, key);
    if (!Array.isArray(result.data) || result.data.length > GALLERY_SIZE) throw new Error('Propstack gallery format changed');
    const rows = result.data;
    const total = result.meta?.total_count == null ? NaN : Number(result.meta.total_count);
    const lastPage = Number.isFinite(total) && total >= 0
      ? (page - 1) * GALLERY_SIZE + rows.length >= total : rows.length < GALLERY_SIZE;
    for (let index = offset; index < rows.length; index++) {
      const unit = rows[index];
      if (seen.has(String(unit.id))) throw new Error('Propstack pagination repeated a property');
      seen.add(String(unit.id));
      const reference = publicReference(unit, statusIds);
      if (reference) references.push(reference);
      if (references.length === GALLERY_SIZE) {
        const nextCursor = index + 1 < rows.length ? `${page}:${index + 1}`
          : lastPage ? null : `${page + 1}:0`;
        return {references, nextCursor};
      }
    }
    if (lastPage || rows.length === 0) return {references, nextCursor:null};
    page++; offset = 0;
  }
  if (page > GALLERY_MAX_PAGE) throw new Error('Too many Propstack gallery pages');
  return {references, nextCursor:`${page}:0`};
}

export default function handler(req,res){return withPublicReadBudget(()=>handle(req,res));}
async function handle(req, res) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Methode nicht erlaubt' });
  }
  const gallery = req.query?.gallery;
  const cursor = req.query?.cursor ?? '1:0';
  const requestedPage = req.query?.page;
  if (requestedPage !== undefined && (gallery !== '1' || typeof requestedPage !== 'string' ||
      !/^[1-9]\d{0,3}$/.test(requestedPage) || Number(requestedPage) > GALLERY_MAX_PAGE || req.query?.cursor !== undefined)) {
    res.setHeader('Cache-Control','no-store');
    return res.status(400).json({error:'Ungültige Referenzseite'});
  }
  if (gallery !== undefined && (gallery !== '1' || typeof cursor !== 'string' ||
      !/^[1-9]\d{0,3}:(?:[0-9]|1[01])$/.test(cursor) || Number(cursor.split(':')[0]) > GALLERY_MAX_PAGE)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({error:'Ungültige Referenzseite'});
  }
  const key = process.env.PROPSTACK_PUBLIC_API_KEY || process.env.PROPSTACK_API_KEY;
  if (!key) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Referenzen noch nicht verbunden' });
  }

  try {
    const result = await propstack('property_statuses', key);
    const statuses = Array.isArray(result.data) ? result.data : Array.isArray(result) ? result : [];
    const soldStatusIds = new Set(statuses.filter(status =>
      SOLD_NAMES.has(String(status.name || '').trim().toLocaleLowerCase('de-DE')))
      .map(status => String(status.id)));
    if (!soldStatusIds.size) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({ error: 'Verkaufsstatus in Propstack nicht gefunden' });
    }

    if(req.query?.cards==='1' && gallery===undefined && req.query?.display===undefined){
      const references=await cardCatalog(key,[...soldStatusIds].sort().join(','));
      res.setHeader('Cache-Control','public, s-maxage=900, stale-while-revalidate=1800');
      return res.status(200).json({references});
    }

    if(req.query?.display==='1'){
      const items=await displayCatalog(key,[...soldStatusIds].sort().join(','));
      res.setHeader('Cache-Control','public, s-maxage=60');
      return res.status(200).json({items,total:items.length});
    }

    if (gallery === '1' && requestedPage !== undefined) {
      // Count only references that can actually be shown, not every sold CRM unit.
      const listings = await soldListings(key, soldStatusIds, true);
      const references = listings.map(unit => publicReference(unit, soldStatusIds)).filter(Boolean);
      const totalPages = Math.ceil(references.length / GALLERY_SIZE);
      const page = Math.min(Number(requestedPage), totalPages || 1);
      res.setHeader('Cache-Control','public, s-maxage=900, stale-while-revalidate=1800');
      return res.status(200).json({references:references.slice((page-1)*GALLERY_SIZE,page*GALLERY_SIZE), page, totalPages});
    }

    if (gallery === '1') {
      const result = await galleryPage(key, soldStatusIds, cursor);
      res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=1800');
      return res.status(200).json(result);
    }

    // Keep the original public-list projection authoritative for status,
    // images and all card fields. Expanded rows can omit those fields.
    const listings = await soldListings(key, soldStatusIds);
    const enrichmentStarted = Date.now();
    const enrichmentDeadline = enrichmentStarted + 12000;
    const scope = referenceCacheScope(key);
    const metrics = {directoryCacheHit:0,expandedReads:0,expandedRoleHits:0,detailCacheHits:0,detailReads:0,detailFailures:0,transientFailures:0,budgetFailures:0,detailSkipped:0};
    const identityFor=unit=>JSON.stringify(['unit',String(unit.id),String(unit.status.id),String(unit.updated_at||'')]);
    const needsRole=unit=>!hasReferenceRoles(unit)||(!unit.broker_id&&!unit.broker?.id&&!unit.broker?.name);
    const knownReference=unit=>Boolean(publicReference(unit,soldStatusIds));
    const mergeRole=(unit,projection)=>({...unit,...projection,broker_id:projection.broker_id||unit.broker_id,
      broker:projection.broker||unit.broker,custom_fields:{...unit.custom_fields,...projection.custom_fields}});
    const cacheComplete=projection=>hasReferenceRoles(projection)&&(projection.broker_id||projection.broker?.id||projection.broker?.name);
    const expandedById=new Map();
    let expandedFailed=false;
    // The expanded GET is documented to include custom fields. Only load it
    // when some confirmed public rows actually need enrichment and lack cache.
    const missing=listings.filter(unit=>knownReference(unit)&&needsRole(unit)&&!referenceCacheGet(scope,identityFor(unit)));
    if(missing.length&&(roleCooldown.get(scope)||0)<=Date.now()){
      try{
        const originals=new Map(missing.map(unit=>[String(unit.id),unit]));
        for(let i=0;i<missing.length&&enrichmentDeadline-Date.now()>=500;i+=100){
          metrics.expandedReads++;
          const expanded=await soldListings(key,soldStatusIds,false,true,enrichmentDeadline,missing.slice(i,i+100).map(unit=>String(unit.id)));
          for(const row of expanded){
          const original=originals.get(String(row?.id));
          if(!original||(row.status?.id!=null&&String(row.status.id)!==String(original.status.id))||
            (row.marketing_type&&row.marketing_type!=='BUY'))continue;
          const projection=referenceRoleProjection(row);
          if(!projection)continue;
          expandedById.set(String(row.id),projection);
          if(cacheComplete(projection))referenceCacheSet(scope,identityFor(original),projection);
          }
        }
      }catch(error){expandedFailed=true;logOperationalFailure('reference_expanded_list_failed',error,'warn');}
    }
    let brokersById = new Map(), directoryFailed=false, firstDetailError=null;
    try {
      let brokers=referenceCacheGet(scope,'directory');
      if(brokers)metrics.directoryCacheHit++;
      else{
        brokers=brokerDirectory(await propstack('brokers',key,{timeoutMs:3000,deadline:enrichmentDeadline,retryTimeout:false}));
        referenceCacheSet(scope,'directory',brokers);
      }
      brokersById=new Map(brokers.map(b=>[String(b.id),b]));
    } catch (error) {
      directoryFailed=true;
      logOperationalFailure('reference_broker_list_failed',error,'warn');
    }

    const publicListings = [];
    let stopDetails=(roleCooldown.get(scope)||0)>Date.now();
    if(!stopDetails)roleCooldown.delete(scope);
    for (let i = 0; i < listings.length; i += 4) {
      const failuresBefore=metrics.transientFailures, readsBefore=metrics.detailReads;
      const batch = await Promise.all(listings.slice(i, i + 4).map(async unit => {
        const ref=publicReference(unit,soldStatusIds);
        if (!ref) return null;
        let source = unit;
        if (needsRole(unit)) {
          const identity=identityFor(unit);
          const expanded=expandedById.get(String(unit.id));
          const cached=expanded?null:referenceCacheGet(scope,identity);
          if(expanded){metrics.expandedRoleHits++;source=mergeRole(unit,expanded);}
          if(cached){
            metrics.detailCacheHits++;
            source=mergeRole(unit,cached);
          } else if(!needsRole(source)){
            // All requested fields are already confirmed by the expanded/list projection.
          } else if(!stopDetails && enrichmentDeadline-Date.now()>=500){
            metrics.detailReads++;
            try {
              const detail = await propstack('units/' + encodeURIComponent(unit.id) + '?new=1', key, {timeoutMs:3000,deadline:enrichmentDeadline,retryTimeout:false});
              if(String(detail?.id)!==String(unit.id)|| (detail.status?.id!=null&&String(detail.status.id)!==String(unit.status.id)))throw new Error('Invalid reference detail');
              const projection=referenceRoleProjection(detail);
              if(projection){
                source=mergeRole(source,projection);
                // Only complete role information can be reused for an hour.
                if(cacheComplete(projection))referenceCacheSet(scope,identity,projection);
                else {metrics.detailFailures++;firstDetailError ||= new Error('Incomplete reference role data');}
              } else {
                // Incomplete enrichment is not negative-cached; preserve any known listing roles.
                metrics.detailFailures++;
                firstDetailError ||= new Error('Incomplete reference role data');
              }
            } catch (error) {
              metrics.detailFailures++;
              if(['TimeoutError','AbortError'].includes(error?.name)&&Date.now()>=enrichmentDeadline-10){
                metrics.budgetFailures++;
              }else{
                if(['TimeoutError','AbortError','TypeError'].includes(error?.name)||/^Propstack HTTP (429|5\d\d)$/.test(error?.message||''))metrics.transientFailures++;
                firstDetailError ||= error;
              }
            }
          } else metrics.detailSkipped++;
        }
        const brokerId = String(source.broker_id || source.broker?.id || ref.brokerId || '');
        const directoryBroker=brokersById.get(brokerId);
        const brokerName=String(source.broker?.name || directoryBroker?.name || ref.brokerName || '').trim().slice(0,100);
        ref.brokerId=brokerId||null;
        ref.brokerName=brokerName||null;
        ref.participants = referenceParticipants(source, brokersById, undefined, {allowUnknownPrimary: false});
        return ref;
      }));
      publicListings.push(...batch.filter(Boolean));
      // If every actual lookup in a batch failed, stop optional requests for this
      // response. Keep all valid cards and any verified warm-cache assignments.
      const reads=metrics.detailReads-readsBefore;
      if(reads>0&&metrics.transientFailures-failuresBefore===reads){
        stopDetails=true;
        if(roleCooldown.size>=64)roleCooldown.delete(roleCooldown.keys().next().value);
        roleCooldown.set(scope,Date.now()+COOLDOWN_MS);
      }
    }
    if(firstDetailError)logOperationalFailure('reference_broker_details_failed',firstDetailError,'warn');
    console.info(JSON.stringify({event:'reference_broker_enrichment',...metrics,directoryFailed,expandedFailed,durationMs:Math.max(0,Date.now()-enrichmentStarted)}));
    const references = publicListings;
    // Do not retain a degraded response at the CDN for 15 minutes.
    res.setHeader('Cache-Control',directoryFailed||metrics.detailFailures||metrics.detailSkipped?'no-store':'public, s-maxage=900, stale-while-revalidate=1800');
    return res.status(200).json({ references, enrichmentComplete:!directoryFailed&&!metrics.detailFailures&&!metrics.detailSkipped });
  } catch (error) {
    logOperationalFailure('sold_references_failed',error);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Referenzen vorübergehend nicht verfügbar' });
  }
}

// Reuse only the already public gallery projection. No CRM descriptions, prices or contact data.
const getReferenceCatalog=cachedCatalog(async(key,mode)=>{
  let shared=null;
  try { shared=await readSharedReferences(key); }
  catch(error) { logOperationalFailure('reference_shared_cache_read_failed',error,'warn'); }
  if(shared?.fresh)return shared.items;
  try {
    const result=await propstack('property_statuses',key);
    const statuses=Array.isArray(result.data)?result.data:Array.isArray(result)?result:[];
    const ids=new Set(statuses.filter(s=>SOLD_NAMES.has(String(s.name||'').trim().toLocaleLowerCase('de-DE'))).map(s=>String(s.id)));
    if(!ids.size)throw new Error('No sold status');
    const items=(await soldListings(key,ids,true)).map(unit=>publicReference(unit,ids)).filter(Boolean)
      .map(({id,title,city,zip,image})=>({id,title,city,zip,image}));
    // Do not persist empty or incomplete snapshots.
    if(items.length && mode!=='regional-read') {
      try { await writeSharedReferences(key,items); }
      catch(error) { logOperationalFailure('reference_shared_cache_write_failed',error,'warn'); }
    }
    return items;
  } catch(error) {
    if(shared) {
      logOperationalFailure('reference_shared_cache_stale_served',error,'warn');
      return shared.items;
    }
    throw error;
  }
},15*60*1000,{staleOnError:true});
export function publicReferenceCatalogResult(){return withPublicReadBudget(referenceCatalogWithinBudget);}
async function referenceCatalogWithinBudget(){
  const key=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
  if(!key)return {status:503,items:[]};
  try{return {status:200,items:await getReferenceCatalog(key,'sold')}}
  catch(error){logOperationalFailure('reference_catalog_failed',error);return {status:503,items:[]}}
}

// Regional pages only consume the public gallery. Do not populate the shared store.
export function regionalSales(){
  return withPublicReadBudget(async()=>{
    const key=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
    if(!key)return [];
    return getReferenceCatalog(key,'regional-read');
  },6500);
}
