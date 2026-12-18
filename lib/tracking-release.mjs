const previewBranches=new Set(['fix/restore-agency-tracking-20261103','fix/tracking-attribution-20261106']);
export function prepareTrackingScript(source,env={}) {
  const hosts=[];
  const review = env.VERCEL_ENV==='preview' && env.VERCEL_GIT_COMMIT_REF==='preview/sls-meta-capi-20261217';
  if(review) {
    // Deployed preview never loads live GTM, even if an alias is added later.
    source = source.replace('const review = false;', 'const review = true;')
      .replace("'https://www.googletagmanager.com/gtm.js?id=' + container","'about:blank'");
  }
  if(review || (env.VERCEL_ENV==='preview'&&previewBranches.has(env.VERCEL_GIT_COMMIT_REF))){
    for(const host of [env.VERCEL_BRANCH_URL,env.VERCEL_URL]){
      if(typeof host==='string'&&/^sls-website-[a-z0-9-]+\.vercel\.app$/.test(host)&&!hosts.includes(host))hosts.push(host);
    }
  }
  return source.replace('const previewHosts = [];','const previewHosts = '+JSON.stringify(hosts)+';');
}
