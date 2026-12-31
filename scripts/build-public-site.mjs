import {prepareConsentHtml} from '../lib/consent-html.mjs';
import {prepareTrackingScript} from '../lib/tracking-release.mjs';
import {readdir,cp,mkdir,rm,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),output=path.join(root,'.site-output');
await import('./build-restored-cities.mjs');
await import('./build-market-directory.mjs');
await import('./build-videos.mjs');
await import('./build-signage.mjs');
await import('./build-owner-landingpages.mjs');
const excluded=new Set(['output','api','lib','config','docs','qa','scripts','services','integrations','node_modules','content','qa-artifacts','test-results','playwright-report']);
await rm(output,{recursive:true,force:true});await mkdir(output,{recursive:true});
for(const entry of await readdir(root,{withFileTypes:true})){
 if(entry.name.startsWith('.')||excluded.has(entry.name))continue;
 if(entry.isDirectory())await cp(path.join(root,entry.name),path.join(output,entry.name),{recursive:true,filter:source=>!source.endsWith('.md')});
 else if(/\.(?:html|xml|txt|ico|webmanifest)$/.test(entry.name))await cp(path.join(root,entry.name),path.join(output,entry.name));
}
const trackingPath=path.join(output,'assets/sls-tracking.js');
await writeFile(trackingPath,prepareTrackingScript(await readFile(trackingPath,'utf8'),process.env));
console.log('Public site built without backend sources, tests or internal documentation.');

for(const file of await readdir(output,{recursive:true}))if(file.endsWith('.html')){const name=path.join(output,file);await writeFile(name,prepareConsentHtml(await readFile(name,'utf8')));}
const {buildSeo}=await import('./build-seo.mjs');
await buildSeo();
// Vercel serves existing static files before fallback rewrites. Keep templates
// in the function bundle, but remove their public copies so SSR wins routing.
const routes=JSON.parse(await readFile(path.join(root,'vercel.json'),'utf8'));
for(const route of routes.rewrites||[])if(/^\/api\/(?:catalog-page|city-page)(?:\?|$)/.test(route.destination)){
 await rm(path.join(output,route.source,'index.html'),{force:true});
}

const {buildTrackingQa}=await import('./build-tracking-qa.mjs');
await buildTrackingQa({root,output});
const {buildMetaReview}=await import('./build-meta-review.mjs');
await buildMetaReview({output});

{
 await Promise.all(['guoSI4VrK8E','maZwZ6Rzwpk'].map(async id=>{
  for(const size of ['maxresdefault','hqdefault']){
   try{
    const res=await fetch('https://i.ytimg.com/vi/'+id+'/'+size+'.jpg',{signal:AbortSignal.timeout(4500)});
    if(!res.ok || !res.headers.get('content-type')?.startsWith('image/jpeg'))continue;
    const bytes=Buffer.from(await res.arrayBuffer());
    if(bytes.length>2000 && bytes.length<5242880){
     await writeFile(path.join(output,'assets/images/videos',id+'.jpg'),bytes);return;
    }
   }catch{}
  }
 }));
}

