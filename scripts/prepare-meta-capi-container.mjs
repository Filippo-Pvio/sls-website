// Local conversion only. No account API calls, import, SDK download or publication.
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const pixel = '1405430514770033';
// Pin only v23's three Meta tags and their trigger/variable dependencies.
// Unrelated changes on a fresh export must survive byte-for-byte as JSON objects.
const guards = {
  tag: [['56','85','95'], '5c8edd4b481c3e2e59a42c7071e47172014cb3dd1d3580eb22d809b7856c5116'],
  trigger: [['68','77','78','94'], 'aeea916c4d64469a8408ca7f080130e9b65cb623cd6234c3bfdde34f4040946d'],
  variable: [['72','93'], '9ee73cf306e6581c17758245df0f00779f40d9f26dc755e8b05a1b0d338ebff1']
};
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v !== null && typeof v === 'object') return Object.fromEntries(
    Object.keys(v).filter(k => !['fingerprint','tagManagerUrl','path'].includes(k))
      .sort().map(k => [k,canonical(v[k])]));
  return v;
}
function validate(cv) {
  if (cv?.container?.publicId !== 'GTM-W3LWF7C6' || cv.containerId !== cv.container.containerId ||
      cv.accountId !== cv.container.accountId || !cv.container.usageContext?.includes('WEB')) {
    throw Error('Wrong container');
  }
  for (const [kind,[ids,digest]] of Object.entries(guards)) {
    const rows = cv[kind], key = kind+'Id';
    if (!Array.isArray(rows) || new Set(rows.map(t=>t[key])).size !== rows.length ||
        new Set(rows.map(t=>t.name)).size !== rows.length) throw Error('Missing or ambiguous '+kind);
    const entries = ids.map(id=>rows.find(t=>t[key]===id));
    const hash = createHash('sha256').update(JSON.stringify(canonical(entries))).digest('hex');
    if (hash !== digest) throw Error('Review changed Meta '+kind+' dependencies before migration');
  }
  const others = [...cv.tag.filter(t=>!guards.tag[0].includes(t.tagId)), ...cv.variable,
    ...(cv.customTemplate || []), ...(cv.zone || [])];
  if (others.some(t=>/fbq\b|\bmeta\b|facebook|fbevents|pixel|advanced.?matching|\blead\b|sls_meta_|1640129720298425|1405430514770033/i.test(JSON.stringify(t)))) {
    throw Error('Review possible additional Meta destination, Lead tag or existing migration');
  }
}

// Meta also receives the current URL and referrer implicitly. Drop the SDK on
// unreviewed parameters instead of mutating the URL seen by the Google tags.
const guard = String.raw`
  var consent = window.SLSConsent;
  if (!consent || typeof consent.allowed !== 'function' ||
      consent.allowed('marketing') !== true || typeof consent.metaReady !== 'function') return;
  function safeUrl(value) {
    if (!value) return true;
    try {
      var u = new URL(value), ok = true;
      if (!/^https?:$/.test(u.protocol) || u.username || u.password ||
          !/^\/[a-zA-Z0-9._\/-]*$/.test(u.pathname) ||
          (u.hash && !/^#[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(u.hash))) return false;
      u.searchParams.forEach(function(v,k) {
        if (!/^(gclid|gbraid|wbraid|fbclid|utm_(source|medium|campaign|id|term|content|source_platform|creative_format|marketing_tactic))$/.test(k) ||
            !/^[a-zA-Z0-9._~-]{1,512}$/.test(v)) ok = false;
      });
      return ok;
    } catch (e) { return false; }
  }
  if (!safeUrl(window.location.href) || !safeUrl(document.referrer)) return;`;

