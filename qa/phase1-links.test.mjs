import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {connectCity,regionPath,cityAnchor} from '../lib/region-links.mjs';
import {renderPropertyPage} from '../lib/property-page.mjs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const item={city:'Dorsten',reference:'SLS 42',title:'Haus mit Garten',type:'Haus',id:'42',price:390000};
const html=read('immobilienmakler-dorsten/index.html');
const catalog={status:200,items:[item,item,item]};
test('market page retains the full search and links unchanged prose once',()=>{
 const linked=connectCity(html,'Dorsten',catalog);
 assert.equal(linked.split('href="/regionen/dorsten/"').length,2);
 assert.ok(linked.includes('href="/immobilien/?city=Dorsten&amp;marketCity=1"'));
 assert.equal(linked.replace(/<a href="\/regionen\/dorsten\/"[^>]*>([^<]*)<\/a>/,'$1'),html);
 assert.equal(connectCity(linked,'Dorsten',catalog),linked);
});
test('no regional shortcut for incomplete, different or unavailable inventory',()=>{
 for(const data of [{...catalog,status:503},{...catalog,items:[item,item,{...item,city:'Wulfen'}]},{status:200,items:[]}])
   assert.equal(connectCity(html,'Dorsten',data),html);
});
test('regional slugs match German names and cannot inject attributes',()=>{
 for(const [name,path] of [['Düsseldorf','duesseldorf'],['Fröndenberg/Ruhr','froendenberg-ruhr'],['Mülheim an der Ruhr','muelheim-an-der-ruhr'],['Brüggen-Bracht','brueggen-bracht']])
   assert.equal(regionPath(name),'/regionen/'+path+'/');
 assert.equal(regionPath('..'),'');
 assert.doesNotMatch(cityAnchor('A" onclick="bad','<img>'),/" onclick=|<img>/);
});
test('public detail contains town relationship, normal back link and safe text',()=>{
 const template=read('immobilien/index.html');
 const result=renderPropertyPage(template,{status:200,body:{items:[item]}});
 const body=result.html||result;
 assert.ok(body.includes('id="pp-region-link" href="/regionen/dorsten/"'));
 assert.ok(body.includes('href="/immobilien/"'));
 assert.ok(body.includes('https://sls.de/regionen/dorsten/'));
 for(const status of [404,410,502,503]){
   const page=renderPropertyPage(template,{status,body:{items:[item]}});
   assert.ok(!(page.html||page).includes('pp-region-link'));
 }
});
