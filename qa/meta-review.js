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
  const buttons = [get('confirmed'),get('rejected'),get('stale')];
  const summary = get('summary'),results = get('results'), consent = window.SLSConsent;
  let generation = 0;
  let readOnly=false;
  // Only fixed classifications. No URLs, response content, IDs or header values in the UI.
  async function responseReason(response) {
    const header = key => response.headers.get(key) || '';
    const marker = header('x-sls-review');
    const mime = header('content-type');
    const flags = [
      'HTTP ' + response.status,
      marker==='origin' ? 'Herkunft' : marker==='handler' ? 'Prüfdienst' : 'ohne Dienstkennung',
      header('x-vercel-id') ? 'Vercel' : 'ohne Vercel-Kennung',
      mime.includes('json') ? 'JSON' : mime.includes('html') ? 'HTML' : 'Text',
      response.redirected && 'Umleitung',
      header('x-vercel-mitigated') && 'Schutzprüfung',
      header('x-vercel-error') && 'Plattformfehler'
    ];
    const body = await response.text().catch(()=>'');
    for (const [pattern,label] of [
      [/vercel security checkpoint|challenge-platform/i,'Sicherheitsprüfung'],
      [/authentication required|vercel authentication|sign in to vercel/i,'Anmeldung'],
      [/anomaly_score_exceeded/i,'Anomalieschutz'],
      [/origin|cross.site|csrf/i,'Herkunftshinweis'],
      [/sperr|blocked|denied|forbidden/i,'Zugriff verweigert'],
      [/in dieser vorschau ist der versand/i,'Formularsperre'],
      [/proxy|policy|gateway/i,'Netzwerkhinweis']
    ]) if(pattern.test(body)) flags.push(label);
    return flags.filter(Boolean).join(' · ');
  }
  function access(reason) {
    readOnly=Boolean(reason);
    get('access').textContent=readOnly ?
      'Lesemodus · Serverprüfung nicht bestätigt ('+reason+'). Die Simulation verwendet vorbereitete Testfälle und prüft keine Serversitzung.' :
      'Serverprüfung · Der Test verwendet die aktuelle Einwilligung und simuliert die Formularantworten.';
  }
  function busy(value) { buttons.forEach(button => button.disabled = value || (button.id === 'stale' && (readOnly || !consent.allowed('marketing') || !consent.metaRevision))); }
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
    } else {
      access((consent.metaStatus && consent.metaStatus!==200) || (ads && !consent.metaRevision) ? consent.metaStatus || 'Verbindung' : '');
      busy(false);
    }
  }
  function append(parent,tag,text) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  function check(row,confirmed,expected,used,target=window,stale=false) {
    const [label,kind,event] = forms[row.key];
    const start = target.dataLayer.length;
    if (confirmed) {
      for (let i=0;i<2;i++) target.dispatchEvent(new CustomEvent('sls:conversion',{detail:{event,meta:row.meta}}));
    }
    const leads = target.dataLayer.slice(start).filter(x=>x.event==='sls_marketing_conversion' && x.sls_meta_event_id);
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
    } else append(detail,'small',stale ? 'Abweichende Einwilligung abgewiesen' : confirmed ? 'Werbefreigabe fehlt' : 'Anfrage abgelehnt');
    return ok;
  }
  function demonstrate(scenario,ads) {
    const {target,rows}=window.slsReadOnlyExample(scenario,ads);
    const used=new Set(),confirmed=scenario==='confirmed';
    const passed=rows.filter(row=>check(row,confirmed,ads && confirmed,used,target)).length;
    status('Lesemodus · '+(confirmed?'Bestätigt':'Abgelehnt')+' · '+passed+' von 8 Prüfungen bestanden',passed!==8);
  }
  async function run(scenario) {
    const current = ++generation;
    const stale = scenario === 'stale';
    let step = 'Einwilligung';
    busy(true);
    results.replaceChildren();
    status('Acht Formularwege werden geprüft …');
    try {
      await consent.metaReady();
      const ads = consent.allowed('marketing'), revision = consent.metaRevision;
      if (current !== generation) return;
      if (stale) {
        if (readOnly || !ads || !revision) throw Error();
        // Confirm the original signed session so that a missing cookie cannot pass this case.
        const check = await fetch('/api/meta-consent/',{method:'GET',mode:'same-origin',referrerPolicy:'origin',
          credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
        if (check.status !== 200 || check.redirected) throw Error();
        const active = await check.json();
        if (active.ok !== true || active.version !== consent.version || active.revision !== revision ||
            active.marketing !== true || active.matching !== false || current !== generation ||
            revision !== consent.metaRevision || !consent.allowed('marketing')) throw Error();
      }
      if (readOnly && ads) return demonstrate(scenario,ads);
      if (ads && !revision) throw Error();
      const headers = {'Content-Type':'application/json'};
      if (ads) headers['X-SLS-Meta-Consent'] = stale ? crypto.randomUUID() : revision;
      if (stale && headers['X-SLS-Meta-Consent'] === revision) throw Error();
      const shouldAuthorize = ads && !stale;
      step = 'Verbindung';
      const response = await fetch('/api/meta-review/',{referrerPolicy:'origin',mode:'same-origin',method:'POST',headers,body:JSON.stringify({scenario:stale?'confirmed':scenario}),
        credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(10000)});
      step = 'HTTP ' + response.status;
      if (!response.ok) {
        step = await responseReason(response);
        throw Error();
      }
      step = 'Antwortformat';
      const data = await response.json();
      if (response.ok && shouldAuthorize !== data.authorized) step = 'Sitzung';
      if (current !== generation || revision !== consent.metaRevision || ads !== consent.allowed('marketing')) throw Error();
      if (!response.ok || !data.ok || data.pixel !== '1405430514770033' || shouldAuthorize !== data.authorized ||
          data.rows.length !== 8 || new Set(data.rows.map(row=>row.key)).size !== 8 ||
          data.rows.some(row=>!Object.hasOwn(forms,row.key))) throw Error();
      access('');
      const confirmed = stale || scenario === 'confirmed', expected = confirmed && shouldAuthorize, used = new Set();
      const passed = data.rows.filter(row=>check(row,confirmed,expected,used,window,stale)).length;
      const mode = stale ? 'Veraltete Einwilligung' : confirmed ? 'Bestätigt' : 'Abgelehnt';
      status(mode + ' · ' + passed + ' von 8 Prüfungen bestanden',passed !== 8);
    } catch {
      if (current === generation) {
        results.replaceChildren();
        if (stale || !['Verbindung'].includes(step) && !step.startsWith('HTTP 403 · ohne Dienstkennung')) {
          get('access').textContent='Serverprüfung fehlgeschlagen · '+step;
          return status('Kein Ergebnis. Bitte Einwilligung und Verbindung prüfen.',true);
        }
        access(step);
        try { demonstrate(scenario,consent.allowed('marketing')); }
        catch { status('Prüfung nicht möglich. Bitte laden Sie die Seite neu.',true); }
      }
    } finally { if (current === generation) busy(false); }
  }
  buttons.forEach(button=>button.addEventListener('click',()=>run(button.id)));
  window.addEventListener('sls:consent-change',ready);
  document.addEventListener('DOMContentLoaded',ready,{once:true});
})();
