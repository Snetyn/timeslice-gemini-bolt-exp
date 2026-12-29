// @ts-nocheck
import {useEffect,useRef,useState} from "react";
import {advanceSessionRun} from "../domain/sessionRun";
import {distributeEarlyCompletion} from "../lib/session";
import {linkedChecklistToken,sharedChecklistKey,checklistTaskId,checklistPending,withExplicitChecklistCompletion,reconcileChecklistFrame} from "../lib/checklistCloudBridge";
import {createCloudEngine} from "../lib/cloudSession";
import {buildWatchSession,connectExistingWatch,handoffId,loadKey,rpc} from "./WatchSendButton";
import {saveSessionReport} from "../data/timerRepository";
import {applyActivitySessionTrace} from "../data/activitySessionRepository";

const engine=createCloudEngine(advanceSessionRun,distributeEarlyCompletion);
const fmt=(n)=>{const s=Math.floor(Math.abs(n||0));return (n<0?"+":"")+String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");};
const CHECKLIST_API="https://kpqwkrxntneysggrpdwv.supabase.co/rest/v1/rpc/flow_checklist_";
async function checklistRpc(token,name,data={}){
  const abort=new AbortController(),timeout=window.setTimeout(()=>abort.abort(),9000);
  try{const r=await fetch(CHECKLIST_API+name,{method:"POST",headers:{apikey:"sb_publishable_bbGjSflkJlu_-oWvzsZNWQ_ctPGUdow","Content-Type":"application/json"},signal:abort.signal,body:JSON.stringify({...data,p_token:token})});if(!r.ok)throw Error("Checklist sync failed");const list=await r.json();if(!Array.isArray(list?.tasks))throw Error("Checklist unavailable");return list;}finally{window.clearTimeout(timeout);}
}
const isCurrent=(r)=>r?.frame&&r.frame.status!=="archived";
async function flowRpc(token,name,data={}){
  const abort=new AbortController(),timeout=window.setTimeout(()=>abort.abort(),10000);
  try{const r=await fetch(CHECKLIST_API.replace("flow_checklist_","flow_")+name,{method:"POST",headers:{apikey:"sb_publishable_bbGjSflkJlu_-oWvzsZNWQ_ctPGUdow","Content-Type":"application/json"},signal:abort.signal,body:JSON.stringify({...data,p_token:token,p_events:[]})});if(!r.ok)throw Error("Flow sync waiting");return await r.json();}finally{clearTimeout(timeout);}
}

export function CloudSessionPanel({activities,totalMinutes,settings,onExit,onReport,renderRing}){
  const [key,setKey]=useState(loadKey);
  const [remote,setRemote]=useState(null);
  const [now,setNow]=useState(Date.now);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [connected,setConnected]=useState(false);
  const [checkStatus,setCheckStatus]=useState("");
  const [historyStatus,setHistoryStatus]=useState("");
  const [flowStars,setFlowStars]=useState(null);
  const historyVersion=useRef(""),historyRequest=useRef(false),rewardAt=useRef(0);
  const checkRunning=useRef(false),checkAt=useRef(0);
  const current=useRef(null), pending=useRef(false), alive=useRef(true);
  const syncChecklist=async(r,k)=>{
    const token=linkedChecklistToken(),frame=r?.frame;
    if(!frame||frame.status==="archived"||!frame.activities.some(checklistTaskId)||!token||sharedChecklistKey(token)!==k||pending.current||checkRunning.current||Date.now()-checkAt.current<3400)return;
    checkRunning.current=true;checkAt.current=Date.now();
    try{
      let list=await checklistRpc(token,"get");
      if(!alive.current||linkedChecklistToken()!==token)return;
      const acknowledged=[];
      for(const id of checklistPending(frame)){
        if(!alive.current||linkedChecklistToken()!==token)return;
        const task=list.tasks.find(t=>t.id===id);
        if(task&&!task.done)list=await checklistRpc(token,"toggle",{p_id:id,p_done:true});
        acknowledged.push(id);
      }
      if(!alive.current||linkedChecklistToken()!==token||pending.current||current.current?.revision!==r.revision)return;
      const next=reconcileChecklistFrame(frame,list,acknowledged,engine,Number(r.server_ms));
      if(next){
        const result=await rpc("cloud_cas",{p_key:k,p_expected_revision:r.revision,p_frame:next});apply(result);
        if(!result.accepted){setCheckStatus("Checklist changed · reconciling");return;}
      }
      setCheckStatus("Checklist linked · explicit completions synced");
    }catch(e){if(alive.current)setCheckStatus("Checklist offline · pending checks retained");}
    finally{checkRunning.current=false;}
  };
  const syncHistory=async(r,k,required=false)=>{
    const token=linkedChecklistToken();
    if(!token||sharedChecklistKey(token)!==k){if(alive.current)setHistoryStatus("");return;}
    const stamp=k+":"+r?.revision;
    // Canonical data lives in the backend frame, not in this client's estimate.
    if(r?.frame&&(required||historyVersion.current!==stamp)){
      if(historyRequest.current&&!required)return;
      historyRequest.current=true;
      try{await flowRpc(token,"history_sync");historyVersion.current=stamp;if(alive.current)setHistoryStatus("Activity history synced");}
      catch(e){if(alive.current)setHistoryStatus("Activity history waiting · retry");if(required)throw Error("Previous session history is not saved. Reconnect and retry.");}
      finally{historyRequest.current=false;}
    }
    if(Date.now()-rewardAt.current>20000){rewardAt.current=Date.now();try{const summary=await flowRpc(token,"reward_sync");if(alive.current&&linkedChecklistToken()===token)setFlowStars(Number(summary.momentum_today)||0);}catch(e){}}
  };
  const apply=(r)=>{if(!alive.current||!r)return;const next={...r,localAt:Date.now()};if(current.current&&(Number(next.revision)<Number(current.current.revision)||Number(next.revision)===Number(current.current.revision)&&Number(next.server_ms)<Number(current.current.server_ms)))return;current.current=next;setRemote(next);setConnected(true);setError("");void syncHistory(next,key);};
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    if(!key)return;
    let closed=false,timer=0,reading=false;
    async function read(){if(closed||reading)return;reading=true;try{const r=await rpc("cloud_get",{p_key:key});if(!closed){apply(r);if(r?.frame?.status==="running"&&!pending.current){const finished=engine.project(r.frame,Number(r.server_ms));if(finished.status==="finished"){const result=await rpc("cloud_cas",{p_key:key,p_expected_revision:r.revision,p_frame:finished});if(!closed){apply(result);void syncChecklist(result,key);}return;}}void syncChecklist(r,key);}}catch(e){if(!closed){setConnected(false);setError("Connection unavailable. The shared clock continues from its last timestamp; reconnect to control it.");}}finally{reading=false;if(!closed)timer=window.setTimeout(read,1800);}}
    const refresh=()=>{clearTimeout(timer);void read();};
    void read();window.addEventListener("focus",refresh);window.addEventListener("online",refresh);document.addEventListener("visibilitychange",refresh);
    return()=>{closed=true;clearTimeout(timer);window.removeEventListener("focus",refresh);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[key]);
  useEffect(()=>{const t=window.setInterval(()=>setNow(Date.now()),200);return()=>window.clearInterval(t);},[]);
  async function connect(){try{setBusy(true);const k=await connectExistingWatch();localStorage.setItem("timeslice-checklist-watch-v1",JSON.stringify(k));setKey(k);}catch(e){setError(e.message||"Unable to connect watch.");}finally{setBusy(false);}}
  const projected=isCurrent(remote)?engine.project(remote.frame,Number(remote.server_ms)+Math.max(0,now-remote.localAt)):null;
  const active=projected?.activities[projected.index];
  const planned=projected?.plan.reduce((sum,a)=>sum+Math.max(0,a.plannedSeconds||0),0)||0;
  const remaining=projected?.activities.reduce((sum,a)=>sum+(a.countUp||a.isCompleted?0:Math.max(0,a.timeRemaining||0)),0)||0;
  const nextActivity=projected?[...projected.activities.slice(projected.index+1),...projected.activities.slice(0,projected.index)].find(a=>!a.isCompleted&&!a.ownTimerCompleted&&!a.manualOnly):null;
  const linkedCount=projected?.activities.filter(checklistTaskId).length||0;
  const pendingCount=projected?checklistPending(projected).length:0;
  const buttonBusy=busy||!connected;
  async function mutate(action,id){
    if(pending.current||!key)return;
    pending.current=true;setBusy(true);setError("");
    try{
      let latest=await rpc("cloud_get",{p_key:key});apply(latest);
      let frame,next;
      const t=Number(latest.server_ms);
      if(action==="create"){
        if(isCurrent(latest))throw Error("A shared session is already running. Continue it instead.");
        if(latest.frame)await syncHistory(latest,key,true);
        const payload=buildWatchSession(activities,totalMinutes,settings);
        const token=linkedChecklistToken();if(!token||sharedChecklistKey(token)!==key)payload.activities.forEach(a=>{a.checklistId=undefined;});
        payload.activities=payload.activities.map(a=>{const original=activities.find(x=>x.id===a.id);return {...a,activityDefinitionId:original?.activityDefinitionId,taskOccurrenceId:original?.taskOccurrenceId,sharedId:original?.sharedId};});
        next=engine.create(handoffId(),payload,t);
      }else{
        frame=latest.frame;
        if(!frame||frame.id!==current.current?.frame?.id||frame.status==="archived")throw Error("Session changed. Please try again.");
        const presented=projected;
        if(presented?.id!==frame.id)throw Error("Session changed. Please try again.");
        if(action==="archive"){
          const finished=engine.project(frame,t);
          if(finished.status!=="finished")throw Error("End the session before saving.");
          if(checklistPending(finished).length)throw Error("Checklist completions are pending. Keep the session open until the linked phone or watch syncs, then save.");
          if(frame.status!=="finished"){latest=await rpc("cloud_cas",{p_key:key,p_expected_revision:latest.revision,p_frame:finished});apply(latest);if(!latest.accepted)throw Error("Session changed. Retry saving.");}
          await syncHistory(latest,key,true);
          const contexts=finished.plan.map(a=>({activityId:a.id,activityName:a.name,activityColor:a.color,activityDefinitionId:a.activityDefinitionId,taskOccurrenceId:a.taskOccurrenceId,tagIds:a.tags||[],sourceKey:a.sharedId?"shared:"+a.sharedId:"session:"+a.id,source:"session",kind:a.countUp?"count-up":"countdown"}));
          for(let i=0;i<finished.batches.length;i++){const b=finished.batches[i];await applyActivitySessionTrace({sourceTimerId:"cloud:"+finished.id,observedAtMs:b.observedAtMs,elapsedSeconds:b.elapsedSeconds,slices:b.slices,activities:contexts,currentActivity:null,continues:false},"cloud-trace:"+finished.id+":"+i);}
          const report=engine.report(finished);await saveSessionReport(report,finished.endedAt||t,"cloud:"+finished.id);
          next=engine.command(finished,t,"archive");
        }else {next=engine.command(frame,t,action,id);next=withExplicitChecklistCompletion(frame,next,action,id,engine,t);}
      }
      const result=await rpc("cloud_cas",{p_key:key,p_expected_revision:latest.revision,p_frame:next});apply(result);
      if(!result.accepted)throw Error("The other device changed the session first. Please retry.");
      if(action==="archive"){onReport?.();onExit();}
    }catch(e){setError(e.message||"Shared session update failed.");}finally{pending.current=false;setBusy(false);}
  }
  const lastTap=useRef(0);
  const cycle=()=>{if(!projected)return;for(let i=1;i<projected.activities.length;i++){const a=projected.activities[(projected.index+i)%projected.activities.length];if(!a.isCompleted&&!a.ownTimerCompleted&&!a.manualOnly){void mutate("select",a.id);return;}}};
  const btn="rounded-xl border border-slate-600 px-4 py-3 text-sm font-semibold disabled:opacity-40";
  return <section className="ts-cloud-panel mx-auto max-w-2xl p-4 text-slate-100 shadow-xl">
    <div className="flex items-center justify-between gap-2"><h2 className="text-xl font-bold">TimeSlice · Shared</h2><span className={"rounded-full px-3 py-1 text-xs font-semibold "+(connected?"bg-emerald-950 text-emerald-300":"bg-amber-950 text-amber-300")}>{connected?"Cloud online":"Offline estimate"}</span></div>
    {error&&<p role="status" className="mt-2 text-sm text-amber-300">{error}</p>}
    {!key?<button className={btn+" mt-3"} onClick={connect} disabled={busy}>Connect existing watch</button>:null}
    {!projected&&key&&linkedChecklistToken()&&sharedChecklistKey(linkedChecklistToken())!==key?<button className={btn+" mt-3"} disabled={busy} onClick={()=>{const k=sharedChecklistKey(linkedChecklistToken());if(k){localStorage.setItem("timeslice-checklist-watch-v1",JSON.stringify(k));current.current=null;setRemote(null);setConnected(false);setKey(k);}}}>Use linked Checklist connection</button>:null}
    {!projected?<div className="py-6 text-center">
      <p className="mb-4 text-sm text-slate-300">Start the current plan in a shared session. Your phone may sleep or close, and the watch can continue controlling it.</p>
      <button className={btn+" bg-cyan-300 text-slate-950"} disabled={buttonBusy||!remote||!key||!activities.length} onClick={()=>mutate("create")}>Start shared session</button>
      <button className={btn+" ml-2"} disabled={busy} onClick={onExit}>Back</button>
    </div>:<>
      <div className="ts-cloud-hero" style={{touchAction:settings.sessionDoubleTapCycle?"manipulation":"auto"}} onPointerUp={event=>{if(!settings.sessionDoubleTapCycle||projected.status==="finished"||event.target.closest?.("[data-segment-hit],button"))return;const t=Date.now();if(t-lastTap.current<350){lastTap.current=0;cycle();}else lastTap.current=t;}}>
        <div className="ts-cloud-state">{projected.status==="finished"?"Finished":projected.status==="paused"?"Paused":"Working"} · {Math.min(projected.index+1,projected.activities.length)}/{projected.activities.length}</div>
        <h3>{projected.status==="finished"?"Session finished":active?.name}</h3>
        {renderRing(projected,engine.overall(projected),id=>mutate("select",id))}
        <div className="ts-cloud-clock" aria-label="Current activity time">{fmt(active?.timeRemaining)}</div>
        <div className="text-xs text-slate-300">{active?.countUp?"Elapsed":"Activity remaining"}</div>
        {nextActivity&&projected.status!=="finished"&&<div className="ts-cloud-next">Next · {nextActivity.name}</div>}
      </div>
      <div className="ts-cloud-buttons">
        {projected.status!=="finished"?<>
          <button className={btn+" ts-cloud-pause"} disabled={buttonBusy} onClick={()=>mutate(projected.status==="paused"?"resume":"pause")}>{projected.status==="paused"?"Resume":"Pause"}</button>
          <button className={btn+" ts-cloud-complete"} disabled={buttonBusy||!active||active.isCompleted||projected.activities.some(a=>a.parentActivityId===active.id&&!a.isCompleted)} onClick={()=>mutate("complete",active.id)}>✓ Complete task</button>
          <button className="ts-cloud-secondary disabled:opacity-40" disabled={buttonBusy||!nextActivity} onClick={()=>mutate("select",nextActivity.id)}>Next slice ›</button>
          <button className="ts-cloud-secondary disabled:opacity-40" disabled={buttonBusy} onClick={()=>{if(window.confirm("End the shared session and save its progress?"))mutate("end");}}>End session</button>
        </>:<button className={btn+" bg-emerald-200 text-slate-950 col-span-2"} disabled={buttonBusy} onClick={()=>mutate("archive")}>Save session & return</button>}
      </div>
      <div className="ts-cloud-metrics"><div><strong>{fmt(remaining)}</strong><span>Plan left</span></div><div><strong>{fmt(planned)}</strong><span>Allocated</span></div><div><strong className="text-emerald-300">{fmt(projected.vault)}</strong><span>Time Vault</span></div></div>
      <h3 className="text-sm font-bold mt-4 mb-2">Activities</h3>
      <div className="space-y-2">
        {projected.activities.map(a=><button key={a.id} className={"ts-cloud-activity "+(a.id===active?.id?"current ":"")+(a.isCompleted||a.ownTimerCompleted?"ended":"")} onClick={()=>mutate("select",a.id)} disabled={buttonBusy||a.id===active?.id||a.isCompleted||a.ownTimerCompleted||projected.status==="finished"} aria-current={a.id===active?.id?"true":undefined}><span><i style={{background:a.color}}/><span>{a.name}</span></span><span>{a.isCompleted||a.ownTimerCompleted?"Slice ended":fmt(a.timeRemaining)}<small>{a.countUp?"Count up":fmt(a.plannedSeconds)+" planned"}</small></span></button>)}
      </div>
      <p className="text-xs text-slate-300 mt-3" role="status">{linkedCount?(pendingCount?pendingCount+" Checklist completions pending":checkStatus||linkedCount+" Checklist tasks linked"):"Time allocations are independent of Checklist."}</p>
      <div className="flex items-center justify-between gap-2 mt-3 rounded-xl bg-slate-900/70 border border-slate-700 px-3 py-2 text-xs"><a className="text-cyan-200" href="https://snetyn.github.io/flow-timer-watch/checklist.html?phone=1&v=78" target="_blank" rel="noopener noreferrer">Flow ↗</a><span className="text-slate-300">{historyStatus||"History available when Flow is linked"}</span>{flowStars!==null&&<span className="text-amber-300">{flowStars} ★ today</span>}</div><p className="text-xs text-slate-400 mt-2">{connected?"Safe to lock your phone. The session runs from shared timestamps.":"Timer is estimated offline; controls reconnect before saving changes."}</p>
    </>}
  </section>;
}
