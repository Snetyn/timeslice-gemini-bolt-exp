// @ts-nocheck
import {useEffect,useRef,useState} from "react";
import {advanceSessionRun} from "../domain/sessionRun";
import {distributeEarlyCompletion} from "../lib/session";
import {createCloudEngine} from "../lib/cloudSession";
import {buildWatchSession,connectExistingWatch,handoffId,loadKey,rpc} from "./WatchSendButton";
import {saveSessionReport} from "../data/timerRepository";
import {applyActivitySessionTrace} from "../data/activitySessionRepository";

const engine=createCloudEngine(advanceSessionRun,distributeEarlyCompletion);
const fmt=(n)=>{const s=Math.floor(Math.abs(n||0));return (n<0?"+":"")+String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");};
const isCurrent=(r)=>r?.frame&&r.frame.status!=="archived";

export function CloudSessionPanel({activities,totalMinutes,settings,onExit,onReport,renderRing}){
  const [key,setKey]=useState(loadKey);
  const [remote,setRemote]=useState(null);
  const [now,setNow]=useState(Date.now);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [connected,setConnected]=useState(false);
  const current=useRef(null), pending=useRef(false), alive=useRef(true);
  const apply=(r)=>{if(!alive.current||!r)return;const next={...r,localAt:Date.now()};if(current.current&&(Number(next.revision)<Number(current.current.revision)||Number(next.revision)===Number(current.current.revision)&&Number(next.server_ms)<Number(current.current.server_ms)))return;current.current=next;setRemote(next);setConnected(true);setError("");};
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    if(!key)return;
    let closed=false,timer=0,reading=false;
    async function read(){if(closed||reading)return;reading=true;try{const r=await rpc("cloud_get",{p_key:key});if(!closed)apply(r);}catch(e){if(!closed){setConnected(false);setError("Cloud storage unavailable. Run the shared-session SQL migration first.");}}finally{reading=false;if(!closed)timer=window.setTimeout(read,1800);}}
    const refresh=()=>{clearTimeout(timer);void read();};
    void read();window.addEventListener("focus",refresh);window.addEventListener("online",refresh);document.addEventListener("visibilitychange",refresh);
    return()=>{closed=true;clearTimeout(timer);window.removeEventListener("focus",refresh);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[key]);
  useEffect(()=>{const t=window.setInterval(()=>setNow(Date.now()),200);return()=>window.clearInterval(t);},[]);
  async function connect(){try{setBusy(true);const k=await connectExistingWatch();localStorage.setItem("timeslice-checklist-watch-v1",JSON.stringify(k));setKey(k);}catch(e){setError(e.message||"Unable to connect watch.");}finally{setBusy(false);}}
  const projected=isCurrent(remote)?engine.project(remote.frame,Number(remote.server_ms)+Math.max(0,now-remote.localAt)):null;
  const active=projected?.activities[projected.index];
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
        const payload=buildWatchSession(activities,totalMinutes,settings);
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
          if(frame.status!=="finished"){latest=await rpc("cloud_cas",{p_key:key,p_expected_revision:latest.revision,p_frame:finished});apply(latest);if(!latest.accepted)throw Error("Session changed. Retry saving.");}
          const contexts=finished.plan.map(a=>({activityId:a.id,activityName:a.name,activityColor:a.color,activityDefinitionId:a.activityDefinitionId,taskOccurrenceId:a.taskOccurrenceId,tagIds:a.tags||[],sourceKey:a.sharedId?"shared:"+a.sharedId:"session:"+a.id,source:"session",kind:a.countUp?"count-up":"countdown"}));
          for(let i=0;i<finished.batches.length;i++){const b=finished.batches[i];await applyActivitySessionTrace({sourceTimerId:"cloud:"+finished.id,observedAtMs:b.observedAtMs,elapsedSeconds:b.elapsedSeconds,slices:b.slices,activities:contexts,currentActivity:null,continues:false},"cloud-trace:"+finished.id+":"+i);}
          const report=engine.report(finished);await saveSessionReport(report,finished.endedAt||t,"cloud:"+finished.id);
          next=engine.command(finished,t,"archive");
        }else next=engine.command(frame,t,action,id);
      }
      const result=await rpc("cloud_cas",{p_key:key,p_expected_revision:latest.revision,p_frame:next});apply(result);
      if(!result.accepted)throw Error("The other device changed the session first. Please retry.");
      if(action==="archive"){onReport?.();onExit();}
    }catch(e){setError(e.message||"Shared session update failed.");}finally{pending.current=false;setBusy(false);}
  }
  const lastTap=useRef(0);
  const cycle=()=>{if(!projected)return;for(let i=1;i<projected.activities.length;i++){const a=projected.activities[(projected.index+i)%projected.activities.length];if(!a.isCompleted&&!a.ownTimerCompleted){void mutate("select",a.id);return;}}};
  const btn="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-40";
  return <section className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-white p-4 text-slate-900">
    <div className="flex items-center justify-between gap-2"><h2 className="text-xl font-bold">Shared TimeSlice</h2><span className="text-xs text-slate-500">{connected?"Cloud connected":"Reconnecting…"}</span></div>
    {error&&<p role="status" className="mt-2 text-sm text-amber-700">{error}</p>}
    {!key?<button className={btn+" mt-3"} onClick={connect} disabled={busy}>Connect existing watch</button>:null}
    {!projected?<div className="py-6 text-center">
      <p className="mb-4 text-sm text-slate-600">Start the current plan in a shared session. Your phone may sleep or close, and the watch can continue controlling it.</p>
      <button className={btn+" bg-slate-900 text-white"} disabled={buttonBusy||!remote||!key||!activities.length} onClick={()=>mutate("create")}>Start shared session</button>
      <button className={btn+" ml-2"} disabled={busy} onClick={onExit}>Back</button>
    </div>:<>
      <div className="mt-3 flex flex-wrap gap-2">
        {projected.status!=="finished"?<>
          <button className={btn} disabled={buttonBusy} onClick={()=>mutate(projected.status==="paused"?"resume":"pause")}>{projected.status==="paused"?"Resume":"Pause"}</button>
          <button className={btn} disabled={buttonBusy||!active||active.isCompleted} onClick={()=>mutate("complete",active.id)}>Complete task</button>
          <button className={btn} disabled={buttonBusy} onClick={()=>{if(window.confirm("End the shared session and save its progress?"))mutate("end");}}>End session</button>
        </>:<button className={btn+" bg-emerald-100"} disabled={buttonBusy} onClick={()=>mutate("archive")}>Save session & return</button>}
      </div>
      <div style={{touchAction:settings.sessionDoubleTapCycle?"manipulation":"auto"}} onPointerUp={event=>{if(!settings.sessionDoubleTapCycle||projected.status==="finished"||event.target.closest?.("[data-segment-hit],button"))return;const t=Date.now();if(t-lastTap.current<350){lastTap.current=0;cycle();}else lastTap.current=t;}}>
        {renderRing(projected,engine.overall(projected),id=>mutate("select",id))}
        <div className="text-center py-2">
          <h3 className="font-bold text-xl">{projected.status==="finished"?"Session finished":active?.name}</h3>
          <div className="text-5xl font-mono font-bold my-2">{fmt(active?.timeRemaining)}</div>
          <div className="text-sm text-slate-500">Time Vault</div><div className="font-semibold text-green-600">{fmt(projected.vault)}</div>
        </div>
      </div>
      <div className="mt-3 space-y-1">
        {projected.activities.map(a=><button key={a.id} className={"w-full flex items-center justify-between rounded-md border p-2 text-sm "+(a.id===active?.id?"bg-blue-50 border-blue-200":"border-slate-200")} onClick={()=>mutate("select",a.id)} disabled={buttonBusy||a.isCompleted||a.ownTimerCompleted||projected.status==="finished"}><span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full" style={{background:a.color}}/>{a.name}</span><span>{a.isCompleted?"✓":fmt(a.timeRemaining)}</span></button>)}
      </div>
      <p className="text-xs text-slate-500 mt-3">{connected?"Safe to lock your phone. The session runs from shared timestamps.":"Timer is estimated offline; controls reconnect before saving changes."}</p>
    </>}
  </section>;
}
