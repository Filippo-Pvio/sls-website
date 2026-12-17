const tokens=new Map();
export async function formFetch(endpoint,options={}) {
 if(String(options.method||'GET').toUpperCase()!=='POST')return fetch(endpoint,options);
 const path=new URL(endpoint,location.origin).pathname.replace(/\/$/,'');
 let entry=tokens.get(path);
 if(!entry||entry.until<Date.now()){
  const response=await fetch(path+'/?formSecurity=1',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(15000)}),data=await response.json();
  if(!response.ok||!data.securityToken)throw new Error(typeof data.error==='string'?data.error:'Der sichere Versand ist gerade nicht verfügbar. Bitte versuchen Sie es später erneut.');
  entry={token:data.securityToken,until:Date.now()+25*60*1000};tokens.set(path,entry);
 }
 const body=JSON.parse(options.body||'{}');
 // Failure to confirm advertising consent must never prevent the requested business action.
 await window.SLSConsent?.metaReady?.();
 const headers={...options.headers};
 if(window.SLSConsent?.allowed('marketing')&&window.SLSConsent?.metaRevision)headers['X-SLS-Meta-Consent']=window.SLSConsent.metaRevision;
 const response=await fetch(path+'/',{...options,headers,credentials:'same-origin',body:JSON.stringify({...body,securityToken:entry.token})});
 if(response.ok||response.status===400)tokens.delete(path);
 return response;
}
