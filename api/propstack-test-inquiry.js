import {verifyInquiryActivity} from '../lib/propstack-inquiry-verification.mjs';
import {inquiryMode,confirmedInquiry} from '../lib/property-inquiry.mjs';
import {parseOwnerAddress} from '../lib/owner-address.mjs';
import {createWebsiteOwnerServiceFlow} from '../lib/owner-service.mjs';
import {ownerInquiryOrigin} from '../lib/owner-origin.mjs';
import {logOperationalFailure} from '../lib/operational-log.mjs';
import {withFormSecurity,allowedFormHost} from '../lib/form-security.mjs';
import {scopedPropstackKey} from '../lib/propstack-access.mjs';
const text=(value,max=150)=>typeof value==='string'?value.trim().slice(0,max):'';
const normalise=value=>String(value||'').trim().toLocaleLowerCase('de-DE');
const html=value=>String(value||'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

async function propstack(path,key,options={}){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch(`https://api.propstack.de/v1/${path}`,{
      ...options,
      redirect:'error',
      headers:{'X-API-KEY':key,...options.headers},
      signal:controller.signal
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(`Propstack ${path.split('?')[0].replace(/\/\d+/g,'/:id')} returned ${response.status}`);
    return data;
  }finally{clearTimeout(timer)}
}

async function publicStatusId(key){
  const result=await propstack('property_statuses',key);
  const statuses=Array.isArray(result.data)?result.data:Array.isArray(result)?result:[];
  const matches=statuses.filter(s=>normalise(s?.name)==='vermarktung'&&s?.nonpublic!==true);
  if(matches.length!==1)throw new Error('Vermarktungsstatus nicht eindeutig');
  return String(matches[0].id);
}

async function publicUnit(id,key,statusId){
  const q=new URLSearchParams({
    with_meta:'1',
    expand:'1',
    property_ids:id,
    status:statusId,
    marketing_type:'BUY',
    archived:'-1',
    per:'100'
  });
  const result=await propstack(`units?${q}`,key);
  return (Array.isArray(result.data)?result.data:[]).find(u=>
    String(u?.id)===id&&
    u?.archived!==true&&
    u?.marketing_type==='BUY'&&
    u?.status?.nonpublic!==true
  )||null;
}

async function resolveInquirySource(key){
  const configured=Number(process.env.PROPSTACK_INQUIRY_SOURCE_ID);
  if(Number.isSafeInteger(configured)&&configured>0)return configured;

  const preferred=['sls website','sls.de','website sls'];
  for(const endpoint of ['client_sources','contact_sources','sources']){
    try{
      const result=await propstack(endpoint,key);
      const sources=Array.isArray(result)?result:Array.isArray(result.data)?result.data:[];
      const found=sources.find(source=>preferred.includes(normalise(source?.name)));
      if(found&&positiveId(found.id))return Number(found.id);
    }catch(error){
      logOperationalFailure('inquiry_source_lookup_failed',error,'warn');
    }
  }
  return null;
}



function samePerson(contact,firstName,lastName){
  return normalise(contact?.first_name)===normalise(firstName)&&
    normalise(contact?.last_name)===normalise(lastName);
}

async function contactsByEmail(key,email){
  const q=new URLSearchParams({email,archived:'-1',with_meta:'1',per:'100'});
  const result=await propstack(`contacts?${q}`,key);
  return Array.isArray(result.data)?result.data:Array.isArray(result)?result:[];
}

async function resolveContactForInquiry(key,{firstName,lastName,email,phone}){
  const matches=await contactsByEmail(key,email);
  if(matches.length){
    const exact=matches.find(contact=>samePerson(contact,firstName,lastName));
    if(exact){
      const id=Number(exact.id);
      if(Number.isSafeInteger(id)&&id>0)return {contactId:id,reused:true};
    }
    return {
      conflict:true,
      existingContactIds:matches
        .map(contact=>Number(contact.id))
        .filter(id=>Number.isSafeInteger(id)&&id>0)
        .slice(0,10)
    };
  }

  const client=await propstack('contacts',key,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({client:{
      first_name:firstName,
      last_name:lastName,
      email,
      phone
    }})
  });
  const contactId=Number(client.id);
  if(!Number.isSafeInteger(contactId)||contactId<=0)throw new Error('Propstack contact response missing ID');
  return {contactId,reused:false};
}


async function resolveWebsiteInquiryNoteType(key){
  const configured=Number(process.env.PROPSTACK_WEBSITE_INQUIRY_NOTE_TYPE_ID);
  if(Number.isSafeInteger(configured)&&configured>0)return configured;

  // Verified SLS account category. Only the live path can reach this lookup.
  // An explicit environment value overrides this when using another account.
  if(process.env.VERCEL_ENV==='production')return 739127;

  for(const endpoint of ['activity_types','note_types']){
    try{
      const result=await propstack(endpoint,key);
      const types=Array.isArray(result.data)?result.data:Array.isArray(result)?result:[];
      const found=types.find(type=>normalise(type?.name)==='sls website anfrage');
      const id=Number(found?.id);
      if(Number.isSafeInteger(id)&&id>0)return id;
    }catch(error){
      logOperationalFailure('inquiry_note_type_lookup_failed',error,'warn');
    }
  }
  return null;
}


async function dealsForContactAndProperty(key,clientId,propertyId){
  const q=new URLSearchParams({
    client_id:String(clientId),
    property_id:String(propertyId),
    include:'client,property',
    per:'100',
    order:'desc'
  });
  const result=await propstack(`client_properties?${q}`,key);
  return Array.isArray(result.data)?result.data:Array.isArray(result)?result:[];
}

async function waitForDeal(key,clientId,propertyId,attempts=4){
  for(let attempt=0;attempt<attempts;attempt++){
    const deals=await dealsForContactAndProperty(key,clientId,propertyId);
    if(deals.length)return deals[0];
    if(attempt<attempts-1)await new Promise(resolve=>setTimeout(resolve,1200));
  }
  return null;
}

function inspectInquiry(req) {
  const reject=(status,error,code)=>({status,body:{error,...(code?{code}:{})}});
  if(!allowedFormHost(req))return reject(403,'Anfrage nicht erlaubt.');
  if(!req.headers?.['content-type']?.startsWith('application/json')||Number(req.headers?.['content-length']||0)>5000)
    return reject(400,'Ungültige Anfrage.');
  const mode=inquiryMode();
  if(mode==='live' && /^localhost(?::|$)/i.test(req.headers.host))return reject(403,'Anfrage nicht erlaubt.');
  if(mode==='disabled')return reject(503,'Der Anfrageversand ist derzeit nicht verfügbar.');
  const body=req.body||{};
  if(typeof body.testMode!=='boolean')return reject(400,'Anfragemodus fehlt.');
  // Older pages unconditionally claimed email delivery for every 2xx response.
  // This is a response-format check only; it cannot authorize a live write.
  if(req.headers['x-sls-inquiry-version']!=='2')
    return reject(409,'Das Anfrageformular wurde aktualisiert. Bitte laden Sie die Objektseite neu.','INQUIRY_VERSION_CHANGED');
  if(body.testMode!==(mode==='test'))
    return reject(409,'Der Anfragemodus hat sich geändert. Bitte laden Sie die Objektseite neu.','INQUIRY_MODE_CHANGED');

  const id=String(body.propertyId||'');
  const firstName=text(body.firstName,100);
  const lastName=text(body.lastName,100);
  const email=text(body.email,254);
  const phone=text(body.phone,60);
  const ownerInterest=body.ownerInterest===true;
  let ownerAddress;
  try{ownerAddress=parseOwnerAddress(body)}catch(error){return reject(400,error.message,'OWNER_ADDRESS_REQUIRED')}
  if(!/^[1-9]\d*$/.test(id)||!Number.isSafeInteger(Number(id))||!firstName||!lastName||!/^\S+@\S+\.\S+$/.test(email)||!phone||body.privacy!==true)
    return reject(400,'Bitte alle Pflichtfelder und die Datenschutzeinwilligung prüfen.');
  // Validation only: never prepare an owner request, contact Propstack, read a
  // live receipt, or let a simulated submission occupy a real request's key.
  if(mode==='test')return {status:200,body:{ok:true,status:'simulated',testMode:true,portalInquiryTriggered:false}};
  return {fields:{id,firstName,lastName,email,phone,ownerInterest,ownerAddress}};
}

const positiveId=value=>{
  if(typeof value!=='number' && !(typeof value==='string' && /^[1-9]\d*$/.test(value)))return null;
  const id=Number(value);
  return Number.isSafeInteger(id)&&id>0?id:null;
};

export function createInquiryHandler({ownerFlow=null}={}) {
return async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  if(req.method!=='POST')return res.status(405).json({error:'Methode nicht erlaubt'});
  const check=inspectInquiry(req);
  if(check.status)return res.status(check.status).json(check.body);
  const {id,firstName,lastName,email,phone,ownerInterest,ownerAddress}=check.fields;
  const readKey=process.env.PROPSTACK_PUBLIC_API_KEY||process.env.PROPSTACK_API_KEY;
  const writeKey=scopedPropstackKey('PROPSTACK_INQUIRY_API_KEY');
  if(ownerInterest){
    // Owner transport is released separately; buyer-only requests never need it.
    if(!ownerFlow)return res.status(503).json({error:'Die zusätzliche Bewertungsanfrage ist noch nicht freigeschaltet. Bitte kontaktieren Sie SLS direkt oder senden Sie nur die Kaufanfrage.',code:'OWNER_FLOW_NOT_RELEASED'});
    try{await ownerFlow.prepare()}catch{return res.status(503).json({error:'Die zusätzliche Bewertungsanfrage ist noch nicht verfügbar. Bitte kontaktieren Sie SLS direkt.',code:'OWNER_FLOW_NOT_RELEASED'})}
  }
  try{
    const statusId=await publicStatusId(readKey);
    const unit=await publicUnit(id,readKey,statusId);
    if(!unit)return res.status(404).json({error:'Objekt nicht verfügbar.'});

    const sourceId=await resolveInquirySource(writeKey);
    if(!sourceId){
      return res.status(503).json({
        error:'In Propstack fehlt noch die Kontaktquelle „SLS Website“ bzw. deren API-ID. Es wurde noch keine Portalanfrage ausgelöst.',
        code:'SOURCE_MISSING'
      });
    }

    const noteTypeId=await resolveWebsiteInquiryNoteType(writeKey);
    if(!noteTypeId){
      return res.status(503).json({
        error:'Die Propstack-Notiz-Kategorie „SLS Website Anfrage“ konnte mit den aktuellen API-Rechten nicht automatisch gelesen werden. Es wurde keine Anfrage ausgelöst.',
        code:'SLS_NOTE_TYPE_MISSING'
      });
    }

    const reference=String(unit.unit_id?.value??unit.unit_id??'').trim();
    const contactResolution=await resolveContactForInquiry(writeKey,{firstName,lastName,email,phone});
    if(contactResolution.conflict){
      return res.status(409).json({
        error:'Diese E-Mail-Adresse ist in Propstack bereits einem anderen Kontakt zugeordnet. Propstack erlaubt für zwei eigenständige Kontakte keine identische E-Mail-Adresse. Die vorhandenen Kontaktdaten wurden nicht verändert und es wurde keine Anfrage ausgelöst. Bitte für diese Person eine andere E-Mail-Adresse verwenden.',
        code:'CONTACT_IDENTITY_CONFLICT'
      });
    }

    const contactId=contactResolution.contactId;
    const verified=await propstack(`contacts/${contactId}`,writeKey);
    if(Number(verified?.id)!==contactId)throw new Error('Propstack contact verification failed');

    let existingDeals=[];
    let dealCheckAvailable=true;
    try{
      existingDeals=await dealsForContactAndProperty(writeKey,contactId,Number(id));
    }catch(error){
      dealCheckAvailable=false;
      logOperationalFailure('inquiry_deal_precheck_failed',error,'warn');
    }
    const hadDealBefore=existingDeals.length>0;

    const inquiryPayload={
      task:{
        title:'Anfrage über die SLS Website',
        note_type_id:noteTypeId,
        client_source_id:sourceId,
        client_ids:[contactId],
        property_ids:[Number(id)],
        broker_id:unit.broker_id||unit.broker?.id||undefined,
        body:[
          '<strong>Website-Anfrage über sls.de</strong>',
          `Objekt: ${html(reference||id)}`,
          `Name: ${html(firstName)} ${html(lastName)}`,
          `E-Mail: ${html(email)}`,
          `Telefon: ${html(phone)}`
        ].join('<br>')
      }
    };

    const inquiry=await propstack('tasks',writeKey,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(inquiryPayload)
    });

    // A successful POST alone does not establish that the website activity exists.
    // Never re-post the task or trigger our own email if Propstack is inconclusive.
    const keys=await verifyInquiryActivity(inquiry,{contactId,propertyId:id,sourceId,noteTypeId},
      path=>propstack(path,writeKey,{method:'GET'}));
    if(!keys)throw new Error('Unconfirmed inquiry activity');

    let ownerInquiryStatus=null;
    if(ownerInterest){
      try{
        const origin=ownerInquiryOrigin({id:Number(id),reference,title:unit.title?.value??unit.title,city:unit.city?.value??unit.city});
        const result=await ownerFlow.run({contactId,buyerPropertyId:Number(id),address:ownerAddress,contact:{firstName,lastName,email,phone},origin});
        ownerInquiryStatus=result.status;
      }catch{
        ownerInquiryStatus='review_required';
        logOperationalFailure('owner_inquiry_needs_review',new Error('Owner flow incomplete'));
      }
    }

    let deal=hadDealBefore?existingDeals[0]:null;
    if(!hadDealBefore&&dealCheckAvailable){
      try{
        deal=await waitForDeal(writeKey,contactId,Number(id));
      }catch(error){
        dealCheckAvailable=false;
        logOperationalFailure('inquiry_deal_postcheck_failed',error,'warn');
      }
    }
    return res.status(200).json({
      ok:true,
      status:'received',
      testMode:false,
      portalInquiryTriggered:true,
      contactId,
      inquiryId:keys.activityId,
      ownerInterest,
      ownerInquiryStatus,
      sourceId,
      noteTypeId,
      activityVerified:true,
      taskVerified:true,
      activitySourceId:sourceId,
      activityType:'Task',
      reference:reference||null,
      contactReused:contactResolution.reused===true,
      hadDealBefore,
      dealCheckAvailable,
      dealDetected:Boolean(deal),
      dealId:deal?.id||null,
      dealStageId:deal?.deal_stage_id||deal?.deal_stage?.id||null
    });
  }catch(error){
    logOperationalFailure('property_inquiry_failed',error);
    return res.status(502).json({ok:false,status:'review_required',portalInquiryTriggered:false,
      error:'Der Eingang Ihrer Anfrage konnte nicht bestätigt werden. Bitte senden Sie sie nicht erneut und kontaktieren Sie SLS.'});
  }
}

}
export const handler=createInquiryHandler({ownerFlow:createWebsiteOwnerServiceFlow()});
export function secureInquiry(inquiryHandler) {
  return withFormSecurity('propstack-test-inquiry',inquiryHandler,{submissionPolicy:{
    // Validate before looking up any previous receipt, including Meta payloads.
    beforeClaim:inspectInquiry,
    // Only the canonical false value can reach the live claim. Older versions
    // also wrote CRM tasks with true. Reserve/check that alias in the same claim.
    legacyPayload:body=>({...body,testMode:true}),
    // Even a cached 200 from before the task/activity cross-check can be
    // ambiguous. Keep the reservation but do not replay its receipt or Meta ID.
    allowReplay:(status,body)=>confirmedInquiry(status,body)&&body.taskVerified===true
  }});
}
export default secureInquiry(handler);
