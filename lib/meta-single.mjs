// Offline candidate. No route, grant issuer, ambient credentials or default transport.
// Store must provide authoritative MGET snapshots and durable atomic SET NX.
// A separate trusted operator writes one grant per run, with a new UUID and a
// <= 10 min lifetime. Never replace a used grant to recover a missing response.
import {META_COOKIE, META_CONSENT_VERSION, META_DATASET, META_TTL, consentKey,
  makeMetaReceipt, readSession, validEventId} from './meta-conversions.mjs';

const TYPE = 'property_inquiry_success';
const TARGET = 'https://graph.facebook.com/v27.0/1405430514770033/events';
const fail = status => ({status, body:{ok:false}});

function configured(env, host) {
  return typeof host === 'string' && /^sls-website-[a-z0-9-]+\.vercel\.app$/.test(host)
    && host !== 'sls-website-eight.vercel.app' && host === env.VERCEL_URL && host === env.META_SINGLE_APPROVED_HOST
    && host !== env.VERCEL_BRANCH_URL && env.VERCEL_ENV === 'preview'
    && env.VERCEL_PROJECT_ID === 'prj_trPkACGcY7NmOyNBiTPyAqvpWWyx'
    && env.VERCEL_GIT_COMMIT_REF === 'preview/sls-meta-capi-20261217'
    && META_DATASET === '1405430514770033' && env.META_CAPI_API_VERSION === 'v27.0'
    && env.META_CAPI_ENABLED === 'false' && env.META_ADVANCED_MATCHING_ENABLED === 'false'
    && typeof env.META_CAPI_TEST_EVENT_CODE === 'string' && /^TEST[0-9]{3,16}$/.test(env.META_CAPI_TEST_EVENT_CODE)
    && typeof env.META_CAPI_ACCESS_TOKEN === 'string' && /^[A-Za-z0-9._~-]+$/.test(env.META_CAPI_ACCESS_TOKEN);
}

function fixedScenario(body) {
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') return body.length <= 120
    && /^\s*\{\s*"scenario"\s*:\s*"property_inquiry_success"\s*\}\s*$/.test(body);
  return !!body && Object.getPrototypeOf(body) === Object.prototype
    && Object.keys(body).length === 1 && Object.hasOwn(body,'scenario') && body.scenario === TYPE;
}

