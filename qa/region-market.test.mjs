import test from 'node:test'
import assert from 'node:assert/strict'
import {categories,district,localPrices} from '../lib/region-market.mjs'
import {propertyTypes} from '../lib/property-taxonomy.mjs'
test('Each public type has one route',()=>{
 assert.deepEqual(Object.values(categories).sort(),Object.values(propertyTypes).sort())
})
test('District must match city and full public title token',()=>{
 const name=title=>district({city:'Dorsten',title})
 assert.equal(name('Penthouse in Dorsten-Deuten'),'Deuten')
 for(const title of ['Deuten','Essen-Deuten','Dorsten-Deutenweg','Dorsten-Deuten-West','46286'])assert.equal(name(title),undefined)
})
test('Median requires three valid prices',()=>{
 const prices=(...values)=>localPrices(values.map(price=>({price})))
 assert.equal(prices(1,2,null,0,-1),'')
 assert.match(prices(300000,100000,500000),/300\.000/)
 assert.match(prices(500000,200000,100000,300000),/250\.000/)
})
