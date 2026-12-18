import {logOperationalFailure} from '../lib/operational-log.mjs';
import {withFormSecurity} from '../lib/form-security.mjs';
import {scopedPropstackKey} from '../lib/propstack-access.mjs';
import {createHmac, randomUUID, timingSafeEqual} from 'node:crypto';
import {GUIDE_MARKETING_CONSENT_TEXT, GUIDE_MARKETING_CONSENT_VERSION, GUIDE_PRIVACY_ACK_VERSION, GUIDE_PRIVACY_ACK_TEXT} from '../lib/guide-consent.mjs';
import {guideHostAllowed, privacyPolicyUrl} from '../lib/website-origin.mjs';
import {newsletterConfig, requestNewsletter} from '../lib/newsletter-doi.mjs';

import {GUIDE_CATALOG, findGuide} from '../lib/guide-catalog.mjs';
const received = 'Vielen Dank! Sie erhalten Ihren Ratgeber in Kürze per E-Mail.';
const reviewMessage = 'Ihre Anforderung wurde gespeichert. Wir konnten Ihre Angaben jedoch nicht eindeutig zuordnen. Bitte prüfen Sie Ihre Anrede, Ihren Vor- und Nachnamen sowie Ihre E-Mail-Adresse. Sind die Angaben korrekt, kontaktieren Sie uns bitte kurz zur Klärung.';
const normaliseName = value => String(value || '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de-DE');
const normalise = value => String(value || '').trim().toLowerCase();
const validId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const attempts = new Map();
const pending = new Map();
const uncertain = new Map();

function rows(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.data)) return result.data;
  throw new Error('Unexpected Propstack list response');
}

