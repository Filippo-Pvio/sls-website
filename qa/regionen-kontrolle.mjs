// Scheduled and manual post-release smoke test. Default execution uses only synthetic responses.
import assert from 'node:assert/strict';
const origin='https://sls.de';
const map='/sitemap-regionen.xml';
const locs=xml=>Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g),m=>m[1]);
async function check(get){
  for(const path of ['/','/immobilien/','/impressum/','/datenschutz/']){
    const {body}=await get(path);
    assert.match(body,/<h1\b/i,path);
    assert.match(body,/privacy-consent\.js/,path);
  }
  assert.ok(locs((await get('/sitemap.xml')).body).includes(origin+map),'Regional sitemap missing');
  const xml=await get(map);
  assert.match(xml.robots,/^index\b/i);
  const links=locs(xml.body);
  assert.ok(links.includes(origin+'/regionen/'));
  assert.equal(links.length,new Set(links).size);
  for(const url of links)assert.ok(url.startsWith(origin)&&/^\/regionen\/(?:[a-z0-9-]+\/){0,2}$/.test(url.slice(origin.length)));
  const paths=links.map(x=>x.slice(origin.length));
  const city=paths.find(p=>p.split('/').length===4);
  const category=paths.find(p=>p.split('/').length===5);
  assert.ok(city,'No eligible city. Check inventory');
  const failures=[];
  for(const path of [...paths,city+'?preis=350000']){
   try{
    const {body,robots}=await get(path);
    const expected=path.includes('?')?'noindex':'index';
    if(expected==='index')assert.ok(body.includes('<link rel="canonical" href="'+origin+path+'">'),path+' canonical');
    assert.doesNotMatch(robots,expected==='index'?/\bnoindex\b/i:/\bindex\b/i,path);
    assert.equal(robots.split(',')[0].trim(),expected,path);
    assert.ok(body.includes('<meta name="robots" content="'+expected+','),path);
    assert.equal((body.match(/<h1\b/gi)||[]).length,1,path);
   }catch(error){failures.push(path+' '+error.message.slice(0,120))}
  }
  assert.equal(failures.length,0,failures.join('\n'));
  return {links:links.length,city,category:category||'manual review'};
}
async function live(path){
  const start=Date.now();
  const response=await fetch(origin+path,{redirect:'error',signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,200,path);
  const body=await response.text();
  console.log(path,response.status,Date.now()-start,'ms');
  return {body,robots:response.headers.get('x-robots-tag')||''};
}
if(process.argv.length===3&&process.argv[2]==='--nach-livegang'&&process.env.SLS_MONITOR_APPROVED==='1'){
  console.log(new Date().toISOString(),await check(live));
}else{
  assert.equal(process.argv.length,2,'Live check locked');
  const mock=async path=>{
    const robots=path.includes('?')?'noindex, follow':'index, follow';
    const urls=path===map?['/regionen/','/regionen/dorsten/','/regionen/dorsten/haeuser/']:[map];
    return {robots,body:'<link rel="canonical" href="'+origin+path+'"><h1>Test</h1>privacy-consent.js<meta name="robots" content="'+robots+'">'+urls.map(u=>'<loc>'+origin+u+'</loc>').join('')};
  };
  assert.equal((await check(mock)).links,3);
  for(const [path,change] of [['/',{body:''}],['/sitemap.xml',{body:''}],[map,{body:''}],['/regionen/',{robots:'noindex'}],['/regionen/dorsten/?preis=350000',{robots:'index'}]]){
    await assert.rejects(check(async p=>({...await mock(p),...p===path?change:{}})),assert.AssertionError);
  }
  console.log('Offline OK: 1 success, 5 failures detected');
}
