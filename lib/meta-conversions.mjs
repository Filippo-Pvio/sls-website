import {confirmedInquiry} from './property-inquiry.mjs';
import {createHmac, randomUUID, timingSafeEqual, createHash} from 'node:crypto';
import {isIP} from 'node:net';

export const META_DATASET = '1405430514770033';
export const META_CONSENT_VERSION = '2026-11-27.meta-capi.1';
export const META_COOKIE = '__Host-sls-meta-consent';
export const META_TTL = 180 * 86400;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const validEventId = value => typeof value === 'string' && UUID.test(value);
const signingKey = env => typeof env.META_CONSENT_SECRET === 'string' && Buffer.byteLength(env.META_CONSENT_SECRET) >= 32 ? env.META_CONSENT_SECRET : null;
const signature = (id, env) => createHmac('sha256', signingKey(env)).update('sls-meta-session:' + id).digest('base64url');
export const consentKey = id => 'sls:meta:consent:' + id;
export function sessionCookie(id, env = process.env) {
  if (!signingKey(env) || !validEventId(id)) throw Error('Meta consent configuration missing');
  return `${META_COOKIE}=${id}.${signature(id, env)}; Path=/; Max-Age=${META_TTL}; Secure; HttpOnly; SameSite=Strict`;
}
export function readSession(req, env = process.env) {
  if (!signingKey(env)) return null;
  const raw = String(req.headers?.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(META_COOKIE + '='))?.slice(META_COOKIE.length + 1);
  if (!raw || raw.length > 150) return null;
  const [id, sig, extra] = raw.split('.');
  if (extra || !validEventId(id) || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(signature(id, env));
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}
export async function readConsent(req, store, env = process.env) {
  const session = readSession(req, env);
  if (!session) return null;
  try {
    const data = JSON.parse(await store.command(['GET', consentKey(session)]));
    if (data?.version !== META_CONSENT_VERSION || !validEventId(data.revision) || !Number.isFinite(data.at)
      || data.at > Date.now() || Date.now() - data.at >= META_TTL * 1000
      || typeof data.marketing !== 'boolean' || typeof data.matching !== 'boolean') return null;
    return {...data, session};
  } catch { return null; }
}

// Endpoint/success conditions, never a caller-supplied event name or DOM click.
export function confirmedMetaType(scope, req, status, body) {
  if (status !== 200 || body?.ok !== true) return null;
  if (scope === 'propstack-contact-request') return req.body?.topic === 'buyerfinder' ? 'buyerfinder_request_success' : 'contact_request_success';
  if (scope === 'propstack-guide-request' && body.status === 'recorded' && body.duplicate !== true) return 'guide_request_success';
  if (scope === 'propstack-search-profile' && body.duplicate === false) return 'search_profile_success';
  if (scope === 'propstack-test-inquiry' && req.body?.testMode === false && confirmedInquiry(status,body)) return 'property_inquiry_success';
  if (scope === 'sales-check-report' && body.status !== 'email_confirmation_required') return 'sales_report_success';
  return null;
}
const sourcePages = {
  contact_request_success: '/kontakt/', buyerfinder_request_success: '/kaeuferfinder/',
  guide_request_success: '/downloads/', search_profile_success: '/suchprofil/',
  property_inquiry_success: '/immobilien/', sales_report_success: '/verkaufscheck/'
};
function sourcePage(type, req) {
  if (type === 'contact_request_success' && req.body?.landing?.page === 'sale') return '/lp/immobilie-verkaufen/';
  if (type === 'contact_request_success' && req.body?.landing?.page === 'valuation') return '/lp/immobilienbewertung/';
  return sourcePages[type];
}
const kinds = Object.freeze({
  contact_request_success: 'contact', buyerfinder_request_success: 'buyerfinder',
  guide_request_success: 'guide', search_profile_success: 'search_profile',
  property_inquiry_success: 'property_inquiry', sales_report_success: 'sales_report'
});
export function makeMetaReceipt(type, consent, req) {
  if (!Object.hasOwn(sourcePages,type) || consent?.marketing !== true) return null;
  const owner = type === 'contact_request_success' && ['sale','valuation'].includes(req.body?.landing?.page);
  const lead_type = owner ? 'owner' : kinds[type];
  return {event_id: randomUUID(), event_time: Math.floor(Date.now() / 1000), type,
    source: sourcePage(type, req), lead_type, revision: consent.revision};
}
export async function receiptAllowed(req, receipt, store, env = process.env) {
  const current = await readConsent(req, store, env);
  if (!current?.marketing || req.headers?.['x-sls-meta-consent'] !== current.revision || !receipt || !validEventId(receipt.event_id) || current.revision !== receipt.revision
    || !sourcePages[receipt.type] || !Number.isInteger(receipt.event_time) || receipt.event_time > Date.now()/1000
    || Date.now()/1000 - receipt.event_time >= 24*3600) return null;
  return current;
}

// Explicit optional allowlist. Nothing else in the business request is inspected.
export function selectedContactHashes(contact = {}) {
  const out = {};
  if (typeof contact.email === 'string') {
    const email = contact.email.trim().toLowerCase();
    if (email.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) out.em = [createHash('sha256').update(email).digest('hex')];
  }
  if (typeof contact.phone === 'string') {
    // Require an explicit country code; do not guess a person's country.
    const value = contact.phone.trim().replace(/[ ()\-./]/g, '').replace(/^00/, '+');
    if (/^\+[1-9][0-9]{6,14}$/.test(value)) out.ph = [createHash('sha256').update(value.slice(1)).digest('hex')];
  }
  return out;
}
function cookieValue(req, name) {
  const value = String(req.headers?.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1);
  return typeof value === 'string' && /^fb\.[0-9]\.[0-9]{10,16}\.[A-Za-z0-9_-]{1,512}$/.test(value) ? value : null;
}
export function buildMetaEvent(req, receipt, consent, env = process.env) {
  const user_data = {};
  const ua = req.headers?.['user-agent'];
  if (typeof ua === 'string' && ua.length <= 512 && !/[\r\n]/.test(ua)) user_data.client_user_agent = ua;
  const ip = String(req.headers?.['x-vercel-forwarded-for'] || '').split(',')[0].trim();
  if (isIP(ip)) user_data.client_ip_address = ip;
  for (const name of ['fbp','fbc']) { const value = cookieValue(req, '_' + name); if (value) user_data[name] = value; }
  if (env.META_ADVANCED_MATCHING_ENABLED === 'true' && consent.matching === true) {
    // Only these two fields may enter this isolated builder. No names, messages or criteria.
    const contact = req.body?.contact || req.body || {};
    Object.assign(user_data, selectedContactHashes({email:contact.email, phone:contact.phone}));
  }
  return {event_name:'Lead', event_id:receipt.event_id, event_time:receipt.event_time,
    action_source:'website', event_source_url:'https://sls.de' + receipt.source,
    user_data, custom_data:{content_name:receipt.type,lead_type:receipt.lead_type}};
}
// No queues or delayed backfill. Retries use the persisted receipt and recheck consent.
export async function deliverMeta(req, receipt, store, {env = process.env, fetcher = fetch} = {}) {
  if (env.VERCEL_ENV === 'preview' || env.META_CAPI_ENABLED !== 'true') return {status:'disabled'};
  if (!env.META_CAPI_ACCESS_TOKEN || !/^v\d+\.0$/.test(env.META_CAPI_API_VERSION || '')) return {status:'unconfigured'};
  const current = await receiptAllowed(req, receipt, store, env);
  if (!current) return {status:'no_consent'};
  const event = buildMetaEvent(req, receipt, current, env);
  if (!event.user_data.client_user_agent || !(event.user_data.fbp || event.user_data.fbc || event.user_data.client_ip_address || event.user_data.em)) return {status:'insufficient_matching'};
  const sent = 'sls:meta:sent:' + receipt.event_id, lock = 'sls:meta:lock:' + receipt.event_id;
  if (await store.command(['GET', sent])) return {status:'already_sent'};
  const owner = randomUUID();
  if (await store.command(['SET', lock, owner, 'NX', 'EX', '15']) !== 'OK') return {status:'busy'};
  try {
    // The previous worker may have finished between the first GET and this lock.
    if (await store.command(['GET', sent])) return {status:'already_sent'};
    // Re-read immediately before network dispatch, also on a retry or concurrent revocation.
    if (!await receiptAllowed(req, receipt, store, env)) return {status:'no_consent'};
    const r = await fetcher(`https://graph.facebook.com/${env.META_CAPI_API_VERSION}/${META_DATASET}/events`, {
      method:'POST', headers:{Authorization:'Bearer ' + env.META_CAPI_ACCESS_TOKEN, 'Content-Type':'application/json'},
      body:JSON.stringify({data:[event]}), signal:AbortSignal.timeout(4000), redirect:'error'
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || data?.events_received !== 1) return {status:'retryable'};
    await store.command(['SET', sent, '1', 'EX', '86400']);
    return {status:'sent'};
  } catch { return {status:'retryable'}; }
  finally {
    // Compare-and-delete: never release another worker's renewed lock.
    await store.command(['EVAL', "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end; return 0", 1, lock, owner]).catch(() => {});
  }
}
export async function metaResponse(req, body, store, options = {}) {
  if (!body?.meta) return body;
  try {
    if (!await receiptAllowed(req, body.meta, store, options.env)) { const {meta, ...rest} = body; return rest; }
    await deliverMeta(req, body.meta, store, options);
    if (!await receiptAllowed(req, body.meta, store, options.env)) { const {meta,...rest}=body; return rest; }
    return body;
  } catch { const {meta, ...rest} = body; return rest; }
}
