import {createHash} from 'node:crypto';

// Per warm function instance. No raw units, contact details or secrets are retained.
// Only verified broker/role projections; failures and expired data are not served.
export const REFERENCE_BROKER_TTL_MS=60*60*1000;
const MAX_ENTRIES=4000;
const entries=new Map();
export const referenceCacheScope=key=>createHash('sha256').update(key).digest('hex');
export function referenceCacheGet(scope,identity,now=Date.now()){
  const key=scope+':'+identity,entry=entries.get(key);
  if(!entry)return null;
  if(entry.expires<=now){entries.delete(key);return null;}
  return entry.data;
}
export function referenceCacheSet(scope,identity,data,now=Date.now()){
  const key=scope+':'+identity;
  entries.delete(key);
  while(entries.size>=MAX_ENTRIES)entries.delete(entries.keys().next().value);
  entries.set(key,{data,expires:now+REFERENCE_BROKER_TTL_MS});
}
const validId=value=>typeof value==='string'||typeof value==='number';
const broker=value=>value&&typeof value==='object'&&!Array.isArray(value)?{id:validId(value.id)?value.id:undefined,name:typeof value.name==='string'?value.name:''}:null;
function role(value){
  const inner=value&&typeof value==='object'&&'value' in value?value.value:value;
  if(inner===null||inner==='')return null;
  if(validId(inner))return inner;
  const person=broker(inner);
  return person&&(validId(person.id)||person.name)?person:undefined;
}
export function brokerDirectory(result){
  const rows=Array.isArray(result)?result:result?.data;
  if(!Array.isArray(rows)||!rows.length||rows.some(row=>!validId(row?.id)||typeof row.name!=='string'||!row.name.trim()))throw new Error('Invalid broker directory');
  return rows.map(broker);
}
export function referenceRoleProjection(unit){
  const fields=unit.custom_fields;
  if(!fields||typeof fields!=='object'||Array.isArray(fields))return null;
  const seller=role(fields.verkaufsmakler),buyer=role(fields.einkaufsmakler);
  return {broker_id:validId(unit.broker_id)?unit.broker_id:undefined,broker:broker(unit.broker),custom_fields:{
    ...(seller!==undefined?{verkaufsmakler:seller}:{}),
    ...(buyer!==undefined?{einkaufsmakler:buyer}:{})
  }};
}
