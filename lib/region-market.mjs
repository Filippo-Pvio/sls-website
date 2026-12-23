export const categories={
 haeuser:'Haus',wohnungen:'Wohnung',grundstuecke:'Grundstück',
 anlageobjekte:'Anlageobjekt',bueros:'Büro',stellplaetze:'Garage / Stellplatz',
 gastronomie:'Gastronomie / Hotel',industrie:'Halle / Industrie',einzelhandel:'Einzelhandel',
 spezialimmobilien:'Spezialimmobilie', 'wohnen-auf-zeit':'Wohnen auf Zeit'
}
export const labels={Haus:'Häuser',Wohnung:'Wohnungen',Grundstück:'Grundstücke',Anlageobjekt:'Anlageobjekte',
 Büro:'Büros','Garage / Stellplatz':'Garagen und Stellplätze','Halle / Industrie':'Hallen und Industrieimmobilien',
 'Gastronomie / Hotel':'Gastronomie und Hotels',Spezialimmobilie:'Spezialimmobilien'}

// Only explicit city-district pairs in published titles. Never infer from postcodes.
const districts=new Map(Object.entries({
 Solingen:['Wald'],Dorsten:['Deuten','Holsterhausen','Hervest','Wulfen','Rhade','Lembeck'],
 Dortmund:['Lichtendorf','Kirchhörde'],Düsseldorf:['Golzheim','Pempelfort'],
 Bochum:['Weitmar'],Hagen:['Boele'],Wuppertal:['Langerfeld','Heckinghausen'],
 Velbert:['Langenberg'],Neuss:['Furth'],Essen:['Bredeney','Schonnebeck'],
 Münster:['Wolbeck'],Niederkrüchten:['Overhetfeld'],Brüggen:['Bracht']
}))
export function district({city,title}){
 return districts.get(city)?.find(name=>new RegExp('(?:^|[^\\p{L}\\p{N}-])'+city+'-'+name+'(?=$|[\\s.,:;|!?()])','iu').test(title))
}
export function localPrices(items){
 const values=items.map(p=>p.price).filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b)
 const n=values.length
 if(n<3)return ''
 const median=Math.round((values[(n-1)>>1]+values[n>>1])/2)
 return 'Für '+n+' Angebote Ihrer Auswahl liegt der mittlere Angebotspreis (Median) bei '+median.toLocaleString('de-DE')+' €. '
}
