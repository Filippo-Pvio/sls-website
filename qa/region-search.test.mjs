import test from 'node:test'
import assert from 'node:assert/strict'
import {searches,searchLinks,answer} from '../lib/region-search.mjs'
const pool=[2,3,3,3,3.5].map((rooms,id)=>({type:'Wohnung',id,rooms,price:100000+id*60000}))
test('exact rooms, three minimum and no category duplicates',()=>{
 const groups=searches(pool)
 assert.deepEqual(groups.map(g=>g.key),['3-zimmer-wohnungen'])
 assert.deepEqual([...groups[0].ids],[1,2,3])
 assert.equal(searches(pool.slice(0,3)).length,0)
 assert.equal(searches(pool.slice(1,4)).length,0)
 assert.match(searchLinks('Düsseldorf',groups),/duesseldorf\/3-zimmer-wohnungen\//)
})
test('No keywords from titles, no duplicate page for same selection',()=>{
 const a=pool.map(p=>({...p,title:'Garten',featuresPublic:p.rooms===3?['Balkon']:[]}))
 assert.equal(searches(a).length,1)
 assert.equal(searches(a.map(p=>({...p,type:'Haus',price:null}))).length,0)
})
test('Known positive prices only, upper bound included',()=>{
 const a=[0,125000,150000,200000,200001,null].map((price,id)=>({price,id,type:'Wohnung'}))
 const [g]=searches(a)
 assert.deepEqual([...g.ids],[1,2,3])
 const result=answer('Essen',g,a.filter(g.test))
 assert.ok(result.html.includes(result.data.acceptedAnswer.text))
 assert.match(result.html,/125\.000 € bis 200\.000 €/)
})
