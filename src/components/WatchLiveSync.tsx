import { useEffect, useRef, useState } from "react";
import { buildWatchSession, connectExistingWatch, handoffId, loadKey, rpc } from "./WatchSendButton";

function channelKey(key: string, mask: number) {
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  return key.split("").map(c=>alphabet[alphabet.indexOf(c)^mask]).join("");
}
const LIVE_FLAG="timeslice-live-watch-enabled-v1";
const KEY="timeslice-checklist-watch-v1";
function readEnabled(){try{return localStorage.getItem(LIVE_FLAG)==="1";}catch{return false;}}

type Props={
  activities:any[]; totalMinutes:number; settings:any; currentIndex:number;
  active:boolean; paused:boolean; frozen?:boolean; overall:number; vaultSeconds:number; allowed:boolean; canStart:boolean;
  start:()=>void; pauseResume:()=>void; complete:(id:string)=>void; selectActivity?:(id:string)=>void;
};

export function WatchLiveSync(props:Props){
  const [enabled,setEnabled]=useState(readEnabled);
  const [key,setKey]=useState(loadKey);
  const [status,setStatus]=useState("");
  const [connecting,setConnecting]=useState(false);
  const latest=useRef(props);latest.current=props;
  const sessionId=useRef("");
  if(!sessionId.current)sessionId.current=handoffId();
  const lastFrame=useRef<any>(null);
  const lastCommand=useRef("");
  const generation=useRef(0);

  const snapshot=()=>{
    const p=latest.current;
    const frame:any=buildWatchSession(p.activities,p.totalMinutes,p.settings);
    frame.handoffId=sessionId.current;
    frame.activities=frame.activities.map((item:any,i:number)=>{
      const a=p.activities[i];
      const runningPlan=p.active||p.frozen;
      const psec=a.countUp?0:Math.max(0,Math.min(86400,Math.round(Number(runningPlan?(a.originalPlannedSeconds ?? (a.duration>0?a.duration*60:item.plannedSeconds)):item.plannedSeconds)||0)));
      return {...item,plannedSeconds:psec,minutes:Math.max(1,Math.min(480,Math.round(psec/60))),
        timeRemaining:runningPlan&&Number.isFinite(a.timeRemaining)?a.timeRemaining:psec,
        isCompleted:runningPlan&&!!a.isCompleted,ownTimerCompleted:runningPlan&&!!a.ownTimerCompleted,isRewardRest:!!a.isRewardRest,
        completedElapsedSeconds:Number.isFinite(a.completedElapsedSeconds)?a.completedElapsedSeconds:undefined,
      };
    });
    frame.options.live={
      enabled:true,sessionId:sessionId.current,stamp:Date.now(),active:p.active,
      paused:p.paused,overall:p.overall,vaultSeconds:p.vaultSeconds,currentIndex:Math.max(0,Math.min(frame.activities.length-1,p.currentIndex)),
      lastCommand:lastCommand.current,canStart:p.canStart,
    };
    if(new TextEncoder().encode(JSON.stringify(frame)).length>24000)throw new Error("Session too large for the watch.");
    return frame;
  };

  useEffect(()=>{
    const accept=(event:Event)=>{const k=(event as CustomEvent<string>).detail;if(!/^[A-Z2-7]{20}$/.test(k||""))return;setKey(k);setEnabled(true);setStatus("Waiting for watch to receive current session…");};
    const storage=(event:StorageEvent)=>{if(event.key===KEY){const next=loadKey();if(next)setKey(next);}};
    window.addEventListener("timeslice-watch-live-start",accept);window.addEventListener("storage",storage);
    return()=>{window.removeEventListener("timeslice-watch-live-start",accept);window.removeEventListener("storage",storage);};
  },[]);

  useEffect(()=>{
    if(!enabled||!key||!props.allowed)return;
    const run=++generation.current;
    let running=false;
    let timer=0;
    let lastSent="";
    let lastSentAt=0;
    let seen=0;
    let firstRevision=0,lastAckRevision=0,lastAckAt=0,lastCheckAt=0;
    const still=()=>generation.current===run;
    const poll=async()=>{
      if(running||!still())return;
      running=true;
      try{
        const command=await rpc("get",{p_key:channelKey(key,19)});
        if(!still())return;
        if(command?.revision>Math.max(seen,Number(command.received_revision)||0)){
          const c=command.session?.options?.liveCommand;
          const p=latest.current;
          if(c?.sessionId===sessionId.current&&typeof c.id==="string"&&c.id!==lastCommand.current&&Date.now()-c.stamp<15000&&Date.now()-c.stamp>=-5000){
            lastCommand.current=c.id;
            const current=p.activities[p.currentIndex];
            if(c.action==="start"&&!p.active&&p.canStart)p.start();
            else if(c.action==="pause"&&p.active&&!p.paused)p.pauseResume();
            else if(c.action==="resume"&&p.active&&p.paused)p.pauseResume();
            else if(c.action==="select"&&p.active&&typeof c.activityId==="string")p.selectActivity?.(c.activityId);
            else if(c.action==="complete"&&p.active&&current?.id===c.activityId&&!current.isCompleted&&!current.isRewardRest)p.complete(current.id);
          }
          seen=command.revision;
          await rpc("ack",{p_key:channelKey(key,19),p_revision:command.revision});
          if(!still())return;
        }
        const frame=snapshot();
        const semantic=JSON.stringify({...frame,options:{...frame.options,live:{...frame.options.live,stamp:0}}});
        if(semantic!==lastSent||Date.now()-lastSentAt>3500){
          const receipt=await rpc("send",{p_key:channelKey(key,11),p_session:frame});
          if(!(Number(receipt?.revision)>0))throw new Error("Watch server did not accept the session.");
          if(!firstRevision)firstRevision=Number(receipt.revision);
          if(!still())return;
          lastFrame.current=frame;lastSent=semantic;lastSentAt=Date.now();
        }
        if(Date.now()-lastCheckAt>2400){
          const watch=await rpc("get",{p_key:channelKey(key,11)});if(!still())return;lastCheckAt=Date.now();
          const ack=Number(watch?.received_revision)||0;
          if(firstRevision&&ack>=firstRevision&&ack>lastAckRevision){lastAckRevision=ack;lastAckAt=Date.now();}
        }
        if(still())setStatus(lastAckAt&&Date.now()-lastAckAt<12000?"Mirror · watch confirmed":"Waiting for watch · open TimeSlice on watch");
      }catch(e){if(still())setStatus(e instanceof Error?e.message:"Live sync unavailable");}
      finally{running=false;if(still())timer=window.setTimeout(poll,1200);}
    };
    void poll();
    return()=>{generation.current++;window.clearTimeout(timer);};
  },[enabled,key,props.allowed]);

  const toggle=async()=>{
    if(connecting)return;
    if(enabled){
      setEnabled(false);generation.current++;try{localStorage.setItem(LIVE_FLAG,"0");}catch{}
      const frame=lastFrame.current;
      if(frame&&key){try{await rpc("send",{p_key:channelKey(key,11),p_session:{...frame,options:{...frame.options,live:{...frame.options.live,enabled:false,stamp:Date.now()}}}});}catch{}}
      setStatus("Live sync off");return;
    }
    setConnecting(true);
    try{
      let k=key||loadKey();
      if(!k)k=await connectExistingWatch();
      try{localStorage.setItem(KEY,JSON.stringify(k));localStorage.setItem(LIVE_FLAG,"1");}catch{}
      setKey(k);setEnabled(true);setStatus("Connecting live…");
    }catch(e){setStatus(e instanceof Error?e.message:"Could not connect watch");}
    finally{setConnecting(false);}
  };
  const reconnect=async()=>{if(connecting)return;setConnecting(true);try{const k=await connectExistingWatch();localStorage.setItem(KEY,JSON.stringify(k));localStorage.setItem(LIVE_FLAG,"1");setKey(k);setEnabled(true);setStatus("Waiting for watch…");}catch(e){setStatus(e instanceof Error?e.message:"Could not connect watch");}finally{setConnecting(false);}};
  if(!props.allowed&&!enabled)return null;
  return <div className="mx-auto mb-2 flex max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm">
    <button type="button" disabled={connecting||(!enabled&&!props.allowed)} onClick={()=>void toggle()} className={enabled?"rounded-lg bg-emerald-100 px-3 py-2 font-semibold text-emerald-800":"rounded-lg border border-slate-300 px-3 py-2 font-semibold text-slate-800"}>
      {connecting?"Connecting…":enabled?"Live mirror: ON":"Live mirror (phone owns timer)"}
    </button>
    <span role="status" className="text-xs text-slate-600">{!props.allowed&&enabled?"Mirror paused outside Session mode":status}</span>
    {enabled&&status.includes("Waiting")&&<button type="button" className="text-xs underline text-slate-600" disabled={connecting} onClick={()=>void reconnect()}>Reconnect</button>}
  </div>;
}