async function propstack(path, key, payload, method = payload ? 'POST' : 'GET') {
  const response = await fetch(`https://api.propstack.de/v1/${path}`, {
    method,
    headers: {'X-API-KEY':key, ...(payload ? {'Content-Type':'application/json'} : {})},
    ...(payload ? {body:JSON.stringify(payload)} : {}),
    signal:AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const detail = await response.text();
    const fields = ['first_name','last_name','email','name','client','note_type_id','salutation'].filter(field => new RegExp(`\\b${field}\\b`, 'i').test(detail));
    // Only endpoint, status and known field names; never log response values or contact details.
    throw new Error(`Propstack ${method} ${path.split('?')[0].replace(/\/\d+/g, '/:id')} failed (${response.status}); validation fields: ${fields.join(',') || 'unspecified'}`);
  }
  return response.json();
}

async function noteTypes(key) {
  const types = [];
  for (let page = 1; page <= 20; page++) {
    const result = await propstack(`activity_types?per=100&page=${page}`, key);
    const items = rows(result);
    const fresh = items.filter(item => !types.some(type => String(type.id) === String(item.id)));
    types.push(...fresh);
    const total = Number(result?.meta?.total_count);
    if (!fresh.length || (Number.isFinite(total) && total <= types.length) || (!Number.isFinite(total) && items.length < 100)) break;
  }
  // Require the verified category ID, exact name and note type for each dispatch.
  return GUIDE_CATALOG.filter(guide => {
    const matches = types.filter(type => Number(type.id) === guide.categoryId && normalise(type.name) === normalise(guide.note) && ['note','for_notes'].includes(normalise(type.category)));
    return guide.categoryId > 0 && matches.length === 1;
  });
}

function sign(value, key) {
  return createHmac('sha256', key).update(`sls-guide-request:${value}`).digest('base64url');
}

function issueToken(key) {
  const value = `${Date.now()}.${randomUUID()}`;
  return `${value}.${sign(value, key)}`;
}

function verifyToken(token, key) {
  if (typeof token !== 'string' || token.length > 150) return null;
  const [time, id, signature, extra] = token.split('.');
  if (extra || !/^\d{13}$/.test(time || '') || !/^[a-f\d-]{36}$/.test(id || '') || !signature) return null;
  const expected = Buffer.from(sign(`${time}.${id}`, key));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  const age = Date.now() - Number(time);
  return age >= 1500 && age < 30 * 60 * 1000 ? id : null;
}

function limited(req, key) {
  const now = Date.now();
  for (const [id, entry] of attempts) if (entry.until < now) attempts.delete(id);
  for (const [id, until] of uncertain) if (until < now) uncertain.delete(id);
  const address = String(req.headers?.['x-vercel-forwarded-for'] || req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0];
  const id = sign(address, key); // Keep neither raw addresses nor email addresses in the rate-limit map.
  const entry = attempts.get(id) || {count:0, until:now + 15 * 60 * 1000};
  entry.count++;
  attempts.set(id, entry);
  return entry.count > 8;
}

async function recordRequest(key, email, firstName, lastName, salutation, categoryId, requestId, marketingConsent = false, guide, privacyUrl) {
  const query = new URLSearchParams({email, archived:'-1', with_meta:'1', per:'100'});
  const contacts = rows(await propstack(`contacts?${query}`, key));
  // A secondary/shared email must not trigger delivery to a different primary address.
  if (contacts.length > 1 || (contacts.length === 1 && normalise(contacts[0].email) !== email)) {
    throw new Error('Contact could not be uniquely matched');
  }
  let contactId = Number(contacts[0]?.id);
  if (!contacts.length) {
    // Existing contacts are reused above. Supply names only for a new contact; never change consent fields.
    const contact = await propstack('contacts', key, {client:{email, first_name:firstName, last_name:lastName, salutation}});
    contactId = Number(contact.id);
  }
  if (!validId(contactId)) throw new Error('Contact ID missing');
  let verified = await propstack(`contacts/${contactId}`, key);
  if (Number(verified.id) !== contactId || normalise(verified.email) !== email) throw new Error('Contact verification failed');

  let needsReview = !normaliseName(verified.first_name) || !normaliseName(verified.last_name)
    || normaliseName(verified.first_name) !== normaliseName(firstName)
    || normaliseName(verified.last_name) !== normaliseName(lastName);
  const storedSalutation = normalise(verified.salutation);
  needsReview ||= Boolean(storedSalutation && storedSalutation !== salutation);
  if (!needsReview && !storedSalutation) {
    // Only fill a missing salutation for a uniquely matched person. Never patch names,
    // consent, or an existing conflicting salutation based on an unauthenticated form.
    await propstack(`contacts/${contactId}`, key, {client:{salutation}}, 'PUT');
    verified = await propstack(`contacts/${contactId}`, key);
    if (Number(verified.id) !== contactId || normalise(verified.email) !== email
      || normaliseName(verified.first_name) !== normaliseName(firstName)
      || normaliseName(verified.last_name) !== normaliseName(lastName)
      || normalise(verified.salutation) !== salutation) throw new Error('Contact salutation verification failed');
  }
  const outcome = needsReview ? 'review_required' : 'recorded';
  // Separate review notes have no dispatch category. Never overwrite a contact to force a match.
  const fingerprint = sign(JSON.stringify([guide.id, email, normaliseName(firstName), normaliseName(lastName), salutation, outcome, needsReview && marketingConsent]), key);
  const activityQuery = new URLSearchParams({client_id:String(contactId), item_type:'note', expand:'1', order:'desc', per:'100'});
  if (!needsReview) activityQuery.set('category_id', String(categoryId));
  const activities = rows(await propstack(`activities?${activityQuery}`, key));
  const marker = `SLS-Anforderungs-ID: ${requestId}`;
  const reviewMarker = `SLS-Prüfkennung: ${fingerprint}`;
  const alreadyRecorded = activities.some(activity => {
    const task = activity.activatable || activity.task || activity;
    if (needsReview) {
      if ((task.title || activity.title) !== guide.review || !String(task.body || activity.body || '').includes(reviewMarker)) return false;
    } else if (Number(activity.category_id ?? task.note_type_id) !== categoryId) return false;
    const sameRequest = String(task.body || activity.body || '').includes(marker);
    const created = Date.parse(activity.created_at || task.created_at || '');
    const recent = Number.isFinite(created) && Date.now() - created >= 0 && Date.now() - created < 10 * 60 * 1000;
    return sameRequest || recent;
  });
  if (alreadyRecorded) return {outcome, contactId, duplicate:true};

  const retryKey = sign(`${fingerprint}:${requestId}`, key);
  if (uncertain.has(retryKey)) throw new Error('Previous note write needs reconciliation');
  // Retrying a timed-out write automatically could launch the future email process twice.
  uncertain.set(retryKey, Date.now() + 30 * 60 * 1000);
  const result = await propstack('tasks', key, {task:{
    title:needsReview ? guide.review : guide.note,
    ...(needsReview ? {} : {note_type_id:categoryId}),
    client_ids:[contactId],
    body:[
      '<strong>Ratgeberanforderung über die SLS Website</strong>',
      ...(needsReview ? [
        '<strong>PRÜFUNG ERFORDERLICH – KEIN VERSAND FREIGEGEBEN</strong>',
        'Anrede oder Namen stimmen nicht eindeutig mit dem vorhandenen Kontakt überein. Kontakt unverändert. Keine Versand-Triggernotiz angelegt.',
        'Vor personalisiertem Versand Angaben mit der anfordernden Person klären. Danach Kontakt und neuere Anforderungen prüfen, gegebenenfalls Anrede oder Namen manuell berichtigen und Versand einmalig freigeben. Diese Prüfnotiz allein darf keinen Versand auslösen.',
        reviewMarker
      ] : []),
      `Ratgeber: ${escapeHtml(guide.title)}`,
      `Datei: ${guide.file} · Ausgabe Oktober 2026`,
      `Angegebene Anrede: ${salutation === 'mr' ? 'Herr' : 'Frau'}`,
      `Angegebener Name: ${escapeHtml(firstName)} ${escapeHtml(lastName)}`,
      `E-Mail für den angeforderten Versand: ${escapeHtml(email)}`,
      `Eingang: ${new Date().toISOString()}`,
      'Quelle: /downloads/',
      'Zweck dieser Ratgebernotiz: Bearbeitung und Versand des ausdrücklich angeforderten Ratgebers. Diese Notiz ist kein Nachweis einer bestätigten Newsletter-Anmeldung.',
      ...(marketingConsent ? [
        'Freiwillige Marketing-Checkbox: aktiviert. Double-Opt-in noch nicht bestätigt; keine Marketingfreigabe durch die Formularübermittlung.',
        `Einwilligungstext (Version ${GUIDE_MARKETING_CONSENT_VERSION}): ${escapeHtml(GUIDE_MARKETING_CONSENT_TEXT)}`,
        ...(needsReview ? ['Auch die Newsletter-Anmeldung bleibt bis zur Klärung der Namensabweichung zurückgestellt.'] : [])
      ] : ['Freiwillige Marketing-Checkbox: nicht aktiviert. Keine neue Werbeeinwilligung; bestehende Einstellungen bleiben unverändert.']),
      `Pflicht-Checkbox aktiv bestätigt (Kenntnisnahme, Version ${GUIDE_PRIVACY_ACK_VERSION}): ${escapeHtml(GUIDE_PRIVACY_ACK_TEXT)}`,
      `Datenschutzerklärung: ${privacyUrl}`,
      'Die Kenntnisnahme bezieht sich auf die Ratgeberanforderung. Sie ist keine Newsletter-Einwilligung und erteilt keine allgemeine Kontakterlaubnis. Bestehende Kontakt- und DSGVO-Einstellungen bleiben unverändert.',
      marker
    ].join('<br>')
  }});
  if (!validId(result?.id || result?.activity_id)) throw new Error('Note confirmation missing');
  uncertain.delete(retryKey);
  return {outcome, contactId};
}

export async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!['GET','POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({error:'Methode nicht erlaubt.'});
  }
  const host = String(req.headers?.host || '').toLowerCase();
  // Exact production hosts only; sls.de is the published canonical domain.
  const local = process.env.NODE_ENV !== 'production' && /^localhost(?::\d+)?$/.test(host);
  if (!guideHostAllowed(host)) return res.status(403).json({error:'Ratgeberanforderungen sind hier noch nicht freigeschaltet.'});
  const key = scopedPropstackKey('PROPSTACK_GUIDES_API_KEY');
  if (!key) return res.status(503).json({error:'Die Ratgeberanforderung ist gerade nicht verfügbar. Bitte kontaktieren Sie uns direkt.'});

  if (req.method === 'GET') {
    try {
      const available = await noteTypes(key);
      if (!available.length) throw new Error('No guide dispatch available');
      const marketingConfig = await newsletterConfig(key, propstack).catch(() => null);
      return res.status(200).json({availableGuides:available.map(guide => guide.id), token:issueToken(key), deliveryReady:true, marketingAvailable:Boolean(marketingConfig), consentVersion:GUIDE_MARKETING_CONSENT_VERSION});
    } catch (error) {
      logOperationalFailure('guide_readiness_failed',error);
      return res.status(503).json({error:'Die Ratgeberanforderung wird noch eingerichtet. Bitte versuchen Sie es später erneut.'});
    }
  }
  if (req.headers?.origin !== `https://${host}` && !(local && req.headers?.origin === `http://${host}`)) {
    return res.status(403).json({error:'Anfrage nicht erlaubt.'});
  }
  if (!req.headers?.['content-type']?.startsWith('application/json') || !req.body || typeof req.body !== 'object' || JSON.stringify(req.body).length > 3000) {
    return res.status(400).json({error:'Ungültige Anfrage.'});
  }
  const {guide, salutation, email:rawEmail, firstName:rawFirstName, lastName:rawLastName, token, website, marketingConsent = false, consentVersion, privacyAcknowledged, privacyVersion} = req.body;
  if (privacyAcknowledged !== true || privacyVersion !== GUIDE_PRIVACY_ACK_VERSION) {
    return res.status(400).json({error:'Bitte bestätigen Sie die Kenntnisnahme der Datenschutzerklärung. Falls das Formular länger geöffnet war, laden Sie die Seite erneut.'});
  }
  if (typeof marketingConsent !== 'boolean' || (marketingConsent && consentVersion !== GUIDE_MARKETING_CONSENT_VERSION)) {
    return res.status(400).json({error:'Bitte laden Sie das Formular erneut, um Ihre Newsletter-Auswahl zu bestätigen.'});
  }
  if (!['mr','ms'].includes(salutation)) return res.status(400).json({error:'Bitte wählen Sie Ihre Anrede aus.'});
  const firstName = typeof rawFirstName === 'string' ? rawFirstName.trim() : '';
  const lastName = typeof rawLastName === 'string' ? rawLastName.trim() : '';
  if (!firstName || !lastName || firstName.length > 100 || lastName.length > 100 || /[\x00-\x1f\x7f]/.test(firstName + lastName)) {
    return res.status(400).json({error:'Bitte geben Sie Ihren Vor- und Nachnamen an (jeweils höchstens 100 Zeichen).'});
  }
  const email = normalise(rawEmail);
  const requestId = verifyToken(token, key);
  if (!findGuide(guide) || typeof rawEmail !== 'string' || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || website || !requestId) {
    return res.status(400).json({error:'Bitte prüfen Sie Ihre E-Mail-Adresse. Falls das Formular länger geöffnet war, laden Sie die Seite erneut.'});
  }
  if (limited(req, key)) {
    res.setHeader('Retry-After', '900');
    return res.status(429).json({error:'Bitte warten Sie einige Minuten, bevor Sie erneut anfragen.'});
  }
  const marketingConfig = marketingConsent ? await newsletterConfig(key, propstack).catch(() => null) : null;
  if (marketingConsent && !marketingConfig) return res.status(503).json({error:'Die Newsletter-Anmeldung ist noch nicht verfügbar. Sie können den Ratgeber ohne Newsletter-Anmeldung anfordern.'});
  const lock = sign(email, key);
  // Serialize all requests for an address, but do not reuse the result for different names.
  const previous = pending.get(lock);
  const work = (async () => {
    if (previous) await previous.catch(() => {});
    const available = await noteTypes(key);
    const selected = available.find(item => item.id === guide);
    if (!selected) throw new Error('Selected guide dispatch unavailable');
    const result = await recordRequest(key, email, firstName, lastName, salutation, selected.categoryId, requestId, marketingConsent, selected, privacyPolicyUrl(req));
    let newsletterStatus = marketingConsent ? 'review_required' : 'not_requested';
    if (marketingConsent && result.outcome === 'recorded') {
      try {
        newsletterStatus = await requestNewsletter({key, contactId:result.contactId, email, firstName, lastName, salutation, requestId, config:marketingConfig, propstack, origin:privacyPolicyUrl(req).replace('/datenschutz/','')});
      } catch (error) {
        logOperationalFailure('newsletter_confirmation_uncertain',error);
        // Guide dispatch was already recorded. Do not present a total failure or encourage resending it.
        newsletterStatus = 'needs_check';
      }
    }
    return {outcome:result.outcome, newsletterStatus, duplicate:result.duplicate === true};
  })();
  pending.set(lock, work);
  try {
    const {outcome, newsletterStatus, duplicate} = await work;
    const newsletterMessage = newsletterStatus === 'confirmation_requested'
      ? ' Für weitere Tipps und Angebote erhalten Sie eine separate Bestätigungsmail. Bitte bestätigen Sie darin Ihre Anmeldung.'
      : newsletterStatus === 'needs_check' ? ' Ihre zusätzliche Newsletter-Anmeldung konnte noch nicht bestätigt werden. Bitte kontaktieren Sie uns hierzu; Ihre Ratgeberanforderung ist bereits aufgenommen.' : '';
    return res.status(200).json({ok:true, status:outcome, newsletterStatus, ...(duplicate ? {duplicate:true}:{}), message:outcome === 'review_required' ? reviewMessage : received + newsletterMessage, deliveryReady:true});
  } catch (error) {
    logOperationalFailure('guide_request_failed',error);
    return res.status(502).json({error:'Ihre Anforderung konnte gerade nicht bestätigt werden. Bitte kontaktieren Sie uns direkt, bevor Sie sie erneut absenden.'});
  } finally {
    if (pending.get(lock) === work) pending.delete(lock);
  }
}

export default withFormSecurity('propstack-guide-request',handler,{});
