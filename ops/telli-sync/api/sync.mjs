import {openLedger} from '../ledger.mjs';
import {timingSafeEqual} from 'node:crypto';
import {run,reason} from '../sync.mjs';

let running=false;
export default async function handler(req,res) {
 res.setHeader('Cache-Control','private, no-store');
 const secret=process.env.CRON_SECRET;
 const auth=Buffer.from(req.headers.authorization||'');
 const expected=Buffer.from('Bearer '+secret);
 if(req.method!=='GET'||process.env.VERCEL_ENV!=='production'||!secret||secret.length<32||auth.length!==expected.length||!timingSafeEqual(auth,expected))return res.status(401).end();
 if(running)return res.status(409).end();
 running=true;
 try{
  const result=await run(true,await openLedger());
  return res.status(result.drift.length||result.errors?207:200).end()
 }catch(e){
  console.error('ABORT',reason(e));
  return res.status(500).end()
 }finally{running=false}
}
