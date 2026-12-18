// Standalone, opt-in. REDIS_SERVER_BIN must identify a trusted local redis-server.
// The application executes its real Lua scripts. Only the HTTP transport and the
// downstream business action are replaced. No Redis URL or account is accepted.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {accessSync,constants,mkdtempSync,chmodSync,rmSync,statSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {Socket} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

const executable=process.env.REDIS_SERVER_BIN;
// Optional test build for hosts without filesystem sockets. FD 3 is an
// anonymous duplex channel created by spawn, never a URL or a listening port.
const inherited=process.env.SLS_REDIS_FD3==='1';
if(!executable || !isAbsolute(executable) || process.platform==='win32'){
  throw Error('Bitte REDIS_SERVER_BIN auf den absoluten Dateipfad eines lokalen Redis-Servers unter Unix setzen.');
}
accessSync(executable,constants.X_OK);
assert.ok(statSync(executable).isFile());
process.env={
  NODE_ENV:'production',VERCEL_ENV:'production',PROPSTACK_INQUIRY_MODE:'live',
  PROPSTACK_PUBLIC_API_KEY:randomUUID(),PROPSTACK_INQUIRY_API_KEY:randomUUID(),
  META_CAPI_ENABLED:'false',META_ADVANCED_MATCHING_ENABLED:'false',
  KV_REST_API_URL:'https://synthetic.invalid',KV_REST_API_TOKEN:randomUUID()
};
const dir=mkdtempSync('/tmp/sls-inquiry-');
chmodSync(dir,0o700);
const path=join(dir,'private.sock');
const child=spawn(executable,[
  '--dir',dir,'--port','0','--protected-mode','yes',
  ...(inherited?[]:['--unixsocket',path,'--unixsocketperm','700']),
  '--daemonize','no','--save','','--appendonly','no','--logfile','','--pidfile',join(dir,'redis.pid')
],{cwd:dir,env:inherited?{SLS_PRIVATE_FD3:'yes'}:{},stdio:inherited?['ignore','ignore','ignore','pipe']:'ignore'});
let stopped=false;
const closed=new Promise(resolve=>{
  function done(){stopped=true;resolve()}
  child.once('error',done);
  child.once('exit',done);
});
function stop(signal='SIGTERM'){if(child.pid&&!stopped)child.kill(signal)}
function interrupt(){process.exitCode=1;stop()}
process.on('SIGINT',interrupt);
process.on('SIGTERM',interrupt);
process.once('exit',()=>stop('SIGKILL'));

// RESP2. Keep partial frames until complete.
const incomplete=Symbol();
function decode(buffer,at=0){
  const end=buffer.indexOf('\r\n',at);
  if(end<0)throw incomplete;
  const tag=String.fromCharCode(buffer[at]),value=buffer.toString('utf8',at+1,end);
  let next=end+2;
  if(tag==='-')throw Error('Redis rejected a test command');
  if(tag==='+')return [value,next];
  const n=Number(value);
  assert.ok(Number.isSafeInteger(n));
  if(tag===':')return [n,next];
  if(n===-1)return [null,next];
  if(tag==='$'){
    if(buffer.length<next+n+2)throw incomplete;
    return [buffer.toString('utf8',next,next+n),next+n+2];
  }
  assert.equal(tag,'*');
  const list=[];
  for(let i=0;i<n;i++){
    const [item,offset]=decode(buffer,next);
    list.push(item);next=offset;
  }
  return [list,next];
}
const connect=Socket.prototype.connect;
let denied=0;
function deny(){denied++;throw Error('External transport blocked')}
Socket.prototype.connect=deny;
globalThis.fetch=deny;
const channel=child.stdio[3];
const pending=[];
let buffer=Buffer.alloc(0);
if(inherited){
  const abort=()=>{while(pending.length)pending.shift().reject(Error('Private Redis channel closed'))};
  channel.on('error',abort);
  channel.on('close',abort);
  channel.on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk]);
    while(buffer.length){
      try{
        const [result,end]=decode(buffer);
        buffer=buffer.subarray(end);
        pending.shift().resolve(result);
      }catch(e){if(e===incomplete)return;channel.destroy();abort();return}
    }
  });
}
function redis(...args){
  assert.ok(!stopped,'Redis process is not running');
  const request='*'+args.length+'\r\n'+args.map(v=>'$'+Buffer.byteLength(String(v))+'\r\n'+v+'\r\n').join('');
  return new Promise((resolve,reject)=>{
    if(inherited){
      assert.ok(channel.writable);
      const timer=setTimeout(()=>channel.destroy(Error('Redis test timeout')),5000);
      pending.push({resolve(value){clearTimeout(timer);resolve(value)},reject(error){clearTimeout(timer);reject(error)}});
      channel.write(request);
      return;
    }
    const socket=new Socket();
    let data=Buffer.alloc(0);
    socket.setTimeout(3000,()=>socket.destroy(Error('Redis test timeout')));
    socket.once('error',reject);
    socket.once('close',()=>reject(Error('Incomplete local response')));
    socket.on('data',chunk=>{
      data=Buffer.concat([data,chunk]);
      try{resolve(decode(data)[0])}
      catch(e){if(e===incomplete)return;reject(e)}
      socket.destroy();
    });
    connect.call(socket,{path},()=>socket.write(request));
  });
}
async function boot(){
  for(let i=0;i<200;i++){
    if(stopped)throw Error('Local Redis did not start');
    try{if(await redis('PING')==='PONG')break}
    catch(e){if(!['ENOENT','ECONNREFUSED'].includes(e.code))throw e}
    await delay(25);
  }
  const info=await redis('INFO','server');
  assert.equal(Number(info.match(/^process_id:(\d+)/m)?.[1]),child.pid);
  const version=info.match(/^redis_version:([\d.]+)/m)?.[1];
  assert.ok(version);
  for(const [key,value] of [['port','0'],['protected-mode','yes'],['appendonly','no'],['save',''],['unixsocket',inherited?'':path]]){
    assert.deepEqual(await redis('CONFIG','GET',key),[key,value]);
  }
  if(!inherited){
    const sock=statSync(path);
    assert.ok(sock.isSocket());assert.equal(sock.mode&0o077,0);
  }
  assert.equal(await redis('DBSIZE'),0);
  console.log('Redis '+version+' · '+(inherited?'privater Prozesskanal FD 3':'privater Unix-Socket')+' · TCP, RDB und AOF aus');
}

