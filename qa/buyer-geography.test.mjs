import test from 'node:test';
import assert from 'node:assert/strict';
import geo from '../lib/buyer-geodata.json' with {type:'json'};
import {locate,distance} from '../lib/buyer-demand.mjs';

test('Each postal point is regional and not shared with a different postal code',()=>{
 const points=new Map();
 for(const [zip,city,lat,lng] of geo){
  assert.match(zip,/^\d{5}$/);
  assert.ok(city && lat>50 && lat<52.6 && lng>5.8 && lng<9.6,zip);
  const key=lat+','+lng;
  assert.equal(points.get(key)??zip,zip);
  points.set(key,zip);
 }
});
test('Kettwig lies southwest of downtown Essen and outside its 5 km search',()=>{
 const k=locate('45219'),e=locate('45127');
 assert.ok(k.lat<e.lat && k.lng<e.lng && distance(k,e)>9);
 for(const zip of ['45144','45219','45259','45277','45279'])assert.equal(locate(zip).city,'Essen');
 assert.equal(locate('04160'),null);
 for(const city of ['Dorsten','Recklinghausen','Essen','Düsseldorf'])assert.ok(locate(city));
});