// A resolved metaReady() alone is not proof: the site also resolves it after
// errors. Verify the same operation, selection, version and cookie-bound revision.
const init = `<script>
(function(){${guard}
  if (window.__slsMetaPixel || window.fbq || window._fbq) return;
  var fbq, script, initialized = false, active;

  function allowed() {
    return window.SLSConsent === consent && consent.allowed('marketing') === true &&
      !(window.SLSTracking && window.SLSTracking.disabled) &&
      safeUrl(window.location.href) && safeUrl(document.referrer);
  }
  function stop() {
    if (active) active.cancel();
    if (window.removeEventListener) {
      window.removeEventListener('sls:consent-change', changed);
      window.removeEventListener('storage', storageChanged);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    }
    if (fbq && window.fbq === fbq) {
      delete window.__slsMetaPixel;
      if (!initialized && script && script.parentNode) script.parentNode.removeChild(script);
    }
  }
  function changed() {
    // A changed choice never releases an earlier PageView or Lead. A pixel
    // already started may accept NEW receipts only after a new successful check.
    if (!initialized || !allowed()) return stop();
    active.cancel();
    begin();
  }
  function storageChanged(event) {
    if (event.key === null || event.key === 'sls-privacy-choice-v1') stop();
  }
  function hide(event) {
    if (!event.persisted || !initialized) return stop();
    active.cancel();
  }
  function restore(event) {
    if (event.persisted && initialized && allowed()) begin();
  }
  function begin() {
    var request, initial = consent.metaRevision, version = consent.version;
    var href = window.location.href, referrer = document.referrer;
    try {
      request = consent.metaReady();
      if (!request || typeof request.then !== 'function') return;
    } catch (e) { return; }
    var previous = window.__slsMetaGate;
    if (previous && previous.consent === consent && previous.request === request) return;
    if (previous) {
      if (typeof previous.retire !== 'function') return;
      previous.retire();
    }
    var revision, closed = false, ready = false, initializing = false, waiting = [];
    var gate = {consent:consent, request:request, cancel:cancel, retire:stop, whenReady:whenReady};
    active = window.__slsMetaGate = gate;
    function cancel() {
      closed = true;
      waiting.length = 0;
      if (window.__slsMetaGate === gate) delete window.__slsMetaGate;
    }
    function current(id) {
      return !closed && window.__slsMetaGate === gate && allowed() &&
        consent.metaReady() === request && consent.metaStatus === 200 &&
        version && consent.version === version && consent.metaRevision === id &&
        typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) &&
        (initial == null || initial === id) &&
        (ready || (window.location.href === href && document.referrer === referrer));
    }
    // A confirmed form can arrive during readback. Hold only an already
    // authorized receipt in memory, never save a "sent" ID until actual handoff.
    function whenReady(id, deliver) {
      if (!current(id)) return;
      if (!ready) {
        if (waiting.length < 50) waiting.push({id:id,deliver:deliver});
      } else if (id === revision && window.fbq === fbq && window._fbq === fbq &&
          typeof fbq.callMethod === 'function' && window.__slsMetaPixel === '${pixel}') deliver(fbq);
    }
    function release() {
      if (closed || ready) return;
      if (!current(revision) || window.fbq !== fbq || window._fbq !== fbq ||
          typeof fbq.callMethod !== 'function') return stop();
      if (!initialized) {
        initializing = true;
        fbq('set', 'autoConfig', false, '${pixel}');
        fbq('init', '${pixel}');
        fbq('trackSingle', '${pixel}', 'PageView');
        if (!current(revision)) return stop();
        initializing = false;
        initialized = true;
        window.__slsMetaPixel = '${pixel}';
      }
      ready = true;
      while (waiting.length) {
        var item = waiting.shift();
        whenReady(item.id,item.deliver);
      }
    }
    function fail() {
      if (!closed) {
        if (initialized) cancel();
        else stop();
      }
    }
    if (window.addEventListener) {
      window.addEventListener('sls:consent-change', changed);
      window.addEventListener('storage', storageChanged);
      window.addEventListener('pagehide', hide);
      window.addEventListener('pageshow', restore);
    }
    Promise.resolve(request).then(function(result) {
      revision = consent.metaRevision;
      if (result === false || (result && result.ok === false) || !current(revision)) return fail();
      return window.fetch('/api/meta-consent/', {
        method:'GET', mode:'same-origin', credentials:'same-origin', cache:'no-store',
        redirect:'error', referrerPolicy:'origin', signal:window.AbortSignal.timeout(4000)
      }).then(function(response) {
        if (!current(revision) || !response.ok || response.status !== 200 || response.redirected) return fail();
        return response.json();
      }).then(function(data) {
        if (!data || data.ok !== true || data.marketing !== true || data.matching !== false ||
            data.version !== version || data.revision !== revision || !current(revision)) return fail();
        if (initialized) return release();
        if (window.__slsMetaPixel || window.fbq || window._fbq) return fail();
        // Keep the SDK queue empty. Recheck approval after the resource loads.
        fbq = window.fbq = window._fbq = function() {
          if (arguments[0] === 'consent' && arguments[1] === 'revoke') {
            if (initialized && typeof fbq.callMethod === 'function') fbq.callMethod.apply(fbq,arguments);
            stop();
            return;
          }
          if (typeof fbq.callMethod === 'function' && window.__slsMetaGate === active &&
              active.valid()) fbq.callMethod.apply(fbq,arguments);
        };
        fbq.push = fbq;
        fbq.loaded = true;
        fbq.version = '2.0';
        fbq.queue = [];
        script = document.createElement('script');
        script.async = true;
        script.referrerPolicy = 'no-referrer';
        script.onerror = fail;
        script.onload = function() { try { release(); } catch (e) { stop(); } };
        script.src = 'https://connect.facebook.net/en_US/fbevents.js';
        document.head.appendChild(script);
      });
    }).catch(fail);
    gate.valid = function() { return (ready || initializing) && current(revision); };
  }
  begin();
})();
</script>`;

