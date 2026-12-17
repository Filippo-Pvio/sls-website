(() => {
  'use strict';
  // A separate reference for the expected event produced by each form.
  const forms = {
    contact:['Kontakt','contact','contact_request_success'],
    sale:['Eigentümer · Verkauf','owner','contact_request_success'],
    valuation:['Eigentümer · Bewertung','owner','contact_request_success'],
    buyer:['Käuferfinder','buyerfinder','buyerfinder_request_success'],
    guide:['Ratgeber','guide','guide_request_success'],
    search:['Suchauftrag','search_profile','search_profile_success'],
    property:['Objektanfrage','property_inquiry','property_inquiry_success'],
    report:['Verkaufsanalyse','sales_report','sales_report_success']
  };
  const get = id => document.getElementById(id);
  const buttons = [get('confirmed'),get('rejected')];
  const summary = get('summary'),results = get('results'), consent = window.SLSConsent;
  let generation = 0;
  function busy(value) { buttons.forEach(button => button.disabled = value); }
  function status(message,error=false) {
    summary.textContent = message;
    summary.classList.toggle('error',error);
  }
  async function ready() {
    const current = ++generation;
    busy(true);
    results.replaceChildren();
    status('Noch kein Testlauf');
    await consent.metaReady();
    if (generation !== current) return;
    const ads = consent.allowed('marketing'), stats = consent.allowed('analytics');
    get('choice').textContent = 'Statistik ' + (stats ? 'an' : 'aus') + '  ·  Werbemessung ' + (ads ? 'an' : 'aus');
    if (!window.SLSTracking?.enabled || window.SLSTracking.disabled) {
      status('Die lokale Ereignisprüfung ist auf dieser Adresse nicht aktiv.',true);
    } else if (ads && !consent.metaRevision) {
      status('Der Server konnte die Werbefreigabe nicht bestätigen. Bitte die Auswahl erneut speichern. (' + (consent.metaStatus || 'Verbindung') + ')',true);
    } else busy(false);
  }
  function append(parent,tag,text) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  function check(row,confirmed,expected,used) {
    const [label,kind,event] = forms[row.key];
    const start = window.dataLayer.length;
    if (confirmed) {
      for (let i=0;i<2;i++) window.dispatchEvent(new CustomEvent('sls:conversion',{detail:{event,meta:row.meta}}));
    }
    const leads = window.dataLayer.slice(start).filter(x=>x.event==='sls_marketing_conversion' && x.sls_meta_event_id);
    const browser = leads[0], server = row.server;
    const ok = expected
      ? leads.length === 1 && server?.name === 'Lead' && server.id === browser.sls_meta_event_id
        && !used.has(server.id) && server.type === kind && server.content === event
        && browser.sls_meta_lead_type === kind && browser.sls_conversion_name === event
      : leads.length === 0 && !server && !row.meta;
    if (server) used.add(server.id);
    const article = append(results,'article',''), heading = append(article,'div',''), detail = append(article,'div','');
    append(heading,'strong',label);
    const verdict = !ok ? 'Abweichung' : expected ? 'Gleiche ID · ein Browser-Lead' : 'Kein Meta-Lead';
    append(heading,'span',verdict).classList.toggle('error',!ok);
    if (browser || server) {
      append(detail,'code','Browser   ' + (browser?.sls_meta_event_id || '–') + ' · ' + (browser?.sls_meta_lead_type || '–'));
      append(detail,'code','Server    ' + (server?.id || '–') + ' · ' + (server?.type || '–'));
    } else append(detail,'small',confirmed ? 'Werbefreigabe fehlt' : 'Anfrage abgelehnt');
    return ok;
  }
  async function run(scenario) {
    const current = ++generation;
    let step = 'Einwilligung';
    busy(true);
    results.replaceChildren();
    status('Acht Formularwege werden geprüft …');
    try {
      await consent.metaReady();
      const ads = consent.allowed('marketing'), revision = consent.metaRevision;
      if (current !== generation || (ads && !revision)) throw Error();
      const headers = {'Content-Type':'application/json'};
      if (ads) headers['X-SLS-Meta-Consent'] = revision;
      step = 'Verbindung';
      const response = await fetch('/api/meta-review/',{referrerPolicy:'origin',method:'POST',headers,body:JSON.stringify({scenario}),
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
      step = 'HTTP ' + response.status;
      const data = await response.json();
      if (response.ok && ads !== data.authorized) step = 'Sitzung';
      if (current !== generation || revision !== consent.metaRevision || ads !== consent.allowed('marketing')) throw Error();
      if (!response.ok || !data.ok || data.pixel !== '1405430514770033' || ads !== data.authorized ||
          data.rows.length !== 8 || new Set(data.rows.map(row=>row.key)).size !== 8 ||
          data.rows.some(row=>!Object.hasOwn(forms,row.key))) throw Error();
      const confirmed = scenario === 'confirmed', expected = confirmed && ads, used = new Set();
      const passed = data.rows.filter(row=>check(row,confirmed,expected,used)).length;
      const mode = confirmed ? 'Bestätigt' : 'Abgelehnt';
      status(mode + ' · ' + passed + ' von 8 Prüfungen bestanden',passed !== 8);
    } catch {
      if (current === generation) {
        results.replaceChildren();
        status('Prüfung nicht möglich (' + step + '). Bitte prüfen Sie Ihre Verbindung und speichern Sie die Einwilligung erneut.',true);
      }
    } finally { if (current === generation) busy(false); }
  }
  buttons.forEach(button=>button.addEventListener('click',()=>run(button.id)));
  window.addEventListener('sls:consent-change',ready);
  document.addEventListener('DOMContentLoaded',ready,{once:true});
})();
