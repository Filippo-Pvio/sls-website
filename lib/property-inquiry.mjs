// The browser only echoes the server's mode. It can never opt into CRM access.
export function inquiryMode(env=process.env) {
  const configured=env.PROPSTACK_INQUIRY_MODE;
  if(configured!==undefined && !['test','live'].includes(configured))return 'disabled';
  if(env.VERCEL_ENV==='preview' && env.VERCEL_GIT_COMMIT_REF==='preview/sls-meta-capi-20261217')return 'disabled';
  if(configured==='test'||['preview','development'].includes(env.VERCEL_ENV))return 'test';
  if(env.VERCEL_ENV!=='production')return 'disabled';
  return env.PROPSTACK_INQUIRY_API_KEY?.trim() &&
    (env.PROPSTACK_PUBLIC_API_KEY||env.PROPSTACK_API_KEY)?.trim() ? 'live' : 'disabled';
}

export function confirmedInquiry(status,body) {
  return status===200 && body?.ok===true && body.status==='received' &&
    body.testMode===false && body.portalInquiryTriggered===true && body.activityVerified===true;
}
