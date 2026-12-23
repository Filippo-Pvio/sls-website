import {escapeHtml} from './seo.mjs'
import {regionPath} from './region-links.mjs'

const maxPrice=n=>p=>p.price>0&&p.price<=n
const feature=name=>p=>p.featuresPublic?.includes(name)
const rules=[
 ['haeuser-mit-garten','Häuser mit Garten','Haus',feature('Garten'),'Fragen Sie, ob der Garten allein genutzt wird oder ob sich mehrere Parteien die Fläche teilen.'],
 ['einfamilienhaeuser','Einfamilienhäuser','Haus',p=>p.subtype==='Einfamilienhaus','Prüfen Sie neben dem Grundriss auch die Dämmung und den Zustand der Heizung.'],
 ['zweifamilienhaeuser','Zweifamilienhäuser','Haus',p=>p.subtype==='Zweifamilienhaus','Klären Sie, wie die beiden Wohnungen erschlossen sind und ob es getrennte Zähler gibt.'],
 ['mehrfamilienhaeuser','Mehrfamilienhäuser',null,p=>['Haus','Anlageobjekt'].includes(p.type)&&p.subtype==='Mehrfamilienhaus','Vergleichen Sie die tatsächlichen Mieteinnahmen und die anstehenden Investitionen.'],
 ['haeuser-bis-500000-euro','Häuser bis 500.000 €','Haus',maxPrice(500000),'Die Preisgrenze gilt für den Angebotspreis. Planen Sie Kaufnebenkosten und mögliche Modernisierungen zusätzlich ein.'],
 ['wohnungen-mit-balkon','Wohnungen mit Balkon','Wohnung',feature('Balkon'),'Vergleichen Sie die Ausrichtung und die nutzbare Tiefe des Balkons.'],
 ['wohnungen-mit-terrasse','Wohnungen mit Terrasse','Wohnung',feature('Terrasse'),'Erkundigen Sie sich nach der Abgrenzung zur Gemeinschaftsfläche und der Pflege der Terrasse.'],
 ['wohnungen-mit-garage','Wohnungen mit Garage','Wohnung',feature('Garage'),'Prüfen Sie, ob die Garage im Angebotspreis enthalten ist.'],
 ['3-zimmer-wohnungen','3-Zimmer-Wohnungen','Wohnung',p=>p.rooms===3,'Die Auswahl enthält genau drei Zimmer. Vergleichen Sie im Grundriss, ob das dritte Zimmer als Schlaf- oder Arbeitszimmer geeignet ist.'],
 ['2-zimmer-wohnungen','2-Zimmer-Wohnungen','Wohnung',p=>p.rooms===2,'Die Auswahl enthält genau zwei Zimmer. Prüfen Sie beim Vergleich, wie viel Wohnfläche auf Flur und Nebenräume entfällt.'],
 ['wohnungen-bis-200000-euro','Wohnungen bis 200.000 €','Wohnung',maxPrice(200000),'Die Preisgrenze gilt für den Angebotspreis. Berücksichtigen Sie auch Hausgeld und geplante Sonderumlagen.']
]
export function searches(pool){
 const groups=[]
 for(const [key,label,type,test,tip] of rules){
  const base=type?pool.filter(p=>p.type===type):pool
  const items=base.filter(test)
  if(items.length<3||items.length===base.length)continue
  if(!type&&new Set(items.map(p=>p.type)).size===1&&items.length===pool.filter(p=>p.type===items[0].type).length)continue
  const ids=new Set(items.map(p=>p.id))
  if(groups.some(g=>g.ids.size===ids.size&&items.every(p=>g.ids.has(p.id))))continue
  groups.push({key,label,type,tip,ids,test:p=>(!type||p.type===type)&&test(p)})
 }
 return groups
}
export function searchLinks(city,groups){
 if(!groups.length)return ''
 return '<nav aria-label="Gezielte Immobiliensuche">'+groups.map(g=>`<a href="${regionPath(city)}${g.key}/">${escapeHtml(g.label)} · ${g.ids.size}</a>`).join('')+'</nav>'
}
export function answer(city,selection,items){
 const prices=items.map(p=>p.price).filter(n=>Number.isFinite(n)&&n>0)
 const euro=n=>Math.round(n).toLocaleString('de-DE')+' €'
 const subject=selection?.label||'Immobilien'
 const question=`Wie viele Angebote gibt es für ${subject} in ${city}?`
 const count=items.length
 const range=prices.length>=3?` Die angegebenen Kaufpreise reichen von ${euro(Math.min(...prices))} bis ${euro(Math.max(...prices))}.`:''
 const text=`${selection?'In dieser Auswahl finden Sie':'SLS bietet'} aktuell ${count} ${count===1?'Immobilie':'Immobilien'} zum Kauf in ${city}${selection?'':' an'}.`+range+(selection?' '+selection.tip:'')
 return {html:`<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(text)}</p></details>`,
  data:{'@type':'Question',name:question,acceptedAnswer:{'@type':'Answer',text}}}
}