async function run(){
  const {secureInquiry}=await import('../api/propstack-test-inquiry.js');
  const {securityStore,withFormSecurity,claimScript,finishScript,rateScript}=await import('../lib/form-security.mjs');
  const scope='propstack-test-inquiry',store=securityStore();
  const scripts=new Set([rateScript,claimScript,finishScript]);
  let evaluations=0,passed=0,adapterErrors=0;
  globalThis.fetch=async(url,init)=>{
    if(url!==process.env.KV_REST_API_URL||init?.method!=='POST')deny();
    try{
      const args=JSON.parse(init.body);
      if(args[0]==='EVAL'){assert.ok(scripts.has(args[1]));evaluations++}
      else assert.ok(args[0]==='SET'&&args[1]==='sls:security:review:last');
      const result=await redis(...args);
      return {ok:true,json:async()=>({result})};
    }catch(error){adapterErrors++;throw error}
  };
  // No real credentials, consent cookie, email delivery or SDK.
  const received={ok:true,status:'received',testMode:false,portalInquiryTriggered:true,activityVerified:true,taskVerified:true};
  const form=n=>({propertyId:'17',firstName:'QA',lastName:'Offline',phone:'000',privacy:true,
    email:'redis-'+n+'@example.invalid',ownerInterest:false,testMode:false});
  function fingerprint(body){
    const sorted=Object.fromEntries(Object.keys(body).sort().map(key=>[key,body[key]]));
    return store.hash(scope+':'+JSON.stringify(sorted));
  }
  const key=body=>'sls:forms:result:'+fingerprint(body);
  const keys=body=>[key(body),key({...body,testMode:true})];
  const lock=body=>'sls:forms:lock:'+store.hash(body.email);
  async function ttl(name,seconds=86400){
    const left=await redis('TTL',name);
    assert.ok(left>seconds-30&&left<=seconds,'Unexpected TTL '+left);
  }
  async function invoke(handler,body){
    const request={method:body?'POST':'GET',headers:{host:'sls.de',origin:'https://sls.de',
      'content-type':'application/json','x-sls-inquiry-version':'2','x-vercel-forwarded-for':'192.0.2.'+(passed+1)},
      query:body?{}:{formSecurity:'1'},body};
    const res={setHeader(){},status(code){this.code=code;return this},json(data){this.body=data;return this}};
    await handler(request,res);
    assert.ok(res.body);assert.equal(res.body.meta,undefined);return res;
  }
  async function getToken(handler){
    const result=await invoke(handler);
    assert.equal(result.code,200);assert.ok(result.body.securityToken);
    return result.body.securityToken;
  }
  async function send(handler,body,token){
    return invoke(handler,{...body,securityToken:token??await getToken(handler)});
  }
  async function check(name,fn){
    await fn(form(passed+1));
    assert.equal(denied,0);assert.equal(adapterErrors,0);
    passed++;console.log('OK '+name);
  }
  await check('Parallele Anfragen, Sperrzeiten und Wiederholung mit neuer Freigabe',async body=>{
    let calls=0,enter,release;
    const began=new Promise(resolve=>{enter=resolve});
    const waiting=new Promise(resolve=>{release=resolve});
    const handler=secureInquiry(async(req,res)=>{
      if(++calls===1){enter();await waiting}
      return res.status(200).json({...received,contactId:31});
    });
    const tokens=await Promise.all(Array.from({length:6},()=>getToken(handler)));
    assert.equal(new Set(tokens).size,6);
    const first=send(handler,body,tokens[0]);
    try{
      await Promise.race([began,first.then(()=>{throw Error('First claim did not reach business action')})]);
      await ttl(lock(body),600);
      const others=await Promise.all(tokens.slice(1).map(token=>send(handler,body,token)));
      assert.ok(others.every(x=>x.code===409));
      assert.equal(calls,1);
      const changed=await send(handler,{...body,testMode:true});
      assert.equal(changed.code,409);
    }finally{release()}
    const original=await first;
    assert.equal(original.code,200);assert.equal(original.body.contactId,undefined);
    assert.equal(await redis('EXISTS',lock(body)),0);
    for(const k of keys(body))await ttl(k);
    const cached=JSON.parse(await redis('GET',key(body)));
    assert.deepEqual(cached.body,received);
    assert.deepEqual(JSON.parse(await redis('GET',keys(body)[1])),{pending:true});
    const replay=await send(handler,body);
    assert.equal(replay.code,200);assert.equal(replay.body.replayed,true);assert.equal(calls,1);
  });

  await check('Testbetrieb, manipulierter Modus und Wechsel zurück zum Echtbetrieb',async body=>{
    let calls=0;
    const handler=secureInquiry((req,res)=>{calls++;return res.status(200).json(received)});
    process.env.PROPSTACK_INQUIRY_MODE='test';
    assert.equal((await send(handler,{...body,testMode:true})).body.status,'simulated');
    assert.equal((await send(handler,body)).code,409);
    assert.equal(await redis('EXISTS',...keys(body)),0);assert.equal(calls,0);
    process.env.PROPSTACK_INQUIRY_MODE='live';
    assert.equal((await send(handler,body)).code,200);
    process.env.PROPSTACK_INQUIRY_MODE='test';
    assert.equal((await send(handler,{...body,testMode:true})).body.status,'simulated');
    assert.equal((await send(handler,body)).code,409);
    process.env.PROPSTACK_INQUIRY_MODE='live';
    assert.equal((await send(handler,body)).body.replayed,true);assert.equal(calls,1);
  });

  for(const previousMode of [true,false])for(const pending of [true,false]){
    await check('Altbestand testMode='+previousMode+' und pending='+pending,async body=>{
      const legacy=key({...body,testMode:previousMode});
      const previous=pending?{pending:true}:{status:200,body:{ok:true,portalInquiryTriggered:true,activityVerified:false}};
      await redis('SET',legacy,JSON.stringify(previous),'EX',86400);
      let calls=0;
      const handler=secureInquiry((req,res)=>{calls++;return res.status(200).json(received)});
      assert.equal((await send(handler,body)).code,409);
      assert.equal(calls,0);assert.deepEqual(JSON.parse(await redis('GET',legacy)),previous);
    });
  }

  await check('Ablehnung vor dem Schreiben gibt beide Schlüssel und die Formularfreigabe frei',async body=>{
    let calls=0;
    const handler=secureInquiry((req,res)=>++calls===1?res.status(404).json({error:'offline'}):res.status(200).json(received));
    const token=await getToken(handler);
    assert.equal((await send(handler,body,token)).code,404);
    assert.equal(await redis('EXISTS',...keys(body),lock(body)),0);
    assert.equal((await send(handler,{...body,propertyId:'18'},token)).code,200);
    assert.equal(calls,2);
  });

  await check('Unklarer Schreibausgang sperrt auch nach Ablauf der kurzen Sperre',async body=>{
    let calls=0;
    const handler=secureInquiry((req,res)=>{calls++;return res.status(502).json({ok:false,status:'review_required'})});
    assert.equal((await send(handler,body)).code,502);
    for(const k of keys(body)){
      assert.deepEqual(JSON.parse(await redis('GET',k)),{pending:true});await ttl(k);
    }
    const review='sls:security:review:last';
    assert.equal(JSON.parse(await redis('GET',review)).scope,scope);await ttl(review);
    await ttl(lock(body),600);
    // Expire only this private test lock early. The full-day records must win.
    assert.equal(await redis('PEXPIRE',lock(body),1),1);
    await delay(25);
    assert.equal(await redis('EXISTS',lock(body)),0);
    assert.equal((await send(handler,body)).code,409);assert.equal(calls,1);
  });

  await check('Alte Bestätigung ohne getrennten Aufgabenbeleg kann weder schreiben noch einen Lead nachmelden',async body=>{
    const legacy={...received};
    delete legacy.taskVerified;
    const previous={status:200,body:legacy};
    await redis('SET',key(body),JSON.stringify(previous),'EX',86400);
    let writes=0;
    const handler=secureInquiry((req,res)=>{writes++;return res.status(200).json(received)});
    assert.equal((await send(handler,body)).code,409);
    assert.equal(writes,0);assert.deepEqual(JSON.parse(await redis('GET',key(body))),previous);
  });

  // Exercise the real inquiry handler and Redis together. All CRM operations
  // are local replies. Unexpected transports always fail this run.
  for(const conflict of [true,false]){
    await check(conflict?'Widerspruch in activatable sperrt die Wiederholung':'Bestätigter Task wird nur einmal verarbeitet',async body=>{
      const original=globalThis.fetch;
      let writes=0,activityReads=0;
      process.env.PROPSTACK_INQUIRY_SOURCE_ID='42';
      const handler=(await import('../api/propstack-test-inquiry.js')).default;
      globalThis.fetch=async(url,init={})=>{
        if(url===process.env.KV_REST_API_URL)return original(url,init);
        const u=new URL(url);
        if(u.origin!=='https://api.propstack.de')deny();
        let data;
        switch((init.method||'GET')+' '+u.pathname){
          case 'GET /v1/property_statuses':data=[{id:7,name:'Vermarktung'}];break;
          case 'GET /v1/units':data={data:[{id:17,status:{id:7},marketing_type:'BUY'}]};break;
          case 'GET /v1/contacts':data={data:[{id:37,first_name:'QA',last_name:'Offline'}]};break;
          case 'GET /v1/contacts/37':data={id:37};break;
          case 'GET /v1/client_properties':data={data:[{id:85}]};break;
          case 'POST /v1/tasks':writes++;data={id:81,activity_id:91};break;
          case 'GET /v1/activities/91':
            activityReads++;
            data={id:91,activatable_type:'Task',activatable_id:81,source_id:42,
              activatable:{id:81,client_source_id:conflict?43:42,note_type_id:739127,client_ids:[37],property_ids:[17]}};
            break;
          default:deny();
        }
        return {ok:true,json:async()=>data};
      };
      try{
        const first=await send(handler,body);
        const next=await send(handler,body);
        assert.equal(first.code,conflict?502:200);
        assert.equal(next.code,conflict?409:200);
        if(conflict){
          assert.equal(first.body.status,'review_required');
          assert.equal(JSON.parse(await redis('GET',key(body))).pending,true);
        }else{
          assert.equal(first.body.taskVerified,true);assert.equal(next.body.replayed,true);
          assert.equal(first.body.inquiryId,undefined);assert.equal(next.body.contactId,undefined);
        }
        assert.equal(writes,1);assert.equal(activityReads,1);
        for(const k of keys(body))await ttl(k);
      }finally{globalThis.fetch=original}
    });
  }

  await check('Normales Kontaktformular verwendet die unveränderte Drei-Schlüssel-Variante',async body=>{
    let calls=0;
    const handler=withFormSecurity('propstack-contact-request',(req,res)=>{calls++;return res.status(200).json({ok:true})});
    assert.equal((await send(handler,{email:body.email})).code,200);
    assert.deepEqual((await send(handler,{email:body.email})).body,{ok:true});
    assert.equal(calls,1);
  });
  assert.equal(denied,0);assert.equal(adapterErrors,0);
  console.log(passed+' Prüfungen bestanden · '+evaluations+' Lua-Aufrufe · 0 externe Aufrufe');
}

const warn=console.warn;
try{
  await boot();
  // Expected refusals log partial request hashes. Keep even synthetic values private.
  console.warn=()=>{};
  await run();
}finally{
  console.warn=warn;
  stop();
  await Promise.race([closed,delay(2500,undefined,{ref:false})]);
  if(!stopped){stop('SIGKILL');await closed}
  rmSync(dir,{recursive:true,force:true});
  console.log('Private Redis-Instanz beendet und temporäres Verzeichnis entfernt.');
}
