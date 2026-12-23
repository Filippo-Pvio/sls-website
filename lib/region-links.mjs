import {escapeHtml} from './seo.mjs';

// Keep existing public URLs stable, including German umlauts and compound names.
export function regionSlug(value) {
  return String(value || '').toLowerCase().replaceAll('ü','ue').replaceAll('ä','ae').replaceAll('ö','oe')
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss')
    .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,105);
}
export function regionPath(city) {
  const slug=regionSlug(city);
  return slug ? '/regionen/'+slug+'/' : '';
}
export function cityAnchor(city, text, id='') {
  const path=regionPath(city);
  return path ? `<a${id?' id="'+escapeHtml(id)+'"':''} href="${path}" style="color:inherit;text-decoration:inherit;font:inherit" aria-label="Immobilien kaufen in ${escapeHtml(city)}">${escapeHtml(text)}</a>` : escapeHtml(text);
}
export function connectCity(html,city,catalog) {
  // Match the exact regional inventory, not the broader postcode-aware search.
  if(catalog.status!==200 || !regionPath(city) || catalog.items.filter(p=>p.city===city).length<3)return html;
  const label='aktuelle Immobilienangebote in '+city;
  return html.replace('Entdecken Sie '+escapeHtml(label)+'.',()=> 'Entdecken Sie '+cityAnchor(city,label)+'.');
}
