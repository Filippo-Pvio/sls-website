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

if(process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'preview/rechner-direktstart-20261221'){
 const file=path.join(output,'assets/privacy-consent.js');
 const policy=path.join(output,'datenschutz/index.html');
 const code=await readFile(file,'utf8'), html=await readFile(policy,'utf8');
 const intro="<p>Sie entscheiden, ob Sie nur einen Rechner über die Schaltfläche am jeweiligen Inhalt oder beide über die Kategorie „Bewertungs- und Finanzierungsrechner“ freigeben. Erst dann verbindet sich Ihr Browser mit dem jeweiligen Anbieter. Grundlage ist Ihre Einwilligung nach Art. 6 Abs. 1 Buchst. a DSGVO und für optionale Zugriffe auf Ihr Gerät nach § 25 Abs. 1 TDDDG. Sie können die Freigabe jederzeit in den Datenschutzeinstellungen widerrufen oder eine Einzelaktivierung durch Neuladen der Seite beenden.</p>";
 if(!code.includes('const autoDemo = false;') || !html.includes(intro)) throw Error('Preview privacy text mismatch');
 await writeFile(file,code.replace('const autoDemo = false;', 'const autoDemo = true;'));
 await writeFile(policy,html.replace(intro,"<p><strong>Testversion mit automatischem Start.</strong> Auf der Seite Immobilienbewertung verbindet sich Ihr Browser sofort mit PriceHubble und Cloudflare, auf der Finanzierungsseite mit Justhome. Das geschieht vor der Auswahl im Banner und auch bei „Nur notwendige“. Die Anbieter erhalten IP-Adresse und Browserdaten. Die rechtliche Prüfung dieses automatischen Starts ist offen. Die Kategorie „Weitere eingebettete Rechner“ steuert nur die übrigen Einbettungen, etwa in Exposés. Diese laden nach Einwilligung gemäß Art. 6 Abs. 1 Buchst. a DSGVO und bei optionalen Gerätezugriffen gemäß § 25 Abs. 1 TDDDG.</p>").replaceAll('„Bewertungs- und Finanzierungsrechner“','„Weitere eingebettete Rechner“'));
}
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
