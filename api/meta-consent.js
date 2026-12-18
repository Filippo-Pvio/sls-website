import {metaJson} from '../lib/meta-request.mjs';
import {randomUUID} from 'node:crypto';
import {allowedFormHost, securityStore, enforceRate} from '../lib/form-security.mjs';
import {META_CONSENT_VERSION, META_TTL, readSession, readConsent, sessionCookie, consentKey} from '../lib/meta-conversions.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_GIT_COMMIT_REF === 'preview/sls-meta-capi-20261217') {
    res.setHeader('X-SLS-Consent','handler');
  }
  try {
    if (!allowedFormHost(req)) return res.status(403).json({ok:false});
    if (!['GET','POST'].includes(req.method)) { res.setHeader('Allow','GET, POST'); return res.status(405).json({ok:false}); }
    const host = String(req.headers.host).toLowerCase();
    if (req.method === 'POST' && req.headers.origin !== `${host.startsWith('localhost') ? 'http' : 'https'}://${host}`) {
      res.setHeader('X-SLS-Consent','origin');
      return res.status(403).json({ok:false});
    }
    const store = securityStore();
    if (req.method === 'GET') {
      const c = await readConsent(req, store);
      return res.status(200).json({ok:true, version:META_CONSENT_VERSION, revision:c?.revision || null, marketing:c?.marketing === true, matching:c?.matching === true});
    }
    if (!process.env.META_CONSENT_SECRET) return res.status(503).json({ok:false});
    const b = await metaJson(req);
    if (!req.headers['content-type']?.startsWith('application/json') || !b || typeof b !== 'object' || Array.isArray(b)
      || Object.keys(b).length !== 3 || b.version !== META_CONSENT_VERSION || typeof b.marketing !== 'boolean'
      || typeof b.matching !== 'boolean' || (b.matching && !b.marketing)) return res.status(400).json({ok:false});
    await enforceRate(store, 'meta-consent:' + String(req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress || 'unknown'), 30, 900);
    const session = readSession(req) || randomUUID();
    const consent = {version:META_CONSENT_VERSION, at:Date.now(), revision:randomUUID(), marketing:b.marketing,
      matching:b.marketing && b.matching && process.env.META_ADVANCED_MATCHING_ENABLED === 'true'};
    await store.command(['SET', consentKey(session), JSON.stringify(consent), 'EX', String(META_TTL)]);
    res.setHeader('Set-Cookie',sessionCookie(session));
    return res.status(200).json({ok:true, ...consent});
  } catch { return res.status(503).json({ok:false}); }
}
