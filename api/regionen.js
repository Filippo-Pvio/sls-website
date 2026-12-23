import {pilotEnabled} from '../lib/region-release.mjs'
import {searches,searchLinks,answer} from '../lib/region-search.mjs'
import {pilotSlug,averageLine,localGuide,salesSection} from '../lib/region-pilot.mjs'
import {regionalSales} from './propstack-sold-references.js'
import {categories,labels,district,localPrices} from '../lib/region-market.mjs';
const initialCities=["Mönchengladbach","Dortmund","Gladbeck","Solingen","Recklinghausen","Grevenbroich","Neuss","Bochum","Oberhausen","Marl","Essen","Warendorf","Kaarst","Mülheim an der Ruhr","Witten","Reken","Dorsten","Kamen","Meerbusch","Werne","Wuppertal","Brüggen","Düsseldorf","Bottrop","Fröndenberg/Ruhr","Herne","Raesfeld","Datteln","Senden","Haan","Velbert","Hagen","Bönen","Arnsberg","Krefeld","Wülfrath","Rösrath","Werdohl","Moers","Ennepetal","Herten","Niederkrüchten","Münster","Ascheberg","Gelsenkirchen","Schermbeck","Heiligenhaus","Unna","Brüggen-Bracht","Nettetal-Hinsbeck","Kierspe","Bergkamen","Kempen"]
const known=new Set(initialCities)
const saved=new Set(initialCities.filter(city=>!['Dorsten','Marl'].includes(city)))
const writes=new Map()
let registryTask, refreshAfter=0
function access(){
 const token=process.env.VERCEL_ENV==='preview'&&process.env.VERCEL_GIT_COMMIT_REF==='preview/sls-regionen-rc21-261223'
  ?process.env.SLS_REGIONS_PREVIEW_BLOB_TOKEN:undefined
 return token?{token}:{}
}
const prefix='sls-cities-v1/'
async function readRegistry(){
 if(process.env.VERCEL_ENV==='preview' && !access().token)return 'memory-only'
 if(Date.now()<refreshAfter)return 'warm'
 if(!registryTask)registryTask=(async()=>{
  try{
   const {list}=await import('@vercel/blob')
   let cursor
   do{
    const page=await list({...access(),prefix,cursor,limit:1000,abortSignal:AbortSignal.timeout(3000)})
    for(const {pathname} of page.blobs){
     const key=pathname.slice(prefix.length)
     if(!/^[a-f0-9]+$/.test(key))continue
     const city=Buffer.from(key,'hex').toString('utf8')
     saved.add(city);known.add(city)
    }
    cursor=page.hasMore?page.cursor:undefined
   }while(cursor)
   refreshAfter=Date.now()+60000
   return 'read'
  }catch{return 'degraded'}
 })().finally(()=>{registryTask=null})
 return registryTask
}
async function remember(items,ready){
 const active=[...new Set(items.map(p=>p.city))]
 active.forEach(c=>known.add(c))
 let registry=await ready
 if(registry!=='degraded' && registry!=='memory-only'){
  try{
   for(const city of active){
    if(saved.has(city))continue
    if(!writes.has(city))writes.set(city,(async()=>{
     const {put}=await import('@vercel/blob')
     await put(prefix+Buffer.from(city).toString('hex'),city,{...access(),access:'private',addRandomSuffix:false,allowOverwrite:true,abortSignal:AbortSignal.timeout(3000)})
     saved.add(city)
    })().finally(()=>writes.delete(city)))
    await writes.get(city)
    registry='written'
   }
  }catch{registry='degraded'}
 }
 return {registry,knownCities:[...known]}
}
import {regionalCatalogResult as publicCatalogResult} from './propstack-properties.js';
import {prepareConsentHtml} from '../lib/consent-html.mjs';
import {regionSlug as slug,regionPath} from '../lib/region-links.mjs';
import {breadcrumb,organizationId,websiteId} from '../lib/seo.mjs';
import {objectPath,buildPropertySeo} from '../assets/property-seo.mjs';
import {propertyCardHtml} from '../assets/property-card.mjs';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const format=n=>n==null?'Preis auf Anfrage':new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR',maximumFractionDigits:0}).format(n);
function region(data,u,indexPaths){
const all=data.items.filter(p=>p.city&&p.id&&p.reference&&(!p.status||p.status==='Vermarktung'))
const cities=[...new Set([...all.map(p=>p.city),...(data.knownCities||[])])].sort((a,b)=>a.localeCompare(b,'de'))
const root='/regionen',link=c=>root+(c?'/'+slug(c):''),parts=u.pathname.replace(/\/$/,'').split('/'),city=cities.find(c=>slug(c)===parts[2]),q=u.searchParams
const cats=categories,types=[...new Set([...Object.values(cats).slice(0,3),...all.map(p=>p.type)])]
const pilotCity=data.pilotEnabled&&city&&pilotSlug(link(city))
const targeted=pilotCity?searches(all.filter(p=>p.city===city)):[]
const selected=targeted.find(g=>g.key===parts[3])
if(parts.length>4||parts[2]&&!city||parts[3]&&!selected&&!Object.hasOwn(cats,parts[3]))return null
const pool=all.filter(p=>!city||p.city===city),type=selected?.type||(q.get('art')??(cats[parts[3]]||'')),price=q.get('preis')||'',rooms=q.get('zimmer')||'',size=q.get('flaeche')||'',page=+(q.get('seite')||1)
if(type&&!types.includes(type)||[price,rooms,size].some(x=>x&&!/^\d{1,9}(\.\d{1,2})?$/.test(x))||!Number.isSafeInteger(page)||page<1)return null
const match=p=>(!selected||selected.test(p))&&(!type||type===p.type)&&(!price||p.price>0&&p.price<=+price)&&(!rooms||p.rooms>=+rooms)&&(!size||p.area>=+size),a=pool.filter(match),pages=Math.ceil(a.length/9)||1
if(page>pages)return null
const groups=['Köln|Frechen|Hürth|Leverkusen|Bergisch Gladbach|Pulheim|Dormagen','Bonn|Bornheim|Alfter|Sankt Augustin|Königswinter','Dorsten|Marl|Schermbeck|Raesfeld|Reken','Dorsten|Gladbeck|Bottrop|Gelsenkirchen','Recklinghausen|Marl|Herten|Datteln|Herne','Bochum|Herne|Witten|Dortmund','Essen|Bochum|Gelsenkirchen|Bottrop','Essen|Mülheim an der Ruhr|Oberhausen|Velbert','Dortmund|Kamen|Unna|Bergkamen','Bönen|Kamen|Bergkamen|Unna|Werne','Werne|Ascheberg|Bergkamen','Unna|Fröndenberg/Ruhr|Arnsberg','Witten|Hagen|Ennepetal','Hagen|Werdohl|Kierspe','Münster|Senden|Warendorf|Ascheberg','Wuppertal|Ennepetal|Solingen|Haan|Wülfrath','Velbert|Heiligenhaus|Wülfrath|Wuppertal','Düsseldorf|Meerbusch|Neuss|Kaarst|Haan','Neuss|Grevenbroich|Mönchengladbach|Kaarst','Moers|Krefeld|Kempen|Meerbusch','Brüggen|Brüggen-Bracht|Niederkrüchten|Nettetal-Hinsbeck','Nettetal-Hinsbeck|Kempen|Krefeld','Mönchengladbach|Niederkrüchten|Brüggen','Rösrath|Solingen'].map(g=>g.split('|'))
const other=[...new Set(groups.filter(g=>g.includes(city)).flat())].filter(c=>c!==city&&all.some(p=>p.city===c))
const matches=c=>all.some(p=>p.city===c&&match(p))
other.sort((x,y)=>Number(matches(y))-Number(matches(x)))
const options=new URLSearchParams;for(let [k,v] of Object.entries({art:type,preis:price,zimmer:rooms,flaeche:size}))if(v)options.set(k,v)
const url=(c,i=1)=>{let o=new URLSearchParams(options);if(i>1)o.set('seite',i);return link(c)+(selected&&c===city?'/'+selected.key:'')+(o.size?'?'+esc(o.toString()):'')}
// Use a clean category URL only when it represents exactly the same selection.
const nearby=c=>{
 if(selected)return link(c)
 const key=Object.keys(cats).find(k=>cats[k]===type)
 const candidate=key?link(c)+'/'+key:''
 return candidate && options.size===1 && indexPaths.has(candidate) ? candidate : url(c)
}
const alt=city&&!a.length?other.flatMap(c=>all.filter(p=>p.city===c&&match(p))).slice(0,3):[]
const cards=a.length?a.slice(9*(page-1),9*page):alt,title=selected?selected.label+' in '+city:(type?(labels[type]||type):'Immobilien')+(city?' kaufen in '+city:' nach Ort')
const med=v=>{v.sort((a,b)=>a-b);return Math.round((v[Math.floor(v.length/2)]+v[Math.floor((v.length-1)/2)])/2)}
const stats=types.map(t=>{let b=pool.filter(p=>p.type===t&&p.price>0),v=b.map(p=>p.price),z=b.filter(p=>p.area>0).map(p=>p.price/p.area);return !v.length?'':`<div><strong>${esc(t)} · ${v.length}</strong><br>${format(Math.min(...v))}${v.length>1?' – '+format(Math.max(...v)):''}${v.length>=3?'<br>Median '+format(med(v)):''}${z.length>=3&&['Wohnung','Haus'].includes(t)?'<br>Median pro m² '+format(med(z))+' ('+z.length+')'+(data.pilot?averageLine(t,z):''):''}</div>`}).join('')
const priced=a.filter(p=>p.price>0).sort((x,y)=>x.price-y.price)
const areas=a.filter(p=>district(p)).map(p=>`<a href="${esc(objectPath(p))}">${esc(district(p))} · ${esc(p.reference)}</a>`)
const areaLinks=areas.length?`<p>Exposés mit Stadtteilangabe im Titel: ${areas.join(' · ')}</p>`:''
const neighbours=other.slice(0,5).map(c=>`<a href="${nearby(c)}">${esc(c)}</a>`).join('')
const crumbs=[['Startseite','/'],['Immobilien nach Ort','/regionen/']]
if(city)crumbs.push([city,regionPath(city)])
if(parts[3])crumbs.push([title,regionPath(city)+parts[3]+'/'])
const info=pilotCity&&a.length&&page===1&&!price&&!rooms&&!size&&!q.has('art')&&(selected||data.pilot)?answer(city,selected,a):null
const ld={
 ...(info?{hasPart:[info.data,...(data.pilot?targeted.map(g=>({'@type':'CollectionPage',name:g.label+' in '+city,url:'https://sls.de'+regionPath(city)+g.key+'/'})):[])],description:info.data.acceptedAnswer.text}:{}),
 '@context':'https://schema.org','@type':'CollectionPage',name:title,inLanguage:'de-DE',
 publisher:{'@id':organizationId},isPartOf:{'@id':websiteId},breadcrumb:breadcrumb(crumbs),
 ...(city?{about:{'@type':'City',name:city}}:{}),
 mainEntity:{'@type':'ItemList',numberOfItems:a.length,itemListElement:(a.length?cards:[]).map((p,i)=>{
   const listing=buildPropertySeo(p).data
   if(pilotCity&&p.featuresPublic?.length)listing.mainEntity.amenityFeature=p.featuresPublic.map(name=>({'@type':'LocationFeatureSpecification',name,value:true}))
   const item={'@type':listing['@type'],'@id':listing['@id'],name:listing.name,url:listing.url,
     identifier:p.reference,mainEntity:listing.mainEntity,image:listing.image?.[0],offers:listing.offers}
   return {'@type':'ListItem',position:9*(page-1)+i+1,item}
 })}
}
const sold=data.pilot?salesSection(data.pilot,data.sales||[],all):''
return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="${esc(title)} – ${a.length} Kaufangebote bei SLS Immobilienpartner. Preise und Eckdaten vergleichen und Exposés ansehen."><title>${esc(title)} | SLS Immobilienpartner</title><link rel="stylesheet" href="/assets/styles.css"><link rel="stylesheet" href="/assets/propstack-preview.css">${sold?'<link rel="stylesheet" href="/assets/references-page.css"><style>#vermittelt h3{font:500 25px/1.22 "Playfair Display",Georgia,serif;color:#345b6e;margin:0 0 12px;overflow-wrap:anywhere}</style>':""}<script type="application/ld+json">${JSON.stringify(ld).replaceAll('<','\\u003c')}</script></head><body class="property-preview pp-is-browse"><header class="site-header" data-site-header></header><main id="main" class="pp-wrap reg"><div class="pp-heading"><h1>${esc(title)}</h1></div><nav><a href="/regionen">Alle Orte</a>${['Dorsten','Recklinghausen','Essen','Dortmund','Düsseldorf'].filter(c=>cities.includes(c)).map(c=>`<a href="${link(c)}">${c}</a>`).join('')}</nav><details><summary>Ortsverzeichnis (${cities.length})</summary><div class="towns">${cities.map(c=>`<a href="${link(c)}">${esc(c)} (${all.filter(p=>p.city===c).length})</a>`).join('')}</div></details>
${city?`<nav>${Object.entries(cats).filter(([,t],i)=>i<3||pool.some(p=>p.type===t)).map(([k,t])=>`<a href="${link(city)}/${k}">${esc(labels[t]||t)} · ${pool.filter(p=>p.type===t).length}</a>`).join('')}</nav>`:''}
${data.pilot&&!options.size&&page===1?searchLinks(city,targeted):''}<form class="pp-search" id="regional" action="${link(city)}${selected?'/'+selected.key:''}"><label>Immobilienart<select name="art"${selected?.type?' disabled':''}><option value="">Alle Arten</option>${types.map(t=>`<option ${type===t?'selected':''}>${esc(t)}</option>`).join('')}</select></label>${[['preis','Preis bis (€)',price],['zimmer','Zimmer ab',rooms],['flaeche','Fläche ab (m²)',size]].map(([k,t,v])=>`<label>${t}<input name="${k}" type="number" step="0.01" min="0" value="${v}"></label>`).join('')}<button class="pp-button">Suchen</button><a href="${link(city)}">Zurücksetzen</a></form>
<nav><strong>${a.length} Angebot${a.length===1?'':'e'}</strong>${city&&pool.length?'<a href="#preise">Preise im Ort ↓</a><a href="#fragen">Käuferfragen ↓</a>':''}${sold?'<a href="#vermittelt">Verkaufsreferenzen ↓</a>':''}</nav>${city&&!a.length?`<section class="empty"><h2>${!pool.length?'Derzeit keine Kaufangebote in '+esc(city):'Keine passenden Angebote für Ihre Auswahl in '+esc(city)}</h2><p>Sie möchten in ${esc(city)} kaufen? Hinterlegen Sie Ihren Wunschort und Ihre Suchkriterien, damit wir Sie über passende Angebote informieren können.</p><a class="pp-button" href="/suchprofil/">Suchprofil anlegen</a>${!pool.length&&neighbours?`<nav>${neighbours}</nav>`:""}</section>`:''}${alt.length?'<h2>Passende Angebote im Umkreis</h2><p>Ihre übrigen Filter bleiben erhalten.</p>':!a.length&&!city?'<p>Bitte erweitern Sie Ihre Auswahl.</p>':''}<div class="pp-grid">${cards.map((p,i)=>propertyCardHtml(p,{priority:i<2})).join('')}</div>
${pages>1?`<nav>${page>1?`<a href="${url(city,page-1)}">← Zurück</a>`:''} Seite ${page} von ${pages} ${page<pages?`<a href="${url(city,page+1)}">Weiter →</a>`:''}</nav>`:''}
${city&&pool.length?`<section id="preise"><h2>Angebotspreise in ${esc(city)}</h2><p>${type?localPrices(a):""}Die Übersicht zeigt aktuelle SLS-Angebote im Ort vor Filterung, keinen stadtweiten Marktwert. ${data.pilot?'Median ab drei Preisen je Art. Für Häuser und Wohnungen zeigen wir ab drei Angeboten mit Preis und Fläche je Art auch den Median und den Durchschnitt der einzelnen Quadratmeterpreise.':'Median ab drei Angeboten je Art, Quadratmeterpreise nur mit Flächenangabe.'} Keine Verkaufspreise.</p><div class="towns">${stats}</div></section><section id="fragen"><h2>Fragen zum Kauf in ${esc(city)}</h2>${info?.html||""}${data.pilot?localGuide(data.pilot,pool):""}${priced.length?`<details><summary>Welches Angebot in ${esc(city)} hat den niedrigsten Kaufpreis?</summary><p>In Ihrer aktuellen Auswahl liegt der niedrigste angegebene Kaufpreis bei ${format(priced[0].price)}. <a href="${esc(objectPath(priced[0]))}">Zum Exposé von ${esc(priced[0].title)}</a></p></details>`:''}
<details><summary>Wie vereinbare ich eine Besichtigung in ${esc(city)}?</summary><p>Öffnen Sie das Exposé Ihrer Wunschimmobilie und wählen Sie „Immobilie anfragen“. Über das Formular erreichen Sie das zuständige Team, mit dem Sie einen passenden Termin abstimmen können.</p></details>
<details><summary>Welche Unterlagen kann ich vor der Besichtigung anfragen?</summary><p>${type==='Wohnung'?'Fragen Sie nach dem Grundriss, der Höhe des Hausgelds und den letzten Protokollen der Eigentümerversammlungen.':type==='Grundstück'?'Fragen Sie nach dem Lageplan, dem Stand der Erschließung und vorhandenen Informationen zur Bebaubarkeit.':type==='Haus'?'Fragen Sie nach Grundrissen, dem Energieausweis und einer Übersicht der bisherigen Modernisierungen.':'Bei Häusern und Wohnungen helfen Grundrisse und Angaben zum Energieverbrauch. Bei Grundstücken sind Lageplan und Informationen zur Bebaubarkeit besonders hilfreich.'} Unser Team klärt für Sie, welche Unterlagen vorliegen.</p></details>
<details><summary>Wie finde ich weitere passende Immobilien in ${esc(city)}?</summary><p>Mit einem <a href="/suchprofil/">Suchprofil</a> können Sie Ihren Wunschort, Ihr Budget und die gewünschte Größe angeben.</p>${areaLinks}</details><h2>${selected?'Weitere Orte ohne Suchfilter':'Weitere Orte'}</h2><nav>${neighbours}</nav></section>`:''}${sold}</main><footer class="site-footer" data-site-footer></footer><script src="/assets/site.js" defer></script></body></html>`
}
let inflight, local
const lifetime=45000
function valid(d){
 if(d.status!==200||!Array.isArray(d.items)||d.items.some(p=>!p.city||!p.title||!p.id||!p.reference||(p.status&&p.status!=='Vermarktung'))||new Set(d.items.map(p=>String(p.id))).size!==d.items.length)return false
 return true
}
async function loadRegionCatalog(){
 const shared=process.env.VERCEL==='1'
 const key='sls-region-v2-'+(process.env.VERCEL_DEPLOYMENT_ID||process.env.VERCEL_URL)
 const fresh=x=>x&&x.until>Date.now()&&valid(x.data)
 if(shared&&fresh(local))return {data:local.data,source:'memory'}
 let cache
 if(shared)try{
  const {getCache}=await import('@vercel/functions')
  cache=getCache()
  const hit=await cache.get(key)
  if(fresh(hit)){local=hit;return {data:hit.data,source:'shared'}}
 }catch{console.warn('regional_cache_read_failed')}
 const data=await publicCatalogResult()
 if(!valid(data))throw Error()
 if(shared&&data.items.length){
  local={until:Date.now()+lifetime,data}
  if(cache)try{await cache.set(key,local,{ttl:lifetime/1000})}catch{console.warn('regional_cache_write_failed')}
 }
 return {data,source:'origin'}
}
export default async function handler(req,res){
 const u=new URL(req.url,'https://sls.de');
 const get=k=>u.searchParams.get(k)||req.query?.[k];
 const route=get('slsRoute'),town=get('slsCity'),kind=get('slsKind');
 for(const k of ['slsRoute','slsCity','slsKind'])u.searchParams.delete(k);
 if(/^\/api\/regionen\/?$/.test(u.pathname)&&route){
 const valid=x=>typeof x==='string'&&/^[a-z0-9-]+$/.test(x);
 if(route==='map')u.pathname='/sitemap-regionen.xml';
 else if(route==='overview')u.pathname='/regionen/';
 else if(route==='city'&&valid(town))u.pathname='/regionen/'+town+'/';
 else if(route==='category'&&valid(town)&&valid(kind))u.pathname='/regionen/'+town+'/'+kind+'/';
 }
 const path=u.pathname.replace(/\/$/,'')||'/';
 const enabled=process.env.SLS_REGIONS_RELEASE==='1'&&process.env.VERCEL_ENV==='production'&&req.headers.host==='sls.de';
 const origin='https://sls.de';
 res.setHeader('Cache-Control','no-store');
 res.setHeader('X-Robots-Tag','noindex, follow');
 const send=(s,ct='text/html; charset=utf-8',status=200)=>{res.setHeader('Content-Type',ct);return res.status(status).end(req.method==='HEAD'?'':s)};
 if(!['GET','HEAD'].includes(req.method))return res.status(405).end();
 if(!/^\/regionen(?:\/[a-z0-9-]+){0,2}$/.test(path)&&path!=='/sitemap-regionen.xml')return res.status(404).end();
 try{
 const rollout=pilotEnabled()&&(process.env.VERCEL_ENV==='preview'||enabled)
 const pilot=rollout?pilotSlug(path):null
 const sales=pilot&&req.method==='GET'?regionalSales().catch(()=>[]):null
 const start=Date.now(),ready=readRegistry(),joined=!!inflight
 if(!inflight)inflight=loadRegionCatalog().finally(()=>{inflight=null})
 const {data,source}=await inflight
 const catalogMs=Date.now()-start
 const d={...data,...await remember(data.items,ready),pilot,pilotEnabled:rollout}
 if(sales)d.sales=await sales
 res.setHeader('Server-Timing','catalog;dur='+catalogMs+', registryWait;dur='+(Date.now()-start-catalogMs))
 if(process.env.VERCEL_ENV==='preview'){
  res.setHeader('X-SLS-Catalog',joined?'joined':source)
  res.setHeader('X-SLS-Registry',d.registry)
 }
 if(d.registry==='degraded')console.warn('regional_city_registry_unavailable')
 const links=['/regionen']
 for(const c of new Set(d.items.map(p=>p.city))){
  const l=d.items.filter(p=>p.city===c)
  if(l.length<3)continue
  const a='/regionen/'+slug(c)
  links.push(a)
  for(const [s,v] of Object.entries(categories)){
   const n=l.filter(p=>p.type===v).length
   if(n>=3&&n<l.length)links.push(a+'/'+s)
  }
  if(rollout&&pilotSlug(a))for(const group of searches(l))links.push(a+'/'+group.key)
 }


 if(path==='/sitemap-regionen.xml'){
 if(enabled)res.setHeader('X-Robots-Tag','index, follow');
 return send('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+links.map(x=>'<url><loc>'+origin+x+'/</loc></url>').join('')+'</urlset>','application/xml');
 }
 let h=region(d,u,new Set(links));if(h){h=h.replace(/(href|action)="(\/regionen[^"?]*?)(\?[^"]*)?"/g,(_,attr,p,q)=>attr+'="'+p.replace(/\/$/,'')+'/'+(q||'')+'"')
if(!u.search&&links.includes(path)){const canonical=origin+path+'/';h=h.replace('</head>','<link rel="canonical" href="'+canonical+'"></head>').replace('"@type":"CollectionPage"','"@type":"CollectionPage","url":"'+canonical+'"')}}

 if(!h)return res.status(404).end();
 const eligible=enabled&&!u.search&&links.includes(path)&&u.pathname.endsWith('/');
 const robots=eligible?'index, follow, max-image-preview:large':'noindex, follow';
 res.setHeader('X-Robots-Tag',robots);
 return send(prepareConsentHtml(h.replace('</head>','<meta name="robots" content="'+robots+'"><style>'+"\n.reg nav{display:flex;flex-wrap:wrap;gap:12px 20px;margin:20px 0;align-items:center}\n.reg nav a,.reg details a,.reg form a{color:#345b6e;text-decoration:underline;text-underline-offset:4px}\n.reg details{border-bottom:1px solid #c8d8da;padding:17px 0;line-height:1.55}\n.reg summary{cursor:pointer;font-weight:650;color:#345b6e}\n.reg .towns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:14px;margin:18px 0}\n.reg .towns>*{background:white;border:1px solid #e3e9ea;border-radius:9px;padding:16px}\n.reg section{scroll-margin:105px;line-height:1.6}\n.reg section h2{color:#345b6e;font-size:clamp(25px,3vw,40px);margin:38px 0 15px}\n.reg .pp-search{align-items:end;margin-top:22px}\n.reg .pp-search label,.reg .pp-search input,.reg .pp-search select{min-width:0}\n.reg .pp-search input{font:inherit;background:white;color:#172f35;border:1px solid #c8d8da;border-radius:5px;min-height:46px;padding:8px 12px;width:100%}\n.reg .pp-search a{align-self:center}\n.reg .pp-heading h1,.reg section h2,.reg summary{overflow-wrap:anywhere}\n@media(max-width:680px){.property-preview .reg .pp-search{grid-template-columns:1fr;padding:16px}.reg nav{font-size:14px}.reg .pp-grid{grid-template-columns:minmax(0,1fr)}}\n"+'</style></head>')));
 }catch{res.setHeader('Retry-After','60');return send('Angebote derzeit nicht verfügbar','text/plain; charset=utf-8',503)}
}
