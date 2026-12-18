import {metaJson} from '../lib/meta-request.mjs';
// Fixed examples for one protected Vercel deployment branch. No CRM or delivery code.
import {allowedFormHost, securityStore, enforceRate} from '../lib/form-security.mjs';
import {readConsent, confirmedMetaType, makeMetaReceipt, buildMetaEvent, META_DATASET} from '../lib/meta-conversions.mjs';

const cases = [
  ['contact','propstack-contact-request',{topic:'general'},{ok:true}],
  ['sale','propstack-contact-request',{topic:'sale',landing:{page:'sale'}},{ok:true}],
  ['valuation','propstack-contact-request',{topic:'valuation',landing:{page:'valuation'}},{ok:true}],
  ['buyer','propstack-contact-request',{topic:'buyerfinder'},{ok:true}],
  ['guide','propstack-guide-request',{},{ok:true,status:'recorded'}],
  ['search','propstack-search-profile',{},{ok:true,duplicate:false}],
  ['property','propstack-test-inquiry',{testMode:false},{ok:true,status:'received',testMode:false,portalInquiryTriggered:true,activityVerified:true}],
  ['report','sales-check-report',{},{ok:true}]
];

export function reviewCases(confirmed,authorized,consent){
  return cases.map(([key,scope,body,success]) => {
      // Never pass real headers, cookies or form data to the payload builder.
      const mock = {body,headers:{'user-agent':'SLS synthetic review','x-vercel-forwarded-for':'192.0.2.1'}};
      const type = confirmedMetaType(scope,mock,confirmed ? 200 : 422,confirmed ? success : {ok:false});
      if (!type || !authorized) return {key};
      const meta = makeMetaReceipt(type,consent,mock);
      const event = buildMetaEvent(mock,meta,consent,{META_ADVANCED_MATCHING_ENABLED:'false'});
      return {key,meta,server:{id:event.event_id,name:event.event_name,type:event.custom_data.lead_type,content:event.custom_data.content_name}};
    });
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  const env = process.env;
  const host = String(req.headers.host || '').toLowerCase();
  const fail = status => res.status(status).json({ok:false});
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'preview/sls-meta-capi-20261217'
      || !/^sls-website-[a-z0-9-]+\.vercel\.app$/.test(host)
      || ![env.VERCEL_URL,env.VERCEL_BRANCH_URL].includes(host) || !allowedFormHost(req)) return fail(404);
  res.setHeader('X-SLS-Review','handler');
  if (req.method !== 'POST') { res.setHeader('Allow','POST'); return fail(405); }
  if (req.headers.origin !== 'https://' + host) {
    res.setHeader('X-SLS-Review','origin');
    return fail(403);
  }
  const input = await metaJson(req);
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '') || !input || typeof input !== 'object'
      || Object.keys(input).length !== 1 || !Object.hasOwn(input,'scenario')
      || !['confirmed','rejected'].includes(input.scenario)) return fail(400);
  if (env.META_CAPI_ENABLED === 'true' || env.META_ADVANCED_MATCHING_ENABLED === 'true') return fail(503);
  try {
    const store = securityStore();
    await enforceRate(store, 'meta-review:' + (req.headers['x-vercel-forwarded-for'] || 'unknown'), 60, 900);
    const consent = await readConsent(req,store);
    const authorized = consent?.marketing === true && consent.revision === req.headers['x-sls-meta-consent'];
    const confirmed = input.scenario === 'confirmed';
    const rows = reviewCases(confirmed,authorized,consent);
    return res.status(200).json({ok:true,pixel:META_DATASET,authorized,rows});
  } catch (error) { return fail(error?.status === 429 ? 429 : 503); }
}
