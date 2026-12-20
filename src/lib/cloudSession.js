// Shared timestamp-based session reducer. Same code runs on phone and Tizen watch.
function createCloudEngine(advance, distribute) {
  function clone(x){return JSON.parse(JSON.stringify(x));}
  function add(map, id, n){map[id]=(map[id]||0)+n;}
  function merge(map,other){Object.keys(other||{}).forEach(function(id){add(map,id,other[id]);});}
  function eligible(a){return a&&!a.isCompleted&&!a.ownTimerCompleted;}
  function next(s){for(var k=1;k<=s.activities.length;k++){var i=(s.index+k)%s.activities.length;if(eligible(s.activities[i])&&!s.activities[i].manualOnly)return i;}return -1;}
  function finish(s,t){s.status="finished";s.endedAt=t;s.anchor=t;return s;}
  function create(id,payload,t){
    var ids=Object.create(null);payload.activities.forEach(function(a){if(typeof a.id!=="string"||!a.id||a.id==="__proto__"||a.id==="constructor"||a.id==="prototype"||ids[a.id])throw Error("Invalid activity ID");ids[a.id]=true;});
    var items=payload.activities.map(function(a){var b=clone(a);b.duration=b.plannedSeconds/60;b.timeRemaining=b.plannedSeconds;b.isCompleted=false;b.ownTimerCompleted=false;return b;});
    return {version:1,id:id,title:payload.title,activities:items,plan:clone(items),options:clone(payload.options||{}),status:"running",anchor:t,startedAt:t,index:0,vault:0,donor:-1,actual:{},overtime:{},donated:{},received:{},batches:[]};
  }
  function project(raw,t){
    var s=clone(raw);if(s.status!=="running")return s;
    var elapsed=Math.max(0,Math.floor((t-s.anchor)/1000));if(!elapsed)return s;
    var before=s.anchor,o=s.options||{};
    var r=advance({activities:s.activities,currentActivityIndex:s.index,elapsedSeconds:elapsed,overtimeMode:o.overtimeMode||"none",overtimeDrainStrategy:o.overtimeDrainStrategy||"proportional",earlyCompletionPolicy:o.earlyCompletionPolicy||"vault",earlyCompletionTargetId:o.earlyCompletionTargetId,vaultSeconds:s.vault,donorCursor:s.donor});
    s.activities=r.activities;s.index=r.currentActivityIndex;s.vault=r.vaultSeconds;s.donor=r.donorCursor;s.anchor=before+elapsed*1000;
    (r.activitySlices||[]).forEach(function(x){add(s.actual,x.activityId,x.durationSeconds);if(x.kind==="overtime")add(s.overtime,x.activityId,x.durationSeconds);});
    merge(s.donated,r.donatedSecondsById);merge(s.received,r.receivedSecondsById);
    if(r.activitySlices.length)s.batches.push({observedAtMs:s.anchor,elapsedSeconds:elapsed,slices:r.activitySlices});
    if(r.isComplete){var consumed=r.activitySlices.reduce(function(n,x){return Math.max(n,x.offsetSeconds+x.durationSeconds);},0);finish(s,before+consumed*1000);}
    return s;
  }
  function command(raw,t,action,id){
    var s=project(raw,t),a=s.activities[s.index],o=s.options||{};
    if(action==="archive"&&s.status==="finished"){s.status="archived";return s;}
    if(s.status==="finished"||s.status==="archived")return s;
    if(action==="pause"&&s.status==="running"){s.status="paused";s.anchor=t;return s;}
    if(action==="resume"&&s.status==="paused"){s.status="running";s.anchor=t;return s;}
    if(action==="end")return finish(s,t);
    if(action==="select"){
      for(var i=0;i<s.activities.length;i++)if(s.activities[i].id===id&&eligible(s.activities[i])){s.index=i;s.anchor=t;break;}return s;
    }
    if(action!=="complete"||!a||a.id!==id||!eligible(a)||s.activities.some(function(b){return b.parentActivityId===a.id&&!b.isCompleted;}))return s;
    var leftover=a.countUp?0:Math.max(0,a.timeRemaining);a.isCompleted=true;a.ownTimerCompleted=true;a.completedElapsedSeconds=s.actual[a.id]||0;if(!a.countUp)a.timeRemaining=0;
    function redistribute(activityId,seconds){if(!seconds)return;var r=distribute(s.activities,activityId,seconds,o.earlyCompletionPolicy||"vault",o.earlyCompletionTargetId);s.activities=r.activities;s.vault+=r.vaultSeconds;}
    redistribute(a.id,leftover);
    if(a.parentActivityId){var parent=s.activities.filter(function(b){return b.id===a.parentActivityId;})[0];if(parent&&!parent.isCompleted&&!s.activities.some(function(b){return b.parentActivityId===parent.id&&!b.isCompleted;})){var rest=Math.max(0,parent.timeRemaining);parent.isCompleted=true;parent.ownTimerCompleted=true;parent.timeRemaining=0;parent.completedElapsedSeconds=s.actual[parent.id]||0;redistribute(parent.id,rest);}}
    var idx=next(s);if(idx<0)return finish(s,t);s.index=idx;s.anchor=t;return s;
  }
  function overall(s){var total=s.plan.reduce(function(n,a){return n+a.plannedSeconds;},0),remaining=s.activities.reduce(function(n,a){return n+(a.countUp?0:Math.max(0,a.timeRemaining));},0);return total?Math.max(0,Math.min(100,(total-remaining)/total*100)):0;}
  function report(s){var rows=s.plan.map(function(a){var p=a.plannedSeconds,n=s.actual[a.id]||0;return {id:a.id,name:a.name,color:a.color,parentActivityId:a.parentActivityId,planned:p,actual:n,delta:n-p,pct:p?n/p*100:0,overtimeSeconds:s.overtime[a.id]||0,drainedSeconds:s.donated[a.id]||0,receivedOvertime:s.received[a.id]||0};});var totals={planned:0,actual:0,delta:0,pct:0,overtime:0,drained:0,received:0};rows.forEach(function(a){totals.planned+=a.planned;totals.actual+=a.actual;totals.overtime+=a.overtimeSeconds;totals.drained+=a.drainedSeconds;totals.received+=a.receivedOvertime;});totals.delta=totals.actual-totals.planned;totals.pct=totals.planned?totals.actual/totals.planned*100:0;return {rows:rows,totals:totals};}
  return {create:create,project:project,command:command,overall:overall,report:report};
}

export {createCloudEngine};
