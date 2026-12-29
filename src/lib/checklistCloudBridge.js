// Shared cloud-session bridge. The checklist token stays on the paired device;
// cloud frames contain only linked task IDs, never the pairing secret.
export function sharedChecklistKey(token) {
  var raw=String(token||"").replace(/-/g,"").toLowerCase();
  if(!/^[a-f0-9]{32}$/.test(raw))return "";
  var alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",bits=0,value=0,out="";
  for(var i=0;i<raw.length;i+=2){value=(value<<8)|parseInt(raw.slice(i,i+2),16);bits+=8;while(bits>=5){bits-=5;out+=alphabet[(value>>bits)&31];}if(out.length>=20)return out.slice(0,20);}
  return "";
}
export function linkedChecklistToken() {
  try{var l=JSON.parse(localStorage.getItem("timeslice-flow-checklist-v1")||"{}");return l.enabled&&sharedChecklistKey(l.token)?l.token:"";}catch(e){return "";}
}
export function checklistTaskId(a) {
  var id=a&&a.checklistId;
  return typeof id==="string"&&id.length>0&&id.length<=160&&!/^e87ac0de/i.test(id)?id:"";
}
export function checklistPending(frame) {
  var allowed=(frame.plan||frame.activities||[]).map(checklistTaskId);
  var list=Array.isArray(frame.checklistPending)?frame.checklistPending:[];
  return list.filter(function(id,i){return !!id&&allowed.indexOf(id)!==-1&&list.indexOf(id)===i;});
}
export function withExplicitChecklistCompletion(raw,next,action,id,engine,t) {
  if(action!=="complete")return next;
  var before=engine.project(raw,t),a=before.activities[before.index];
  if(!a||a.id!==id||a.isCompleted||a.ownTimerCompleted||before.status==="finished"||before.status==="archived")return next;
  var linked=checklistTaskId(a),after=next.activities.filter(function(x){return x.id===id;})[0];
  if(!linked||!after||!after.isCompleted)return next;
  var ids=checklistPending(next);
  if(ids.indexOf(linked)===-1)ids.push(linked);
  var completed=Array.isArray(next.historyCompletions)?next.historyCompletions.slice():[];
  if(!completed.some(function(e){return e.taskId===linked&&e.activityId===id;}))completed.push({taskId:linked,activityId:id,at:Math.round(t)});
  return Object.assign({},next,{checklistPending:ids,historyCompletions:completed});
}
// Incoming checks are applied only to the current linked activity. A task whose
// allocation merely expired is NOT marked done by the clock.
export function reconcileChecklistFrame(raw, list, acknowledged, engine, t) {
  var before=checklistPending(raw),pending=before.filter(function(id){return acknowledged.indexOf(id)===-1;});
  var next=raw,projected=engine.project(raw,t),a=projected.activities[projected.index];
  var linked=checklistTaskId(a);
  if((projected.status==="running"||projected.status==="paused")&&linked&&!a.isCompleted&&!a.ownTimerCompleted&&
     list.tasks.some(function(task){return task.id===linked&&task.done===true;})&&
     !projected.activities.some(function(x){return x.parentActivityId===a.id&&!x.isCompleted;})){
    next=engine.command(raw,t,"complete",a.id);
  }
  if(next!==raw||pending.length!==before.length)return Object.assign({},next,{checklistPending:pending});
  return null;
}