// Isolated Places component experiment. Never emit demo assets outside this branch.
if (process.env.VERCEL_ENV==='preview' && process.env.VERCEL_GIT_COMMIT_REF==='preview/sls-places-kit-261231') {
 const key=process.env.SLS_UIKIT_DEMO_ONLY;
 if(!key)throw Error('Missing branch-specific demo configuration');
 const client="(()=>{\n const slots=[...document.querySelectorAll('[data-demo-places]')];\n if(!slots.length)return;\n let api, active=false;\n const load=()=>api??=new Promise((resolve,reject)=>{\n  if(window.google?.maps?.importLibrary)return reject();\n  window.gm_authFailure=()=>{reject();slots.forEach(el=>error(el))};\n  window.slsMapsDemoReady=async()=>{\n   try{\n    const {Place}=await google.maps.importLibrary('places');\n    const {places}=await Place.searchByText({textQuery:'SLS Immobilienpartner GmbH, Ubierweg 2, 46286 Dorsten',fields:['id','formattedAddress','displayName'],language:'de',region:'de',maxResultCount:3});\n    const p=places.find(x=>/SLS Immobilienpartner/i.test(x.displayName)&&/Ubierweg 2,/.test(x.formattedAddress)&&/Dorsten/.test(x.formattedAddress));\n    if(!p)throw Error();\n    resolve(p.id);\n   }catch{reject()}\n  };\n  const script=document.createElement('script');\n  script.src='https://maps.googleapis.com/maps/api/js?v=weekly&language=de&region=DE&loading=async&libraries=places&callback=slsMapsDemoReady&key='+encodeURIComponent(DEMO_KEY);\n  script.onerror=reject;document.head.append(script);\n });\n function error(el){el.querySelector('.demo-map').replaceChildren();el.querySelector('output').textContent='Google-Anzeige derzeit nicht verfügbar.'}\n async function mount(el){\n  const area=el.querySelector('.demo-map'),status=el.querySelector('output');\n  const timer=setTimeout(()=>error(el),14000);\n  status.textContent='Google wird geladen …';\n  try{\n   const id=await load();\n   if(!active)return;\n   const type=el.dataset.demoPlaces;\n   const widget=document.createElement(type==='compact'?'gmp-place-details-compact':type==='profile'?'gmp-advanced-place-details':'gmp-place-details');\n   if(type==='compact')widget.setAttribute('orientation','horizontal');\n   const add=(name,attrs={})=>{const child=document.createElement('gmp-place-'+name);for(const [k,v] of Object.entries(attrs))child.setAttribute(k,v);widget.append(child);return child};\n   add('details-place-request',{place:id});add('name');add('rating');\n   if(type!=='compact'){add('address');add('reviews',type==='profile'?{query:document.querySelector('[data-profile-name]').dataset.profileName,'rank-preference':'newest'}:{})}\n   add('attribution');\n   widget.addEventListener('gmp-load',()=>{clearTimeout(timer);status.textContent=type==='compact'?'':'Google-Demo · Rezensionstexte sind im Testzugang ausgenommen.'});\n   widget.addEventListener('gmp-error',()=>{clearTimeout(timer);error(el)});\n   area.replaceChildren(widget);\n  }catch{clearTimeout(timer);error(el)}\n }\n function start(){\n  if(active)return;active=true;\n  const observer=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting&&active){observer.unobserve(e.target);mount(e.target)}}),{rootMargin:'150px'});\n  for(const el of slots){el.querySelector('button').hidden=true;el.querySelector('output').textContent='';observer.observe(el)}\n }\n for(const el of slots)el.querySelector('button').onclick=start;\n window.addEventListener('sls:consent-change',()=>{if(active)location.reload()});\n})();";
 await writeFile(path.join(output,'assets/places-demo.js'),client.replace('DEMO_KEY',JSON.stringify(key)));
 const markup=type=>`<div class="demo-kit" data-demo-places="${type}" id="test-${type}"><div class="demo-map"></div><output aria-live="polite">Beim Laden erhält Google Ihre IP-Adresse und Browserdaten.</output><button type="button">Google-Bewertung einmal laden</button><a href="https://share.google/qbk6kf2K0Cemc8Zeq" target="_blank" rel="noopener noreferrer">Bewertungen bei Google ansehen ↗</a></div>`;
 const include=`<meta name="robots" content="noindex,nofollow"><script src="/assets/places-demo.js" defer></script><style>.demo-kit{width:min(100%,650px);margin:18px auto;text-align:center;scroll-margin-top:125px;min-width:0}.demo-kit output,.demo-kit a{display:block;color:#385866;font:500 14px/1.5 Raleway,sans-serif;margin:8px auto}.demo-kit button{border:0;background:#31586b;color:white;padding:11px 20px;font:600 15px Raleway,sans-serif;border-radius:26px;cursor:pointer}.demo-kit button[hidden]{display:none}.demo-map>*{display:block;max-width:100%;margin:auto;--gmp-mat-font-family:Raleway,sans-serif;--gmp-mat-color-primary:#31586b}.demo-map:empty{display:none}.demo-kit a{text-decoration:underline;text-underline-offset:3px}.demo-kit[data-demo-places=compact]{width:min(100%,460px)}.demo-kit[data-demo-places=profile]{padding:12px}.demo-kit output:empty{display:none}</style>`;
 const home=path.join(output,'index.html');
 let html=await readFile(home,'utf8');
 const fetchPos=html.indexOf("fetch('/api/google-reviews')");
 if(fetchPos<0)throw Error('Review script missing');
 html=html.slice(0,html.lastIndexOf('<script>',fetchPos))+html.slice(html.indexOf('</script>',fetchPos)+9);
 html=html.replace(/<a class="home-google-trust [^>]+>[\s\S]*?<\/a>/,markup('compact')).replace(/<div class="google-review-slider [\s\S]*?(?=<div class="review-platform-grid">)/,markup('full')).replace('</head>',include+'</head>');
 if(!html.includes('test-compact')||!html.includes('test-full'))throw Error('Incomplete preview');
 await writeFile(home,html);
 const js=path.join(output,'assets/profile-page.js');
 await writeFile(js,(await readFile(js,'utf8')).replace('  loadReviews();','  /* preview */').replaceAll('loadReviews();','void 0;'));
 let count=0;
 for(const file of await readdir(path.join(output,'team'),{recursive:true})){
  if(!file.endsWith('index.html'))continue;
  const dest=path.join(output,'team',file),profile=await readFile(dest,'utf8');
  if(!profile.includes('data-profile-reviews='))continue;
  const updated=profile.replace(/(<section [^>]*data-profile-reviews=[\s\S]*?<\/section>)/,'$1'+markup('profile')).replace('</head>',include+'</head>');
  await writeFile(dest,updated);count++;
 }
 console.log('Places test profiles',count);
}
