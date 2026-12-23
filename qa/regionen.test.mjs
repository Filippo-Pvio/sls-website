import test from 'node:test';
import assert from 'node:assert/strict';
import {regionalCatalogResult} from '../api/propstack-properties.js';

for(const [total,broken,expected] of [[0,0,0],[1,2,1],[100,0,100],[138,0,138],[201,0,201],[138,2,null],[201,3,null]]){
  test('regional listing count '+total+' failing page '+broken,async t=>{
    const old=process.env.PROPSTACK_PUBLIC_API_KEY;
    process.env.PROPSTACK_PUBLIC_API_KEY='regional-fixture';
    t.after(()=>{if(old===undefined)delete process.env.PROPSTACK_PUBLIC_API_KEY;else process.env.PROPSTACK_PUBLIC_API_KEY=old});
    let active=0,peak=0;
    t.mock.method(global,'fetch',async(input,options)=>{
      const u=new URL(input);
      assert.equal(options?.method||'GET','GET');
      if(u.pathname.endsWith('property_statuses'))return {ok:true,json:async()=>[{id:7,name:'Vermarktung'}]};
      assert(u.pathname.endsWith('/units'));
      const page=Number(u.searchParams.get('page'));
      peak=Math.max(peak,++active);
      await new Promise(resolve=>setTimeout(resolve,page===1?10:1));
      active--;
      if(page===broken)throw Error('offline test');
      const data=Array.from({length:Math.max(0,Math.min(100,total-(page-1)*100))},(_,i)=>{
        const id=(page-1)*100+i+1;
        return {id,title:'Wohnung '+id,unit_id:'SLS '+id,city:'Dorsten',marketing_type:'BUY',archived:false,status:{id:7,name:'Vermarktung'},rs_type:'APARTMENT',price:120000,images:[]};
      });
      return {ok:true,json:async()=>({data,meta:{total_count:total}})};
    });
    const result=await regionalCatalogResult();
    assert.equal(result.status,expected===null?503:200);
    assert.equal(result.items.length,expected??0);
    assert.equal(peak,2);
    assert(result.items.every((p,i)=>Number(p.id)===i+1));
  });
}
