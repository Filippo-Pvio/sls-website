import {copyFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';

export async function buildMetaReview({output,env=process.env}) {
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'preview/sls-meta-capi-20261217') return false;
  const folder = join(output,'meta-pruefung');
  await mkdir(folder,{recursive:true});
  for (const ext of ['html','css','js']) {
    await copyFile(new URL('../qa/meta-review.' + ext,import.meta.url),join(folder,'index.' + ext));
  }
  return true;
}
