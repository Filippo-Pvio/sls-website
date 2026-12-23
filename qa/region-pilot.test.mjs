import test from 'node:test'
import assert from 'node:assert/strict'
import {pilotSlug,averageLine,localGuide,salesSection} from '../lib/region-pilot.mjs'
test('Scope limited to four city landing pages',()=>{
 for(const s of ['dorsten','essen','duesseldorf','recklinghausen']){
  assert.equal(pilotSlug('/regionen/'+s),s)
  assert.equal(pilotSlug('/regionen/'+s+'/wohnungen'),null)
  assert.match(localGuide(s,[]),/immobilienmakler-/)
 }
 assert.equal(pilotSlug('/regionen/bochum'),null)
})
test('Mean of individual asking prices per square metre',()=>{
 assert.match(averageLine('Haus',[2000,3000,7000]),/4\.000/)
 for(const v of [[1000,2000],[1000,0,5000],[1000,2000,Infinity]])assert.equal(averageLine('Wohnung',v),'')
 assert.equal(averageLine('Grundstück',[10,20,30]),'')
})
test('Public sales are distinct from offers and exclude different towns and contacts',()=>{
 const r={city:'Dorsten',zip:'46286',title:'Haus & Garten',image:'https://example.org/photo',id:'1',brokerName:'hidden-name',price:123456}
 const bad=[{...r,zip:'12345'},{...r,city:'Essen'},{...r,image:'http://example.org'}]
 assert.equal(salesSection('dorsten',bad,[]),'')
 assert.equal(salesSection('dorsten',[r],[{id:1}]),'')
 const s=salesSection('dorsten',[r,r,...[2,3,4].map(id=>({...r,id}))],[])
 assert.equal(s.match(/<article/g).length,3)
 assert.match(s,/Haus &amp; Garten/)
 assert.doesNotMatch(s,/hidden-name|123456|\/immobilie\//)
})
