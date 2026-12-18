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

if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='preview/sls-meta-capi-20261217'||!/^sls-website-[a-z0-9]+-info-91172609\.vercel\.app$/.test(process.env.VERCEL_URL)||process.env.META_CAPI_ENABLED!=='false'||process.env.META_ADVANCED_MATCHING_ENABLED!=='false')throw Error('Preview only');
const singleDir=path.join(output,'meta-einzeltest');
await mkdir(singleDir);
await cp('qa/one.html',path.join(singleDir,'index.html'));
await writeFile(path.join(singleDir,'index.js'),(await readFile('qa/one.js','utf8')).replace('sls-website-placeholder.vercel.app',process.env.VERCEL_URL));
