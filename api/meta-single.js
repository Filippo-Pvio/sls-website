import {verify,createPublicKey} from 'node:crypto';
import {makeSingleHandler} from '../lib/meta-single.mjs';
import {readSession,validEventId} from '../lib/meta-conversions.mjs';
import {securityStore} from '../lib/form-security.mjs';
export async function receive(req,res,config,storeFactory,transport){
 res.setHeader('Cache-Control','private, no-store');
 const deny=()=>res.status(403).json({ok:false});
 try {
  const host=config.VERCEL_URL, revision=req.headers['x-sls-meta-consent'];
  if(config.VERCEL_ENV!=='preview'||config.VERCEL_GIT_COMMIT_REF!=='preview/sls-meta-capi-20261217'||req.method!=='POST'||req.url!=='/api/meta-single/'||req.headers.host!==host||req.headers.origin!=='https://'+host||req.headers['sec-fetch-site']!=='same-origin'||!validEventId(revision))return deny();
  const ticket=req.headers['x-sls-approval'];
  if(!/^\d{13}\.[a-zA-Z0-9_-]{86}$/.test(ticket))return deny();
  const [stamp,sig]=ticket.split('.'), issuedAt=Number(stamp), expiresAt=issuedAt+600000;
  const session=readSession(req,config),runId=config.META_SINGLE_RUN_ID;
  if(!session||!validEventId(runId)||Date.now()<issuedAt||Date.now()>=expiresAt)return deny();
  const key=createPublicKey({key:Buffer.from(config.META_SINGLE_PUBLIC_KEY,'base64'),format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='ed25519'||!verify(null,Buffer.from(JSON.stringify([host,revision,runId,stamp])),key,Buffer.from(sig,'base64url')))return deny();
  const store=storeFactory(config),grant={approved:true,host,session,revision,runId,issuedAt,expiresAt};
  if(await store.command(['SET','sls:meta:single:approval:'+host,JSON.stringify(grant),'NX','PX',String(expiresAt-Date.now())])!=='OK')return deny();
  return await makeSingleHandler({env:{...config,META_SINGLE_APPROVED_HOST:host},store,transport})(req,res);
 }catch{return deny()}
}
export default (req,res)=>receive(req,res,process.env,securityStore,fetch);
