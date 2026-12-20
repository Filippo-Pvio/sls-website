import {test,expect} from '@playwright/test';
import {readFileSync} from 'node:fs';

const origin='https://sls-fixture.invalid';
const error='Die aktuellen Informationen zu dieser Immobilie kann ich momentan leider nicht abrufen. Gerne hilft Ihnen unser zuständiger Immobilienpartner persönlich weiter. Nutzen Sie dazu einfach „Diese Immobilie anfragen“.';
test('property notices render and retry safely on desktop/mobile without real API or tracking traffic',async({page})=>{
 let mode='offline',requests=0;
 // Every route is intercepted; no real SLS, Propstack, Redis or marketing calls.
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  if(url.origin!==origin)return route.abort();
  if(path==='/immobilie/fixture-123/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fixture</title><main><h1>Testimmobilie</h1><button>Diese Immobilie anfragen</button></main><script type="application/json" id="pp-server-data">{"status":200,"property":{"id":"123","title":"Testimmobilie"}}</script><script src="/assets/sia-widget.js" defer></script>'});
  if(path==='/api/sia-config')return route.fulfill({json:{enabled:true,dailyLimit:10,dialogueEnabled:true}});
  if(path==='/api/sia-ask'){
   requests++;
   expect(route.request().postDataJSON().pageContext).toEqual({type:'property',propertyId:'123'});
   if(mode==='offline')return route.fulfill({status:503,json:{code:'PROPERTY_SERVICE_UNAVAILABLE',error}});
   if(mode==='withdrawn')return route.fulfill({status:409,json:{code:'PROPERTY_UNAVAILABLE',error:'Diese Immobilie ist nicht mehr öffentlich verfügbar.'}});
   return route.fulfill({json:{provider:'Wissensbasis von SLS Immobilienpartner',reason:'property_context',answer:'Der Kaufpreis dieser Immobilie beträgt 150.000 €.',sources:[],quota:{remaining:9}}});
  }
  if(/^\/assets\/sia-(widget|button)\.(js|css)$/.test(path))return route.fulfill({contentType:path.endsWith('.js')?'application/javascript':'text/css',body:readFileSync(new URL('..'+path,import.meta.url),'utf8')});
  return route.abort();
 });
 await page.goto(origin+'/immobilie/fixture-123/');
 const root=page.locator('sls-sia'),field=root.locator('textarea'),send=root.locator('.send'),status=root.locator('.status');
 await root.locator('.launch').click();await field.fill('Was ist der Kaufpreis?');await send.click();
 await expect(status).toHaveText(error);
 await expect(field).toHaveValue('Was ist der Kaufpreis?');
 await expect(root.locator('.result')).toBeHidden();
 mode='withdrawn';await send.click();await expect(status).toHaveText('Diese Immobilie ist nicht mehr öffentlich verfügbar.');
 mode='active';await send.click();await expect(root.locator('.answer')).toContainText('150.000');
 await expect(field).toHaveValue('');expect(requests).toBe(3);
 expect(await root.locator('dialog').evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1)).toBe(true);
 await root.locator('.close').click();await expect(root.locator('dialog')).toBeHidden();
});
