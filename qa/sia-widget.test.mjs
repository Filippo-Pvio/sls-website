import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const code = await readFile(new URL('../assets/sia-widget.js', import.meta.url), 'utf8');

async function fixture(withViewport = true, mobile = true, sources = [], reply = null, dialogue = false, property = false) {
  function element() {
    const listeners = new Map(), properties = new Map(), priorities = new Map(), attributes = new Map();
    return {
      listeners, properties, attributes, classList: { add() {}, toggle() {} }, focusCalls: [], value: '', scrollTop: 0,
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      emit(type, event = {}) { listeners.get(type)?.forEach(fn => fn(event)); },
      setAttribute(name, value) { attributes.set(name, value); },
      removeAttribute(name) { attributes.delete(name); },
      toggleAttribute(name, enabled) { if (enabled) attributes.set(name, ''); else attributes.delete(name); },
      children: [],
      append(child) { this.children.push(child); },
      replaceChildren(...children) { this.children = children; },
      focus(options) { this.focusCalls.push(options); },
      style: {
        setProperty(name, value, priority = '') { properties.set(name, value); priorities.set(name, priority); },
        getPropertyValue(name) { return properties.get(name) ?? ''; },
        getPropertyPriority(name) { return priorities.get(name) ?? ''; },
        removeProperty(name) { properties.delete(name); priorities.delete(name); },
      },
      showModal() { this.open = true; },
      close() { this.open = false; this.emit('close'); },
    };
  }
  const nodes = new Map(), suggestions = [element(), element(), element(), element(), element()];
  const get = selector => { if (!nodes.has(selector)) nodes.set(selector, element()); return nodes.get(selector); };
  const root = { innerHTML: '', querySelector: get, querySelectorAll: () => suggestions };
  const frames = new Map(), scrollCalls = [], requests = []; let id = 0;
  const body = Object.assign(element(), { append() {} });
  const viewport = Object.assign(element(), { height: 780, offsetTop: 0 });
  const window = Object.assign(element(), {
    innerHeight: 780, scrollX: 0, scrollY: 1250,
    setTimeout: () => 1, clearTimeout() {},setInterval:()=>1,clearInterval(){},
    matchMedia: () => ({ matches: mobile }),
    scrollTo(options) { scrollCalls.push(options); },
    visualViewport: withViewport ? viewport : undefined,
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  await runInNewContext(code, {
    window,location:{pathname:property?'/immobilien/123/':'/kontakt/'},
    document: { title:'SLS Test',querySelector: selector => property&&selector==='#pp-server-data'?{textContent:JSON.stringify({status:200,property:{id:123,title:'Testobjekt'}})}:null, createElement: tag => tag === 'sls-sia' ? ({ attachShadow: () => root }) : element(), body },
    fetch: async (url, options) => { if(options?.body) requests.push(JSON.parse(options.body)); return { ok: url === '/api/sia-config' || !reply?.code, status: reply?.status || (reply?.code ? 429 : 200), json: async () => url === '/api/sia-config' ? { enabled: true, dailyLimit: 10, dialogueEnabled: dialogue } : reply || { provider: 'OpenAI', answer: 'Antwort', sources } }; },
    AbortController, setTimeout, clearTimeout,
  });
  return { get, root, body, scrollCalls, requests, suggestions, viewport, window, frames, flush() { for (const [key, fn] of frames) { frames.delete(key); fn(); } } };
}

test('opening SIA never focuses the input; closing restores the launcher without scrolling', async () => {
  const f = await fixture();
  f.get('.launch').emit('click');
  assert.equal(f.get('dialog').open, true);
  assert.equal(f.get('textarea').focusCalls.length, 0);
  assert.equal(f.get('.close').focusCalls.at(-1).preventScroll, true);
  // The native dialog must also start on a non-input element, before the click handler continues.
  assert.match(f.root.innerHTML, /<button class="close"[^>]*autofocus/);
  f.get('.close').emit('click');
  assert.equal(f.get('dialog').open, false);
  assert.equal(f.get('.launch').attributes.get('aria-expanded'), 'false');
  assert.equal(f.get('.launch').focusCalls.at(-1).preventScroll, true);
});

test('keyboard opening, viewport panning and keyboard dismissal resize the dialog without scrolling its header', async () => {
  const f = await fixture(), dialog = f.get('dialog');
  f.get('.launch').emit('click');
  assert.equal(dialog.properties.get('--sia-viewport-height'), '780px');
  f.viewport.height = 410; f.viewport.offsetTop = 160; dialog.scrollTop = 100;
  f.viewport.emit('resize'); f.viewport.emit('scroll');
  assert.equal(f.frames.size, 1);
  f.flush();
  assert.equal(dialog.properties.get('--sia-viewport-height'), '410px');
  assert.equal(dialog.properties.get('--sia-viewport-top'), '160px');
  assert.equal(dialog.scrollTop, 0);
  f.viewport.height = 780; f.viewport.offsetTop = 0;
  dialog.emit('focusout'); f.viewport.emit('resize'); f.flush();
  assert.equal(dialog.properties.get('--sia-viewport-height'), '780px');
  assert.equal(dialog.properties.get('--sia-viewport-top'), '0px');
  f.viewport.emit('resize'); dialog.close();
  assert.equal(f.frames.size, 0);
  f.viewport.emit('resize'); f.window.emit('resize');
  assert.equal(f.frames.size, 0);
  f.get('.launch').emit('click');
  assert.equal(f.viewport.listeners.get('resize').size, 1);
});

test('viewport fallback supports resizing and suggestions prepare drafts without opening the keyboard', async () => {
  const f = await fixture(false);
  f.get('.launch').emit('click');
  f.window.innerHeight = 430; f.window.emit('resize'); f.flush();
  assert.equal(f.get('dialog').properties.get('--sia-viewport-height'), '430px');
  assert.equal(f.get('dialog').properties.get('--sia-viewport-top'), '0px');
  f.suggestions[0].emit('click');
  assert.match(f.get('textarea').value, /Verkauf/);
  assert.equal(f.get('textarea').focusCalls.length, 0);
  assert.match(f.get('.status').textContent, /vorbereitet/);
});


test('mobile dialog locks the background at its current scroll position and restores existing styles on close', async () => {
  const f = await fixture();
  f.body.style.setProperty('overflow', 'clip', 'important');
  f.body.style.setProperty('color', 'red');
  f.get('.launch').emit('click');
  assert.equal(f.body.properties.get('position'), 'fixed');
  assert.equal(f.body.properties.get('top'), '-1250px');
  f.root.activeElement = f.get('textarea');
  f.viewport.height = 360;
  f.get('dialog').emit('focusin'); f.viewport.emit('resize'); f.flush();
  assert.equal(f.get('dialog').attributes.has('data-keyboard-open'), true);
  assert.equal(f.get('dialog').attributes.has('data-compact'), true);
  assert.equal(f.body.properties.get('top'), '-1250px');
  f.get('dialog').close();
  assert.equal(f.body.properties.has('position'), false);
  assert.equal(f.body.properties.has('top'), false);
  assert.equal(f.body.properties.get('overflow'), 'clip');
  assert.equal(f.body.style.getPropertyPriority('overflow'), 'important');
  assert.equal(f.body.properties.get('color'), 'red');
  assert.equal(f.scrollCalls.at(-1).top, 1250);
  assert.equal(f.scrollCalls.at(-1).behavior, 'instant');
  f.root.activeElement = null; f.viewport.height = 780;
  f.get('.launch').emit('click');
  assert.equal(f.get('dialog').attributes.has('data-keyboard-open'), false);
  assert.equal(f.get('dialog').attributes.has('data-compact'), false);
});

test('desktop dialog does not change the page scroll position or body styles', async () => {
  const f = await fixture(true, false);
  f.get('.launch').emit('click');
  assert.equal(f.body.properties.size, 0);
  f.get('dialog').close();
  assert.equal(f.scrollCalls.length, 0);
});


test('an arriving answer keeps keyboard focus and a follow-up draft intact', async () => {
  const f = await fixture();
  f.get('.launch').emit('click');
  f.get('textarea').value = 'Was kostet der Verkauf?';
  const submit = [...f.get('form').listeners.get('submit')][0];
  const response = submit({ preventDefault() {} });
  f.root.activeElement = f.get('textarea');
  f.get('textarea').value = 'Und welche Unterlagen brauche ich?';
  await response;
  assert.equal(f.get('.answer').textContent, 'Antwort');
  assert.equal(f.get('.result').focusCalls.length, 0);
  assert.equal(f.get('textarea').value, 'Und welche Unterlagen brauche ich?');
});

test('information view preserves the draft and answer scroll, then restores focus without opening the keyboard', async () => {
  const f = await fixture();
  f.get('.launch').emit('click');
  f.get('textarea').value = 'Meine noch nicht abgesendete Frage';
  f.get('.content').scrollTop = 180;
  f.get('.notes-open').emit('click');
  assert.equal(f.get('.notes').hidden, false);
  assert.equal(f.get('.content').hidden, true);
  assert.equal(f.get('form').hidden, true);
  assert.equal(f.get('.notes-open').attributes.get('aria-expanded'), 'true');
  assert.equal(f.get('#sia-notes-title').focusCalls.at(-1).preventScroll, true);
  f.get('.notes-back').emit('click');
  assert.equal(f.get('textarea').value, 'Meine noch nicht abgesendete Frage');
  assert.equal(f.get('.content').scrollTop, 180);
  assert.equal(f.get('.content').hidden, false);
  assert.equal(f.get('form').hidden, false);
  assert.equal(f.get('.notes').hidden, true);
  assert.equal(f.get('.notes-open').focusCalls.at(-1).preventScroll, true);
  assert.equal(f.get('textarea').focusCalls.length, 0);
  f.get('.notes-open').emit('click');
  f.get('.close').emit('click');
  f.get('.launch').emit('click');
  assert.equal(f.get('.notes').hidden, true);
  assert.equal(f.get('textarea').value, 'Meine noch nicht abgesendete Frage');
});

test('all five suggestion actions prepare distinct questions without sending a request', async () => {
  const f = await fixture();
  const drafts = [];
  for (const button of f.suggestions) { button.emit('click'); drafts.push(f.get('textarea').value); }
  assert.equal(new Set(drafts).size, 5);
  assert.match(drafts[1], /Wert/);
  assert.match(drafts[2], /Immobilienkauf/);
  assert.match(drafts[3], /Finanzierung/);
  assert.equal(drafts[4], 'Was zeichnet SLS Immobilienpartner aus?');
  assert.equal(f.get('.send').disabled, undefined);
});


test('source view stays in SIA and preserves answer, draft, scroll and focus on return', async () => {
  const f = await fixture(true, true, [{number: 1, title: 'Bewertung', text: '<script>kein HTML</script> Echte Grundlage', snapshotDate: '2026-10-02', url: '/quellen/valuation-costs.html'}]);
  f.get('.launch').emit('click');
  f.get('textarea').value = 'Wie bewertet ihr?';
  await [...f.get('form').listeners.get('submit')][0]({preventDefault() {}});
  const button = f.get('.source-list').children[0].children[0];
  assert.equal(button.href, undefined);
  f.get('textarea').value = 'Mein Entwurf'; f.get('.content').scrollTop = 240;
  button.emit('click');
  assert.equal(f.get('.source-view').hidden, false);
  assert.equal(f.get('.content').hidden, true);
  assert.equal(f.get('form').hidden, true);
  assert.equal(f.get('.source-text').textContent, '<script>kein HTML</script> Echte Grundlage');
  assert.equal(f.get('.source-meta').textContent, 'Stand der Grundlage: 2026-10-02');
  f.get('.source-back').emit('click');
  assert.equal(f.get('.source-view').hidden, true);
  assert.equal(f.get('.content').scrollTop, 240);
  assert.equal(f.get('textarea').value, 'Mein Entwurf');
  assert.equal(f.get('.answer').textContent, 'Antwort');
  assert.equal(button.focusCalls.at(-1).preventScroll, true);
  button.emit('click'); f.get('.close').emit('click'); f.get('.launch').emit('click');
  assert.equal(f.get('.source-view').hidden, true);
  assert.equal(f.get('.content').hidden, false);
});


test('close focus indicator distinguishes keyboard navigation from pointer input', async () => {
 const f = await fixture(); const dialog = f.get('dialog');
 f.get('.launch').emit('click');
 assert.equal(dialog.attributes.has('data-keyboard-navigation'), false);
 dialog.emit('keydown', {key:'Tab'});
 assert.equal(dialog.attributes.has('data-keyboard-navigation'), true);
 dialog.emit('pointerdown');
 assert.equal(dialog.attributes.has('data-keyboard-navigation'), false);
});

test('clarification accepts a short answer, carries context, and resets without touching quota',async()=>{
 const reply={provider:'OpenAI',kind:'clarification',answer:'Geht es um einen Kauf?',sources:[],quota:{remaining:10}};
 const f=await fixture(true,true,[],reply,true), submit=()=>[...f.get('form').listeners.get('submit')][0]({preventDefault(){}});
 f.get('textarea').value='Ich brauche Unterstützung'; await submit();
 assert.deepEqual(f.requests[0].history,[]);assert.match(f.get('.status').textContent,/zählt nicht/);assert.equal(f.get('form label').textContent,'Ihre Antwort an SIA');
 Object.assign(reply,{kind:'answer',answer:'Eine hilfreiche Einordnung.',quota:{remaining:9}});
 f.get('textarea').value='Ja';await submit();assert.equal(f.requests[1].question,'Ja');assert.equal(f.requests[1].history.length,2);assert.equal(f.requests[1].history[1].content,'Geht es um einen Kauf?');
 assert.equal(f.get('.conversation').hidden,false);
 f.get('.conversation-reset').emit('click');assert.equal(f.get('.conversation').hidden,true);assert.match(f.get('.status').textContent,/Tageskontingent bleibt unverändert/);
 f.get('textarea').value='Was ist ein Grundbuch?';await submit();assert.deepEqual(f.requests[2].history,[]);
});
test('inline citations open their source inside SIA without navigation',async()=>{
 const source={number:1,title:'Eine geprüfte Quelle',text:'Quellenhinweis'}, f=await fixture(true,true,[],{provider:'OpenAI',answer:'Erklärung [1]',sources:[source],citations:[{number:1,start:10,end:13}]},true);
 f.get('textarea').value='Was bedeutet das?';await [...f.get('form').listeners.get('submit')][0]({preventDefault(){}});
 const button=f.get('.answer').children[1];assert.equal(button.textContent,'[1]');button.emit('click');assert.equal(f.get('.source-view').hidden,false);assert.equal(f.get('.source-text').textContent,'Quellenhinweis');
});
test('daily limit keeps unsent draft and remaining counter only appears near limit',async()=>{
 const blocked=await fixture(true,true,[],{code:'daily_limit'});blocked.get('textarea').value='Meine Frage';await [...blocked.get('form').listeners.get('submit')][0]({preventDefault(){}});assert.match(blocked.get('.status').textContent,/zehn Antworten/);assert.equal(blocked.get('textarea').value,'Meine Frage');
 for(const remaining of [7,3,1,0]) {const f=await fixture(true,true,[],{provider:'OpenAI',answer:'Antwort',sources:[],quota:{remaining}});f.get('textarea').value='Meine Frage';await [...f.get('form').listeners.get('submit')][0]({preventDefault(){}});if(remaining===7)assert.equal(f.get('.status').textContent,'Ihre Antwort ist da.');else if(!remaining)assert.match(f.get('.status').textContent,/Tageslimit/);else assert.match(f.get('.status').textContent,/Heute/);}
});

test('website company sources offer safe local profile/reference links and the approved Google profile',async()=>{
 const f=await fixture(true,true,[{number:1,title:'SLS',sourceType:'website',url:'/',relatedPages:['/team/','/referenzen/','javascript:alert(1)','//evil.example/'],references:['https://share.google/qbk6kf2K0Cemc8Zeq']}]);
 f.get('textarea').value='Wie seriös ist SLS?';await [...f.get('form').listeners.get('submit')][0]({preventDefault(){}});
 const links=f.get('.source-list').children[0].children.slice(1);
 assert.deepEqual(links.map(link=>link.href),['/','/team/','/referenzen/','https://share.google/qbk6kf2K0Cemc8Zeq']);
 assert.equal(links.at(-1).rel,'noopener noreferrer');assert.equal(links.at(-1).target,'_blank');
 const unsafe=await fixture(true,true,[{number:1,title:'Nicht freigegeben',sourceType:'website',url:'https://evil.example/',references:['javascript:alert(1)']}]);
 unsafe.get('textarea').value='Eine Frage';await [...unsafe.get('form').listeners.get('submit')][0]({preventDefault(){}});
 assert.equal(unsafe.get('.source-list').children[0].children.length,1);
});

test('updated Google profile links are accepted only on the supported Google hosts',async()=>{
 const f=await fixture(true,true,[{number:1,title:'SLS',sourceType:'website',url:'/',references:['https://share.google/NewGoogleProfile123']}]);
 f.get('textarea').value='Google Bewertungen';await [...f.get('form').listeners.get('submit')][0]({preventDefault(){}});
 assert.equal(f.get('.source-list').children[0].children.at(-1).href,'https://share.google/NewGoogleProfile123');
 const unsafe=await fixture(true,true,[{number:1,title:'SLS',sourceType:'website',url:'/',references:['https://share.google.evil.example/profile','https://www.google.com@evil.example/maps/']}]);
 unsafe.get('textarea').value='Google Bewertungen';await [...unsafe.get('form').listeners.get('submit')][0]({preventDefault(){}});
 assert.equal(unsafe.get('.source-list').children[0].children.length,2);
});

test('property technical and withdrawn notices are shown verbatim without becoming answers or changing quota',async()=>{
 for(const [status,code,error] of [[503,'PROPERTY_SERVICE_UNAVAILABLE','Die aktuellen Informationen kann ich momentan nicht abrufen. Diese Immobilie anfragen.'],[409,'PROPERTY_UNAVAILABLE','Diese Immobilie ist nicht mehr öffentlich verfügbar.']]){
  const reply={status,code,error};const f=await fixture(true,true,[],reply,true,true);
  f.get('.launch').emit('click');f.get('textarea').value='Was kostet diese Immobilie?';
  await [...f.get('form').listeners.get('submit')][0]({preventDefault(){}});
  assert.equal(f.requests[0].pageContext.type,'property');assert.equal(f.get('.status').textContent,error);
  assert.equal(f.get('.result').hidden,true);assert.equal(f.get('textarea').value,'Was kostet diese Immobilie?');
  assert.equal(f.get('.send').disabled,false);
 }
});
