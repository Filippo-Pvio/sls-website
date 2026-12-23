import test from 'node:test'
import assert from 'node:assert/strict'
import {pilotEnabled} from '../lib/region-release.mjs'
test('four-city production opt-in is separate from preview and existing regions',()=>{
 for(const VERCEL_ENV of ['production','preview','development']){
  for(const SLS_REGIONS_RELEASE of [undefined,'0','1']){
   for(const SLS_REGIONS_PILOT4 of [undefined,'0','1']){
    assert.equal(pilotEnabled({VERCEL_ENV,SLS_REGIONS_RELEASE,SLS_REGIONS_PILOT4}),
      VERCEL_ENV==='preview'||(VERCEL_ENV==='production'&&SLS_REGIONS_RELEASE==='1'&&SLS_REGIONS_PILOT4==='1'))
   }
  }
 }
})