// req.body must already be a size-limited JSON object, string or Buffer.
// The caller must set private, no-store and return only the supplied status/body.
export async function runSingle(req, store, {env, transport, now = Date.now} = {}) {
  try {
    const h = req.headers, host = h.host;
    if (!env || !configured(env, host) || req.url !== '/api/meta-single/') return fail(404);
    if (typeof transport !== 'function') return fail(503);
    if (req.method !== 'POST') return fail(405);
    if (h.origin !== 'https://' + host || (h['sec-fetch-site'] !== undefined && h['sec-fetch-site'] !== 'same-origin')) return fail(403);
    if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(h['content-type']) || !fixedScenario(req.body)) return fail(400);
    const cookies = h.cookie?.split(';').map(v => v.trim()).filter(v => v.startsWith(META_COOKIE + '='));
    if (cookies?.length !== 1 || cookies[0].split('.').length !== 2) return fail(403);
    const session = readSession(req, env), revision = h['x-sls-meta-consent'];
    if (!session || !validEventId(revision)) return fail(403);

    const keys = [consentKey(session), 'sls:meta:single:approval:' + host];
    const [consentRaw, grantRaw] = await store.command(['MGET', ...keys]);
    const consent = JSON.parse(consentRaw), grant = JSON.parse(grantRaw);
    if (consent?.version !== META_CONSENT_VERSION || consent.marketing !== true || consent.matching !== false
      || consent.revision !== revision || !Number.isSafeInteger(consent.at)
      || grant?.approved !== true || grant.host !== host || grant.session !== session || grant.revision !== revision
      || !validEventId(grant.runId) || !Number.isSafeInteger(grant.issuedAt) || !Number.isSafeInteger(grant.expiresAt)
      || grant.issuedAt < consent.at || grant.expiresAt - grant.issuedAt > 600000) return fail(403);
    function current(t) {
      return Number.isSafeInteger(t) && grant.issuedAt <= t && t < grant.expiresAt
        && t - consent.at < META_TTL * 1000 && configured(env, host)
        && readSession(req, env) === session && h['x-sls-meta-consent'] === revision;
    }
    if (!current(now()) || grant.expiresAt - now() < 30000) return fail(403);
    const meta = makeMetaReceipt(TYPE, consent, {body:{}});
    const used = 'sls:meta:single:used:' + grant.runId;
    // The marker is never released, including on timeout, revocation or lost ACK.
    if (await store.command(['SET', used, meta.event_id, 'NX']) !== 'OK') return fail(409);
    async function unchanged() {
      const [c, g, owner] = await store.command(['MGET', ...keys, used]);
      return c === consentRaw && g === grantRaw && owner === meta.event_id;
    }
    if (!await unchanged()) return fail(403);
    const t = now();
    if (!current(t) || grant.expiresAt-t<20000) return fail(403);
    meta.event_time = Math.floor(t / 1000);
    const event = {event_name:'Lead', event_id:meta.event_id, event_time:meta.event_time,
      action_source:'website', event_source_url:'https://' + host + '/meta-einzeltest/',
      user_data:{client_ip_address:'192.0.2.1',client_user_agent:'SLS synthetic review'},
      custom_data:{content_name:TYPE,lead_type:'property_inquiry'}};
    const signal = AbortSignal.timeout(Math.min(4000, grant.expiresAt - t));
    const reply = await transport(TARGET, {
      method:'POST', redirect:'error', signal, credentials:'omit', cache:'no-store',
      headers:{Authorization:'Bearer ' + env.META_CAPI_ACCESS_TOKEN,'Content-Type':'application/json'},
      body:JSON.stringify({data:[event],test_event_code:env.META_CAPI_TEST_EVENT_CODE})
    });
    if (reply?.status !== 200 || reply.ok !== true || reply.redirected || signal.aborted) return fail(502);
    const ack = await reply.json();
    if (ack?.events_received !== 1 || Object.keys(ack).some(key => !['events_received','messages','fbtrace_id'].includes(key))
      || (Object.hasOwn(ack,'messages') && (!Array.isArray(ack.messages) || ack.messages.length))) return fail(502);
    if (!await unchanged() || !current(now()) || signal.aborted) return fail(403);
    return {status:200, body:{ok:true,meta,expiresAt:grant.expiresAt}};
  } catch { return fail(503); }
}

// No exported deployment handler or default network access. The caller must
// provide a trusted, server-only operator configuration and transport. A host
// name or test code from a browser is never used as operator configuration.
export function makeSingleHandler({env,store,transport,now}) {
  return async function handle(req,res) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Robots-Tag','noindex, nofollow');
    res.setHeader('X-Content-Type-Options','nosniff');
    const deny = status=>res.status(status).json({ok:false});
    if (req.method!=='POST') {res.setHeader('Allow','POST');return deny(405)}
    if (req.headers?.['sec-fetch-site']!=='same-origin')return deny(403);
    if (!configured(env,req.headers?.host))return deny(404);
    const length=req.headers['content-length'];
    if(length!==undefined&&(!/^\d{1,3}$/.test(length)||Number(length)>120))return deny(413);
    try {
      let body=req.body;
      if(body===undefined && req[Symbol.asyncIterator]){
        const chunks=[];
        let size=0;
        for await(const part of req){
          size+=Buffer.byteLength(part);
          if(size>120)return deny(413);
          chunks.push(Buffer.from(part));
        }
        body=Buffer.concat(chunks);
      }
      if(!fixedScenario(body))return deny(400);
      const input={method:req.method,url:req.url,headers:req.headers,body};
      const response=await runSingle(input,store,{env,transport,now});
      return res.status(response.status).json(response.body);
    } catch {return deny(503)}
  };
}
