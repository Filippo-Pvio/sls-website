import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const budgets = new AsyncLocalStorage();
const transientStatuses = new Set([429, 500, 502, 503, 504]);
const timeout = () => Object.assign(new Error('read_timeout'), {name:'TimeoutError'});
const MAX_PARALLEL = 6;
const MAX_WAITING = 64;
let active = 0;
const waiting = [];
const pending = new Map();

function drain() {
  while (active < MAX_PARALLEL && waiting.length) {
    const next = waiting.shift();
    clearTimeout(next.timer);
    if (Date.now() >= next.deadline) { next.reject(timeout()); continue; }
    active++;
    next.resolve();
  }
}
async function acquire(deadline) {
  if (Date.now() >= deadline) throw timeout();
  if (active < MAX_PARALLEL && !waiting.length) { active++; return; }
  if (waiting.length >= MAX_WAITING) throw Object.assign(new Error('read_queue_full'),{name:'TimeoutError'});
  await new Promise((resolve,reject) => {
    const entry = {resolve,reject,deadline};
    entry.timer = setTimeout(() => {
      const index = waiting.indexOf(entry);
      if (index >= 0) waiting.splice(index,1);
      reject(timeout());
    },Math.max(1,deadline-Date.now()));
    waiting.push(entry);
    drain();
  });
}
function release() { active--; drain(); }
function resource(url) {
  if (url.pathname === '/v1/units') return 'units_list';
  if (/^\/v1\/units\/\d+$/.test(url.pathname)) return 'unit_detail';
  if (url.pathname === '/v1/brokers') return 'brokers';
  if (url.pathname === '/v1/property_statuses') return 'property_statuses';
  return 'other';
}
function metric(event, group, fields={}) {
  // Fixed resource categories and numeric metadata only; never log URLs, keys, IDs or bodies.
  console.info(JSON.stringify({event,resource:group,...fields}));
}
function waitWithin(promise, deadline) {
  let timer;
  return Promise.race([promise,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(timeout()),Math.max(1,deadline-Date.now()));
  })]).finally(()=>clearTimeout(timer));
}

// The complete public read, including queueing, pagination and retry, shares a deadline.
export function withPublicReadBudget(run, milliseconds = 30000) {
  return budgets.getStore() ? run() : budgets.run({deadline:Date.now()+milliseconds},run);
}

// Only idempotent reads of the fixed provider are retried. Never replay writes,
// follow redirects with credentials, or replace failed reads with empty catalogs.
export async function readPublicPropstack(path,key,{allowMissing=false,timeoutMs=12000,deadline=Infinity,retryTimeout=true,attempts=2}={}) {
  if (!budgets.getStore()) return withPublicReadBudget(()=>readPublicPropstack(path,key,{allowMissing,timeoutMs,deadline,retryTimeout,attempts}));
  const url=new URL(path,'https://api.propstack.de/v1/');
  if (url.origin!=='https://api.propstack.de'||!url.pathname.startsWith('/v1/')) throw new Error('Invalid provider path');
  const end=Math.min(budgets.getStore().deadline,deadline);
  if (Date.now()>=end) throw timeout();
  const group=resource(url);
  // Only live, identical reads with the same retry policy share an operation.
  // Active property results are never retained after completion.
  const identity=JSON.stringify([createHash('sha256').update(key).digest('hex'),url.href,allowMissing,timeoutMs,retryTimeout,attempts]);
  const existing=pending.get(identity);
  if (existing) {
    metric('propstack_read_joined',group);
    return waitWithin(existing,end);
  }
  const task=performRead(url,key,{allowMissing,timeoutMs,end,retryTimeout,attempts,group});
  pending.set(identity,task);
  try { return await task; }
  finally { if(pending.get(identity)===task) pending.delete(identity); }
}
async function performRead(url,key,{allowMissing,timeoutMs,end,retryTimeout,attempts,group}) {
  const started=Date.now();
  for(let attempt=1;attempt<=attempts;attempt++) {
    let acquired=false,timer,controller,outcome='failed',status,retryDelay=150,attemptStart=Date.now(),retry=false;
    try {
      await acquire(end); acquired=true;
      const remaining=end-Date.now();
      if(remaining<=0)throw timeout();
      controller=new AbortController();
      timer=setTimeout(()=>controller.abort(),Math.min(timeoutMs,remaining));
      const response=await fetch(url.href,{headers:{'X-API-KEY':key},signal:controller.signal,redirect:'error'});
      status=response.status;
      if(allowMissing&&status===404){outcome='missing';return null;}
      if(response.ok){const data=await response.json();if(data===null||typeof data!=='object')throw new SyntaxError('Invalid Propstack response');outcome='success';return data;}
      if(response.body?.cancel)await response.body.cancel();
      retry=transientStatuses.has(status);
      const retryAfter=response.headers?.get?.('retry-after');
      if(retryAfter){
        const ms=/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now();
        if(Number.isFinite(ms))retryDelay=Math.max(retryDelay,ms);
      }
      throw new Error('Propstack HTTP '+status);
    } catch(error) {
      const timedOut=error.name==='AbortError'||error.name==='TimeoutError';
      outcome=timedOut?'timeout':error.name==='SyntaxError'?'invalid_response':status?'http_error':error.name==='TypeError'?'network_error':'failed';
      retry=acquired&&(retry||(timedOut?retryTimeout:error.name==='TypeError'));
      if(!retry||attempt===attempts||retryDelay>2000||end-Date.now()<=retryDelay)throw error;
    } finally {
      clearTimeout(timer);
      if(acquired)release();
      metric('propstack_read_attempt',group,{attempt,outcome,durationMs:Math.max(0,Date.now()-attemptStart),elapsedMs:Math.max(0,Date.now()-started),...(Number.isInteger(status)?{status}:{})});
    }
    await delay(retryDelay);
  }
}
