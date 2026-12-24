import {connectCity} from '../lib/region-links.mjs';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {publicCatalogResult} from './propstack-properties.js';
import {publicReferenceCatalogResult} from './propstack-sold-references.js';
import {matchesMarketCity} from '../assets/market-city-match.mjs';
import {propertyCardHtml} from '../assets/property-card.mjs';
import {referenceCardHtml} from '../assets/reference-seo.mjs';
import {prepareSiteSeo} from '../lib/site-seo.mjs';
import {prepareConsentHtml} from '../lib/consent-html.mjs';
import {robotsFor} from '../lib/seo.mjs';
const cities=[...JSON.parse(readFileSync(new URL('../content/marktgebiete/cities.json',import.meta.url),'utf8')),...JSON.parse(readFileSync(new URL('../content/seo/restored-cities.json',import.meta.url),'utf8'))];
export default async function handler(req,res){
 res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','private, no-store');
 if(!['GET','HEAD'].includes(req.method)){res.setHeader('Allow','GET, HEAD');return res.status(405).end();}
 const pathname=new URL(req.url,'https://sls.de').pathname;
 const city=cities.find(city=>city.url===pathname||city.url===`/${req.query?.city}/`);
 if(!city){res.setHeader('X-Robots-Tag',robotsFor(req,{status:404}));return res.status(404).end('Marktgebiet nicht gefunden');}
 let html=prepareSiteSeo(readFileSync(join(process.cwd(),city.url,'index.html'),'utf8'),city.url);
 const [active,references]=await Promise.all([publicCatalogResult(),publicReferenceCatalogResult()]);
 html=connectCity(html,city.city,active);
 html=ownerPilot(html,city.url);
 for(const [kind,result,selector,size] of [['active',active,'data-city-active',3],['references',references,'data-city-references',2]]){
  const selected=result.items.filter(item=>matchesMarketCity(item,city.city)).slice(0,size);
  const cards=selected.map(item=>kind==='active'?propertyCardHtml(item,{heading:'h3'}):referenceCardHtml(item)).join('');
  const message=result.status!==200?'Die Immobilien können gerade nicht geladen werden.':selected.length?'':kind==='active'?`Derzeit sind keine aktuellen Angebote in ${city.city} verfügbar.`:`Derzeit sind keine öffentlichen Referenzen in ${city.city} verfügbar.`;
  html=html.replace(new RegExp(`(<div\\b[^>]*\\b${selector}[^>]*>)[\\s\\S]*?<\\/div>`),(_,open)=>open+cards+'</div>')
   .replace(new RegExp(`(<p\\b[^>]*data-city-status="${kind}"[^>]*>)[\\s\\S]*?<\\/p>`),(_,open)=>open+message+'</p>');
 }
 html=html.replace(/<noscript><p>Aktivieren Sie JavaScript,[\s\S]*?<\/p><\/noscript>/g,'');
 const robots=robotsFor(req);
 html=html.replace(/<meta name="robots" content="[^"]*">/,()=>`<meta name="robots" content="${robots}">`);
 res.setHeader('X-Robots-Tag',robots);return res.status(200).end(req.method==='HEAD'?'':prepareConsentHtml(html));
}

function ownerPilot(html, path) {
 const house = path === '/immobilienmakler-dorsten/';
 if (!house && path !== '/immobilienmakler-recklinghausen/') return html;
 const title = house ? 'Haus verkaufen<br>in Dorsten' : 'Wohnung verkaufen<br>in Recklinghausen';
 const intro = house
  ? 'Sie überlegen, das Elternhaus zu verkaufen? Klären Sie zuerst, wann es frei wird und welche Arbeiten vor dem Verkauf sinnvoll sind.'
  : 'Sie möchten Ihre Eigentumswohnung verkaufen? Ob sie vermietet ist oder frei übergeben wird, beeinflusst die Preisfindung und die Auswahl der Käufer.';
 const price = house
  ? 'Bei einem Haus in Holsterhausen oder auf der Hardt prüfen wir neben der Wohnfläche auch den Grundstückszuschnitt und den Zustand von Dach und Heizung. Gemeinsam legen wir einen Angebotspreis fest.'
  : 'Bei einer Wohnung in Suderwich oder nahe der Altstadt betrachten wir Etage, Aufzug und Balkon. Auch das Hausgeld und geplante Arbeiten am Gebäude fließen in die Einschätzung ein.';
 const docs = house
  ? 'Grundrisse, Wohnflächenberechnung und Rechnungen über Modernisierungen helfen uns, das Haus im Exposé genau zu beschreiben.'
  : 'Halten Sie möglichst die Teilungserklärung, den Wirtschaftsplan und die letzten Versammlungsprotokolle bereit. So können wir Fragen zu Rücklagen und geplanten Maßnahmen beantworten.';
 const link = (url, label) => '<a class="text-link" href="'+url+'">'+label+'</a>';
 return html.replace(/<section [^>]*id="verkauf"[^>]*>[\s\S]*?<\/section>/, section => section
  .replace(/<h2>Ihr Verkauf\.[\s\S]*?<\/p>/, '<h2>'+title+'</h2><p>'+intro+'</p>'+link('/verkaufscheck/', 'Verkaufscheck starten')+'<br>')
  .replace(/<h3>Vorhaben und Preis klären<\/h3><p>.*?<\/p>/, '<h3>Den Angebotspreis ermitteln</h3><p>'+price+'</p>'+link('/immobilienbewertung/', 'Immobilienwert einschätzen'))
  .replace(/<h3>Den Auftritt vorbereiten<\/h3><p>.*?<\/p>/, '<h3>Unterlagen zusammenstellen</h3><p>'+docs+'</p>'+link(house ? '/erbimmobilie-verkaufen-2026/' : '/immobilienverkauf-unterlagen-2026/', house ? 'Ratgeber zum geerbten Haus' : 'Zur Unterlagenliste'))
  .replace(/<h3>Interessenten begleiten<\/h3><p>.*?<\/p>/, '<h3>Wer sucht eine Immobilie wie Ihre?</h3><p>Der Käuferfinder vergleicht Ihre Angaben mit gespeicherten Suchprofilen. Ob aktuell Interesse besteht und die Finanzierung steht, klären wir im persönlichen Austausch.</p>'+link('/kaeuferfinder/', 'Passende Suchprofile finden'))
  .replace('ab.</p></div></li>', 'ab.</p>'+link('#kontakt', 'Verkauf persönlich besprechen')+'</div></li>')
 );
}
