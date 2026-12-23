import {matchesMarketCity} from '../assets/market-city-match.mjs'
import {referenceCardHtml} from '../assets/reference-seo.mjs'
import {objectPath} from '../assets/property-seo.mjs'
import {escapeHtml as esc} from './seo.mjs'
import {district} from './region-market.mjs'

const cities = new Map([
 ['dorsten',['Dorsten','Welche Grundstücke kommen für mein Bauvorhaben infrage?',
 'Vergleichen Sie die Grundstücksgröße mit der nutzbaren Fläche. Fragen Sie vor der Besichtigung nach Zufahrt, Erschließung und den vorliegenden Bauunterlagen.','grundstuecke','Grundstücke']],
 ['recklinghausen',['Recklinghausen','Wie vergleiche ich die monatlichen Kosten zweier Wohnungen?',
 'Lassen Sie sich für beide Wohnungen den Wirtschaftsplan und die letzte Jahresabrechnung zeigen. Vergleichen Sie neben dem Hausgeld auch die Rücklagen und geplante Arbeiten am Gebäude.','wohnungen','Wohnungen']],
 ['essen',['Essen','Worauf kommt es bei einer vermieteten Wohnung an?',
 'Vergleichen Sie die tatsächliche Jahreskaltmiete mit dem Kaufpreis. Fragen Sie auch nach Leerstand, laufenden Instandhaltungskosten und dem Anteil des Hausgelds, den Sie selbst tragen.','wohnungen','Wohnungen']],
 ['duesseldorf',['Düsseldorf','Wie vergleiche ich Wohnungen mit und ohne Stellplatz?',
 'Prüfen Sie im Exposé, ob der Stellplatz im Preis enthalten ist oder separat erworben werden muss. Vergleichen Sie den Gesamtpreis und die monatlichen Kosten für Wohnung und Stellplatz.','wohnungen','Wohnungen']]
])
const locationTips={
 dorsten:'Wenn Sie zwischen der Innenstadt, Lembeck und Rhade wählen, vergleichen Sie vor der Besichtigung die Wege zur Arbeit und zu den Orten, die Sie regelmäßig besuchen.',
 recklinghausen:'Vergleichen Sie bei einer Wohnung nahe der Altstadt und einem Haus in Suderwich auch die laufenden Kosten für Stellplatz, Heizung und Instandhaltung.',
 essen:'Wer in Heisingen oder Werden sucht, kann den Suchradius für die Besichtigung nach der Fahrtzeit zur Arbeit eingrenzen. Prüfen Sie die Verbindung zu Ihrer üblichen Abfahrtszeit.',
 duesseldorf:'Wenn Sie Bilk, Hamm oder Volmerswerth in Betracht ziehen, prüfen Sie bei der Besichtigung auch den Fußweg zur Haltestelle und die Stellplatzsituation am Abend.'
}
export function pilotSlug(path){
 const slug=/^\/regionen\/([a-z-]+)$/.exec(path)?.[1]
 return cities.has(slug)?slug:null
}
export function averageLine(type,values){
 if(!['Haus','Wohnung'].includes(type)||values.length<3||values.some(n=>!Number.isFinite(n)||n<=0))return ''
 const mean=Math.round(values.reduce((a,b)=>a+b,0)/values.length)
 return '<br>Durchschnitt pro m² '+mean.toLocaleString('de-DE')+' €'
}
export function localGuide(slug,items){
 const [city,question,answer,category,label]=cities.get(slug)
 const links=new Map()
 for(const p of items){
  const area=district(p)
  if(area&&!links.has(area))links.set(area,`<a href="${esc(objectPath(p))}">${esc(area)}</a>`)
 }
 const places=links.size?`<p>Beispiele aus den Exposés in ${city}: ${[...links.values()].join(' · ')}</p>`:''
 const type=category==='wohnungen'?'Wohnung':'Grundstück'
 const more=items.some(p=>p.type===type)?` <a href="/regionen/${slug}/${category}/">${label} in ${city} ansehen</a>`:''
 return `<p>${locationTips[slug]} <a href="/immobilienmakler-${slug==="duesseldorf"?"dusseldorf":slug}/">Mehr über ${city}</a></p>`+places+`<details><summary>${question}</summary><p>${answer}${more}</p></details>`
}
export function salesSection(slug,items,active){
 const city=cities.get(slug)[0]
 const seen=new Set(active.map(p=>String(p.id)))
 const cards=[]
 for(const item of items){
  const id=String(item?.id)
  if(!/^\d+$/.test(id)||seen.has(id)||!item.title||!/^https:\/\//.test(item.image)||!matchesMarketCity(item,city))continue
  seen.add(id)
  cards.push(referenceCardHtml({id,title:item.title,city,image:item.image}))
  if(cards.length===3)break
 }
 if(!cards.length)return ''
 return `<section id="vermittelt" class="references-page"><h2>Erfolgreich vermittelt in ${city}</h2><p>Diese Immobilien sind bereits verkauft. Ihre Verkaufspreise fließen nicht in die Übersicht der aktuellen Angebote ein.</p><div class="references-grid">${cards.join('')}</div><nav><a href="/referenzen/">Weitere Verkaufsreferenzen ansehen</a></nav></section>`
}
