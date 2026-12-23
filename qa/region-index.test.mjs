import test from 'node:test'
import assert from 'node:assert/strict'
import {neutralQuery} from '../lib/region-index.mjs'
test('regional canonical URLs for attribution only',()=>{
  for(const s of ['','utm_source=google&gclid=1','fbclid=x&_vercel_share=y','utm_campaign=a&utm_campaign=b'])
    assert.equal(neutralQuery(new URLSearchParams(s)),true,s)
  for(const key of ['art','preis','zimmer','flaeche','seite','extra'])
    assert.equal(neutralQuery(new URLSearchParams('utm_source=x&'+key+'=1')),false,key)
})
