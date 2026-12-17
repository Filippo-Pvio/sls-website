import {copyFile, mkdir, writeFile, readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {reviewCases} from '../api/meta-review.js';

export async function buildMetaReview({output,env=process.env}) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'preview/sls-meta-capi-20261217') return false;
  const folder = join(output,'meta-pruefung');
  await mkdir(folder,{recursive:true});
  for (const ext of ['html','css','js']) {
    await copyFile(new URL('../qa/meta-review.' + ext,import.meta.url),join(folder,'index.' + ext));
  }
  // Only test vectors, no consent session, cookie, customer data or network calls.
  const consent={revision:randomUUID(),marketing:true,matching:false};
  const vectors={};
  for (const scenario of ['confirmed','rejected']) {
    vectors[scenario]=[false,true].map(allowed=>reviewCases(scenario==='confirmed',allowed,consent));
  }
  const bridge=(await readFile(new URL('../assets/sls-tracking.js',import.meta.url),'utf8'))
    .replace('const review = false;', 'const review = true;')
    .replace('const enabled = hosts.has(location.hostname);','const enabled = true;')
    .replace("'https://www.googletagmanager.com/gtm.js?id=' + container","'about:blank'");
  // Separate, ephemeral EventTarget. Never write these examples to the page dataLayer.
  const sample=`window.slsReadOnlyExample=function(scenario,allowed){
    const target=new EventTarget();
    target.SLSConsent={allowed:key=>key==='marketing'&&allowed,metaRevision:allowed?${JSON.stringify(consent.revision)}:null};
    (function(window,document,location){${bridge}
    })(target,{readyState:'complete',referrer:'',title:'SLS Test'}, {hostname:'example.invalid',origin:'https://example.invalid',pathname:'/',search:''});
    const rows=(${JSON.stringify(vectors)})[scenario][Number(allowed)];
    return {target,rows};
  };`;
  await writeFile(join(folder,'example.js'),sample);
  return true;
}