const lead = `<script>
(function(){${guard}
  var gate = window.__slsMetaGate, revision = consent.metaRevision;
  if (!revision || !gate || gate.consent !== consent || typeof gate.whenReady !== 'function') return;
  var id = '{{SLS Relaunch | Meta Event ID}}';
  var type = '{{SLS Relaunch | Meta Lead Type}}';
  var name = '{{SLS Relaunch | Conversion Name}}';
  var names = { contact: 'contact_request_success', owner: 'contact_request_success',
    buyerfinder: 'buyerfinder_request_success', guide: 'guide_request_success',
    search_profile: 'search_profile_success', property_inquiry: 'property_inquiry_success',
    sales_report: 'sales_report_success' };
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id) ||
      !Object.prototype.hasOwnProperty.call(names,type) || names[type] !== name) return;
  gate.whenReady(revision,function(fbq) {
    var key = 'sls-meta-lead-ids-v1', ids = [];
    var memory = window.__slsMetaSeen || (window.__slsMetaSeen = {});
    if (memory[id]) return;
    try {
      var saved = JSON.parse(window.sessionStorage.getItem(key) || '[]');
      if (Array.isArray(saved)) ids = saved.slice(-50);
    } catch (e) {}
    if (ids.indexOf(id) !== -1) return;
    fbq('trackSingle','${pixel}','Lead',{content_name:name, lead_type:type},{eventID:id});
    memory[id] = true;
    try { window.sessionStorage.setItem(key,JSON.stringify(ids.concat(id).slice(-50))); } catch (e) {}
  });
})();
</script>`;

export function prepareMetaCapiContainer(original) {
  if (original?.exportFormatVersion !== 2) throw Error('Expected GTM export format 2');
  const out = structuredClone(original), cv = out.containerVersion;
  validate(cv);
  const [legacy,page,conversion] = guards.tag[0].map(id=>cv.tag.find(t=>t.tagId===id));
  // Keep the historical ID for merge and neutralize the code even if manually resumed.
  legacy.paused = true;
  for (const [tag,html] of [[legacy,'<!-- Legacy Borlabs tag retired. -->'],[page,init],[conversion,lead]]) {
    tag.parameter.find(p=>p.key==='html').value = html;
    delete tag.fingerprint;
  }
  let next = Math.max(...[...cv.tag,...cv.variable,...cv.trigger,...(cv.folder || []),...(cv.customTemplate || [])]
    .map(t=>Number(t.tagId||t.variableId||t.triggerId||t.folderId||t.templateId)||0));
  for (const [name,value] of [['Meta Event ID','sls_meta_event_id'],['Meta Lead Type','sls_meta_lead_type']]) {
    cv.variable.push({accountId:cv.accountId,containerId:cv.containerId,variableId:String(++next),
      name:'SLS Relaunch | '+name,type:'v',
      parameter:[{type:'INTEGER',key:'dataLayerVersion',value:'2'},{type:'TEMPLATE',key:'name',value}]});
  }
  delete cv.fingerprint;
  delete cv.path;
  delete cv.tagManagerUrl;
  cv.name = 'SLS Meta Pixel und CAPI – Entwurf';
  cv.description = 'Unveröffentlichter Entwurf aus dem geprüften Quellstand. Vor Zusammenführung gegen den aktuellen Live-Export und offene Workspace-Änderungen prüfen.';
  out.exportTime = new Date().toISOString();
  return out;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [input,output] = process.argv.slice(2);
  if (!input || !output || resolve(input)===resolve(output)) throw Error('Use distinct paths: node scripts/prepare-meta-capi-container.mjs <fresh-export> <new-output>');
  const draft = prepareMetaCapiContainer(JSON.parse(await readFile(input,'utf8')));
  await writeFile(output,JSON.stringify(draft,null,2)+'\n',{flag:'wx'});
  console.log('Prepared a local GTM draft. No import or publication.');
}
