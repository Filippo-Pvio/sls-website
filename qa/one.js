(()=>{'use strict';
const expectedOrigin="https://sls-website-placeholder.vercel.app";
function page85(){
(function(){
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
  if (!safeUrl(window.location.href) || !safeUrl(document.referrer)) return;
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
          typeof fbq.callMethod === 'function' && window.__slsMetaPixel === '1405430514770033') deliver(fbq);
    }
    function release() {
      if (closed || ready) return;
      if (!current(revision) || window.fbq !== fbq || window._fbq !== fbq ||
          typeof fbq.callMethod !== 'function') return stop();
      if (!initialized) {
        initializing = true;
        fbq('set', 'autoConfig', false, '1405430514770033');
        fbq('init', '1405430514770033');
        fbq('trackSingle', '1405430514770033', 'PageView');
        if (!current(revision)) return stop();
        initializing = false;
        initialized = true;
        window.__slsMetaPixel = '1405430514770033';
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
}
function lead95(row){
(function(){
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
  if (!safeUrl(window.location.href) || !safeUrl(document.referrer)) return;
  var gate = window.__slsMetaGate, revision = consent.metaRevision;
  if (!revision || !gate || gate.consent !== consent || typeof gate.whenReady !== 'function') return;
  var id = row.event_id;
  var type = row.lead_type;
  var name = row.type;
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
    fbq('trackSingle','1405430514770033','Lead',{content_name:name, lead_type:type},{eventID:id});
    memory[id] = true;
    try { window.sessionStorage.setItem(key,JSON.stringify(ids.concat(id).slice(-50))); } catch (e) {}
  });
})();
}
// Included by prepareOne only. This draft is not part of the preview build.
const button = document.getElementById('one'), status = document.getElementById('status');
const consent = window.SLSConsent, bridge = window.SLSTracking;
const uuid = v => typeof v==='string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
let used=false;
const validPage = ()=>window.location.href===expectedOrigin+'/meta-einzeltest/' && !document.referrer &&
  window.top===window && !window.google_tag_manager && bridge?.enabled===true &&
  !bridge.disabled && window.SLSTracking===bridge && bridge.container==='GTM-W3LWF7C6' &&
  !window.dataLayer.some(x=>x.event==='gtm.js') && window.SLSConsent===consent &&
  consent?.version==='2026-11-27.meta-capi.1' && consent.allowed('marketing')===true &&
  consent.metaStatus===200 && uuid(consent.metaRevision);
const untouched = ()=>!window.fbq&&!window._fbq&&!window.__slsMetaGate&&!window.__slsMetaPixel;
function lock(message){
  button.disabled=true;
  status.textContent=message;
}
async function arm(){
  if(used)return;
  lock('Bitte Werbeeinwilligung und Testfreigabe prüfen.');
  try {
    const req=consent.metaReady();
    await req;
    if(!used&&validPage()&&untouched()&&consent.metaReady()===req){
      document.getElementById('revision').textContent=consent.metaRevision;button.disabled=false;
      status.textContent='Einwilligung liegt vor. Beim Start prüft der Server die einmalige Freigabe.';
    }
  } catch { /* Stay disabled. */ }
}
async function run(event){
  if(!event.isTrusted||button.disabled||used)return;
  used=true;
  lock('Einmalige Prüfung läuft. Nicht neu laden.');
  const failure='Kein vollständiger Nachweis. Bitte im Events Manager prüfen und nicht erneut starten.';
  try {
    const revision=consent.metaRevision, req=consent.metaReady();
    const current=()=>validPage() && consent.metaReady()===req && consent.metaRevision===revision;
    await req;
    if(!current()||!untouched())return lock(failure);
    const response=await window.fetch('/api/meta-single/',{
      method:'POST',referrerPolicy:'origin',credentials:'same-origin',mode:'same-origin',redirect:'error',cache:'no-store',
      headers:{'Content-Type':'application/json','X-SLS-Meta-Consent':revision,'X-SLS-Approval':document.getElementById('ticket').value.trim()},
      body:JSON.stringify({scenario:'property_inquiry_success'}),signal:window.AbortSignal.timeout(20000)
    });
    if(!response.ok||response.status!==200||response.redirected||!current())return lock(failure);
    const result=await response.json(), m=result?.meta;
    if(result?.ok!==true||!Number.isSafeInteger(result.expiresAt)||result.expiresAt-Date.now()<10000||
      result.expiresAt-Date.now()>600000||!m||m.revision!==revision||!uuid(m.event_id)||
      m.type!=='property_inquiry_success'||m.lead_type!=='property_inquiry'||m.source!=='/immobilien/'||
      !Number.isInteger(m.event_time)||Math.abs(m.event_time-Date.now()/1000)>60||
      !current()||!untouched())return lock(failure);
    const i=window.dataLayer.length;
    window.dispatchEvent(new CustomEvent('sls:conversion',{detail:{event:m.type,meta:m}}));
    const hits=window.dataLayer.slice(i).filter(x=>x.event==='sls_marketing_conversion');
    if(hits.length!==1||hits[0].sls_meta_event_id!==m.event_id||hits[0].sls_meta_lead_type!==m.lead_type||
      hits[0].sls_conversion_name!==m.type||!current()||!untouched())return lock(failure);
    // Tag 85 repeats same-origin GET before loading the SDK. No GTM loader.
    page85();
    const gate=window.__slsMetaGate;
    if(!current()||!gate||gate.consent!==consent||gate.request!==req)return lock(failure);
    lock('Server hat den Test angenommen. Browserempfang ist offen. Bitte nicht wiederholen.');
    const stop=()=>{if(gate===window.__slsMetaGate)gate.retire()};
    const deadline=Math.min(Date.now()+10000,result.expiresAt);
    window.setTimeout(stop,deadline-Date.now());
    gate.whenReady(revision,()=>{
      if(Date.now()>=deadline||!current()||gate!==window.__slsMetaGate||!gate.valid())return;
      lead95({event_id:m.event_id,lead_type:m.lead_type,type:m.type});
      if(window.__slsMetaSeen?.[m.event_id]===true)
        lock('Browser-Aufruf erfolgt. ID endet auf '+m.event_id.slice(-8)+'. Empfang und Zusammenführung im Events Manager prüfen.');
    });
  }catch{lock(failure)}
}
button.addEventListener('click',run);
window.addEventListener('sls:consent-change',arm);
arm();

})();