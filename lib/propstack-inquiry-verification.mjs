// POST /v1/tasks has two documented reply shapes. Never substitute the task
// ID for the separate activity ID. Only read an existing record on ambiguity.
// https://docs.propstack.de/reference/aktivitaeten
// https://docs.propstack.de/reference/task
// https://docs.propstack.de/reference/aktivitaeten-1
const record=value=>value!==null && typeof value==='object' && !Array.isArray(value);
const id=value=>{
  if(typeof value!=='number' && !(typeof value==='string' && /^[1-9]\d*$/.test(value)))return null;
  const n=Number(value);
  return Number.isSafeInteger(n)&&n>0?n:null;
};
const agrees=(value,expected)=>value==null||id(value)===expected;
// Each website inquiry is for exactly one buyer and one property. An
// additional ID in an association is not a match for this submission.
const exactLink=(values,expected)=>values==null||
  (Array.isArray(values)&&values.length===1&&id(values[0])===expected);

function consistent(item,expected) {
  const {taskId,activityId,sourceId,noteTypeId,contactId,propertyId}=expected;
  return record(item)&&
    (item.activatable_type==null||item.activatable_type==='Task')&&
    agrees(item.activity_id,activityId)&&agrees(item.task_id,taskId)&&agrees(item.activatable_id,taskId)&&
    agrees(item.source_id,sourceId)&&agrees(item.client_source_id,sourceId)&&
    agrees(item.note_type_id,noteTypeId)&&agrees(item.category_id,noteTypeId)&&
    agrees(item.client_id,contactId)&&agrees(item.property_id,propertyId)&&
    exactLink(item.client_ids,contactId)&&exactLink(item.property_ids,propertyId);
}
const nestedTasks=item=>[item.activatable,item.task].filter(value=>value!=null);
const consistentTask=(item,keys)=>consistent(item,keys)&&agrees(item.id,keys.taskId);

// The callback is a read-only transport. No retries of the originating POST.
// Missing or conflicting evidence must leave the existing reservation in place.
export async function verifyInquiryActivity(created,expected,read) {
  if(!record(created)||!record(expected))return null;
  const taskId=id(created.id);
  if(!taskId)return null;
  const task=Object.hasOwn(created,'activity_id')?created:await read('tasks/'+taskId);
  if(!record(task)||id(task.id)!==taskId)return null;
  const keys={
    taskId,activityId:id(task.activity_id),sourceId:id(expected.sourceId),
    noteTypeId:id(expected.noteTypeId),contactId:id(expected.contactId),propertyId:id(expected.propertyId)
  };
  if(!Object.values(keys).every(Boolean))return null;
  for(const response of new Set([created,task])){
    if(![response,...nestedTasks(response)].every(item=>consistentTask(item,keys)))return null;
  }

  const activity=await read('activities/'+keys.activityId);
  if(!record(activity)||id(activity.id)!==keys.activityId||activity.activatable_type!=='Task')return null;

  // A nested task can appear twice. Inspect the envelope and both supplied
  // objects independently. Never let a matching field hide a contradictory one.
  const nested=nestedTasks(activity);
  const items=[activity,...nested];
  if(!items.every(item=>consistent(item,keys)))return null;
  const links=[activity.activatable_id,activity.task_id,...nested.map(obj=>obj.id)];
  if(!links.some(value=>id(value)===taskId)||!links.every(value=>agrees(value,taskId)))return null;
  if(!items.some(item=>id(item.source_id)===keys.sourceId||id(item.client_source_id)===keys.sourceId))return null;
  return {taskId,activityId:keys.activityId};
}
