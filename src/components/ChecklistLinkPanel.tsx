import { useEffect, useRef, useState } from "react";
import { sharedChecklistKey } from "../lib/checklistCloudBridge";
import { handoffId } from "./WatchSendButton";

const BASE = "https://kpqwkrxntneysggrpdwv.supabase.co/rest/v1/rpc/flow_checklist_";
const KEY = "sb_publishable_bbGjSflkJlu_-oWvzsZNWQ_ctPGUdow";
const ORIGIN = "https://snetyn.github.io";
const BRIDGE = ORIGIN + "/flow-timer-watch/timeslice/connect.html?v=checklist1";
const STORE = "timeslice-flow-checklist-v1";
type Task = {id:string;text:string;done:boolean;priority?:boolean};
type List = {title:string;tasks:Task[];updated_at?:string};
type Link = {token:string;enabled:boolean;plan:string;remote:string;pending:string[]};
type CapacityTask={id:string;text:string;done:boolean;priority:boolean;recurring:boolean;excluded:boolean;estimated:boolean;base:number;learn:boolean;samples:number;median:number|null;elapsed_ms:number;running:boolean};
type Capacity={day:string;end:number;reserve:number;tasks:CapacityTask[]};
const CAPACITY_URL=ORIGIN+"/flow-timer-watch/timeslice/capacity.html";
const capacityDay=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");};
async function getCapacity(token:string):Promise<Capacity>{
 const ac=new AbortController(),timeout=window.setTimeout(()=>ac.abort(),9000);
 try{const response=await fetch("https://kpqwkrxntneysggrpdwv.supabase.co/rest/v1/rpc/flow_day_capacity",{method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({p_token:token,p_day:capacityDay(),p_action:"get",p_data:{}}),signal:ac.signal,cache:"no-store"});
 if(!response.ok)throw new Error("Day capacity is unavailable.");const data=await response.json();if(!Array.isArray(data?.tasks))throw new Error("No saved capacity.");return data;
 }finally{window.clearTimeout(timeout);}
}
export function capacityMinutes(t:CapacityTask):number{
 const estimate=t.learn!==false&&t.samples>=2&&Number(t.median)>0?Number(t.median):Number(t.base)||10;
 const actual=Math.max(0,Number(t.elapsed_ms)||0)/60000;
 return Math.ceil(Math.max(actual>=estimate?5:1,estimate-actual));
}
export function makeCapacityPlan(capacity:Capacity,list:List,old:any[]){
 const rows=capacity.tasks.filter(t=>!t.done&&!t.excluded&&tasks(list).some(x=>x.id===t.id&&!x.done));
 const total=rows.reduce((n,t)=>n+capacityMinutes(t),0);const byId=new Map(rows.map(t=>[t.id,t]));
 const selected={...list,tasks:tasks(list).filter(t=>byId.has(t.id)&&!t.done)};
 const plan=makeChecklistPlan(selected,old,total).map(a=>{
 const t=byId.get(a.checklistId)!;const minutes=capacityMinutes(t);
 return {...a,percentage:minutes/total*100,duration:minutes,timeRemaining:minutes*60,originalPlannedSeconds:undefined,countUp:false,isLocked:false,color:t.recurring?"#a78bfa":t.priority?"#e9b65b":"#6396e8"};
 });return {plan,total};
}
const initial: Link = {token:"",enabled:false,plan:"",remote:"",pending:[]};
function restore(): Link {
  try {return {...initial,...JSON.parse(localStorage.getItem(STORE)||"{}")};} catch {return initial;}
}
function connect(): Promise<string> {
  return new Promise((resolve,reject)=>{
    const nonce=handoffId();
    let popup:Window|null=null, timer=0, repeat=0;
    const finish=(error?:Error,token?:string)=>{
      window.removeEventListener("message",receive);
      window.clearTimeout(timer);window.clearInterval(repeat);
      if(error)reject(error);else resolve(token!);
    };
    const request=()=>popup?.postMessage({type:"timeslice-checklist-connect",nonce},ORIGIN);
    const receive=(e:MessageEvent)=>{
      if(e.origin!==ORIGIN||e.source!==popup||!e.data)return;
      if(e.data.type==="timeslice-watch-ready"){request();return;}
      if(e.data.nonce!==nonce)return;
      if(e.data.type==="timeslice-checklist-token"&&/^[a-f0-9-]{36}$/i.test(e.data.token))finish(undefined,e.data.token);
      else if(e.data.type==="timeslice-checklist-error")finish(new Error(e.data.message));
    };
    window.addEventListener("message",receive);
    popup=window.open(BRIDGE,"timeslice-checklist-connect","popup,width=460,height=560");
    if(!popup){finish(new Error("Allow the connection popup, then try again."));return;}
    repeat=window.setInterval(request,600);
    timer=window.setTimeout(()=>finish(new Error("Connection timed out. Open the paired Checklist in this browser first.")),60000);
  });
}
async function rpc(token:string,name:string,data:object={}):Promise<List>{
  const abort=new AbortController(),timeout=window.setTimeout(()=>abort.abort(),9000);
  try{
  const response=await fetch(BASE+name,{signal:abort.signal,method:"POST",headers:{apikey:KEY,"Content-Type":"application/json"},body:JSON.stringify({...data,p_token:token})});
  if(!response.ok)throw new Error("Checklist sync failed ("+response.status+").");
  const result=await response.json();
  if(!result||!Array.isArray(result.tasks))throw new Error("No saved checklist found. Open your paired Checklist first.");
  return result;
  }finally{window.clearTimeout(timeout);}
}
const isExtra=(t:Task)=>t.id.startsWith("e87ac0de")&&t.text==="Extra accomplishment";
const tasks=(l:List)=>l.tasks.filter(t=>!isExtra(t));
export const planSignature=(a:any[])=>JSON.stringify(a.map(x=>[String(x.id),String(x.name),x.checklistId||""]));
const remoteSignature=(l:List)=>JSON.stringify(tasks(l).map(t=>[t.id,t.text,t.done,Boolean(t.priority)]));
const palette=["#3954cf","#089b92","#d38423","#a6539e","#78a523","#c84b61","#397da8","#8860c8"];
export function makeChecklistPlan(list:List,old:any[],total:number) {
  const available=tasks(list).filter(t=>!t.done);
  const oldById=new Map(old.filter(a=>a.checklistId).map(a=>[a.checklistId,a]));
  const next=available.map((t,i)=>{
    const saved=oldById.get(t.id);
    return saved ? {...saved,name:t.text,priority:Boolean(t.priority),isCompleted:false,ownTimerCompleted:false,completedElapsedSeconds:undefined,parentActivityId:undefined}
      : {id:"checklist:"+t.id,checklistId:t.id,name:t.text,priority:Boolean(t.priority),color:palette[i%palette.length],percentage:0,duration:0,timeRemaining:0,isCompleted:false,isLocked:false,countUp:false,showOnBar:true};
  });
  const timed=next.filter(a=>!a.countUp);
  const prior=timed.filter(a=>a.percentage>0);
  const fallback=prior.length?prior.reduce((sum,a)=>sum+a.percentage,0)/prior.length:1;
  const sum=timed.reduce((n,a)=>n+(a.percentage>0?a.percentage:fallback),0);
  return next.map(a=>{
    const percentage=a.countUp?0:(a.percentage>0?a.percentage:fallback)/sum*100;
    const duration=Math.max(0,total)*percentage/100;
    return {...a,percentage,duration,timeRemaining:a.countUp?0:Math.round(duration*60),originalPlannedSeconds:undefined};
  });
}

export function ChecklistLinkPanel(props:{activities:any[];setActivities:(a:any[])=>void;totalMinutes:number;setSessionDuration?:(minutes:number)=>void;currentIndex:number;active:boolean;frozen:boolean;allowed:boolean;complete:(id:string)=>void}){
  const [link,setLink]=useState(restore);
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const live=useRef(props);live.current=props;
  const current=useRef(link);current.current=link;
  const busyRef=useRef(false);
  const save=(patch:Partial<Link>)=>{
    const next={...current.current,...patch};current.current=next;
    try{localStorage.setItem(STORE,JSON.stringify(next));}catch{}
    setLink(next);
  };
  const apply=(list:List)=>{
    const p=live.current;
    const next=makeChecklistPlan(list,p.activities,p.totalMinutes);
    save({plan:planSignature(next),remote:remoteSignature(list),enabled:true});
    p.setActivities(next);
    setStatus(next.length?next.length+" open tasks linked":"No open checklist tasks");
  };
  const job=async(fn:()=>Promise<void>,visible=true)=>{
    if(busyRef.current)return;busyRef.current=true;if(visible)setBusy(true);
    try{await fn();}catch(e){setStatus(e instanceof Error?e.message:"Checklist offline");}
    finally{busyRef.current=false;if(visible)setBusy(false);}
  };
  const load=()=>void job(async()=>{
    if(!live.current.allowed||live.current.active||live.current.frozen)return;
    const token=current.current.token||await connect();
    save({token});
    // Reuse the already-approved Checklist pairing rather than asking for a second code.
    const key=sharedChecklistKey(token);if(key){try{const old=JSON.parse(localStorage.getItem("timeslice-checklist-watch-v1")||'""');if(!old)localStorage.setItem("timeslice-checklist-watch-v1",JSON.stringify(key));}catch{}}
    const list=await rpc(token,"get");
    if(live.current.active||live.current.frozen||!live.current.allowed)return;
    if(live.current.activities.length&&!window.confirm("Load the open Checklist tasks into the current TimeSlice plan? Existing linked activities retain their colors and relative allocations; the fixed total will be redistributed across the open tasks."))return;
    apply(list);
  });
  const loadCapacity=()=>void job(async()=>{
    if(!live.current.allowed||live.current.active||live.current.frozen||!live.current.setSessionDuration)return;
    const token=current.current.token||await connect();save({token});
    const key=sharedChecklistKey(token);if(key){try{const old=JSON.parse(localStorage.getItem("timeslice-checklist-watch-v1")||'""');if(!old)localStorage.setItem("timeslice-checklist-watch-v1",JSON.stringify(key));}catch{}}
    const cap=await getCapacity(token),list=await rpc(token,"get");
    const p=live.current;if(!p.allowed||p.active||p.frozen||!p.setSessionDuration)return;
    const {plan,total}=makeCapacityPlan(cap,list,p.activities);
    if(!plan.length)throw new Error("No open tasks in today's capacity plan.");
    if(plan.length>20||total>1440)throw new Error("Defer some tasks in Day capacity before creating a timed session (20 tasks / 24 hours max).");
    const now=new Date(),end=new Date(now);end.setHours(0,0,0,0);end.setMinutes(cap.end);const available=Math.max(0,Math.floor((end.getTime()-now.getTime())/60000)-cap.reserve);
    if(!window.confirm("Load "+plan.length+" shared tasks using "+total+" minutes of remaining estimates?"+(total>available?" The plan exceeds available task time by "+(total-available)+" minutes.":"")+" This replaces the idle TimeSlice plan only."))return;
    if(live.current.active||live.current.frozen||!live.current.allowed)return;
    save({plan:planSignature(plan),remote:remoteSignature(list),enabled:true});p.setSessionDuration(total);p.setActivities(plan);setStatus("Loaded "+plan.length+" tasks · "+total+" estimated minutes.");
  });
  // A timed slice expiring is not proof its checklist task was accomplished.
  // Only an explicit completion (including a watch command) is queued.
  useEffect(()=>{
    const complete=(event:Event)=>{
      const p=live.current,id=(event as CustomEvent).detail?.checklistId;
      if(!current.current.enabled||!current.current.token||!p.allowed||!(p.active||p.frozen)||typeof id!=="string"||!p.activities.some(a=>a.checklistId===id))return;
      save({pending:[...new Set([...current.current.pending,id])]});
    };
    window.addEventListener("timeslice-explicit-completion",complete);
    return()=>window.removeEventListener("timeslice-explicit-completion",complete);
  },[]);
  useEffect(()=>{
    if(!link.enabled||!link.token||!props.allowed)return;
    let stopped=false;
    const sync=()=>void job(async()=>{
      const token=current.current.token;
      if(!current.current.enabled||!token)return;
      let list=await rpc(token,"get");
      if(stopped||current.current.token!==token||!current.current.enabled)return;
      for(const id of [...current.current.pending]){
        const task=list.tasks.find(t=>t.id===id);
        if(task&&!task.done)list=await rpc(token,"toggle",{p_id:id,p_done:true});
        if(stopped||current.current.token!==token||!current.current.enabled)return;
        save({pending:current.current.pending.filter(x=>x!==id)});
      }
      const p=live.current;
      if(!p.allowed)return;
      if(p.active||p.frozen){
        if(p.active){
          const done=new Set(tasks(list).filter(t=>t.done).map(t=>t.id));
          const a=p.activities[p.currentIndex];const match=a&&a.checklistId&&!a.isCompleted&&done.has(a.checklistId)&&!p.activities.some(c=>c.parentActivityId===a.id&&!c.isCompleted)?a:null;
          if(match)p.complete(match.id);
        }
        setStatus("Linked · plan changes wait until timer ends");
        return;
      }
      if(p.activities.some(a=>a.isCompleted)){setStatus("Linked · load a fresh plan when ready");return;}
      if(planSignature(p.activities)!==current.current.plan){setStatus("Local plan edited · publish or reload");return;}
      if(remoteSignature(list)!==current.current.remote)setStatus("Checklist changed · load open tasks when you want to revise the timed plan.");
      else setStatus("Linked · checklist up to date");
    },false);
    sync();const interval=window.setInterval(sync,3500);
    window.addEventListener("focus",sync);window.addEventListener("online",sync);document.addEventListener("visibilitychange",sync);
    return()=>{stopped=true;window.clearInterval(interval);window.removeEventListener("focus",sync);window.removeEventListener("online",sync);document.removeEventListener("visibilitychange",sync);};
  },[link.enabled,link.token,props.allowed]);
  const publish=()=>void job(async()=>{
    const p=live.current;
    if(p.active||p.frozen||!p.allowed)return;
    const token=current.current.token;
    if(!token)throw new Error("Link Checklist first.");
    const latest=await rpc(token,"get");
    if(live.current.active||live.current.frozen||!live.current.allowed)return;
    const previousIds=new Set<string>((JSON.parse(current.current.plan||"[]") as any[][]).map(x=>String(x[2]||"")).filter(Boolean));
    const retainedIds=new Set(p.activities.map(a=>String(a.checklistId||"")));
    const removed=latest.tasks.filter(t=>!t.done&&!isExtra(t)&&previousIds.has(t.id)&&!retainedIds.has(t.id));
    if(removed.length&&remoteSignature(latest)!==current.current.remote)throw new Error("Checklist changed since the last sync. Reload before deleting linked items.");
    if(!window.confirm("Publish activity names to Checklist"+(removed.length?", removing "+removed.length+" deleted linked open task(s)":"")+"? Completed and unrelated tasks stay."))return;
    const merged=latest.tasks.filter(t=>!removed.some(x=>x.id===t.id)).map(t=>({...t}));
    const claimed=new Set<string>();
    const linked=p.activities.filter(a=>!a.isCompleted).map(a=>{
      const text=String(a.name||"").trim().slice(0,120);
      if(!text)throw new Error("Name each activity before publishing.");
      const match=merged.find(t=>!claimed.has(t.id)&&!isExtra(t)&&((a.checklistId&&t.id===a.checklistId)||(!a.checklistId&&!t.done&&t.text===text)));
      if(match){claimed.add(match.id);match.text=text;return {...a,checklistId:match.id};}
      const id=handoffId();claimed.add(id);merged.push({id,text,done:false,priority:Boolean(a.priority)});return {...a,checklistId:id};
    });
    if(merged.length>50)throw new Error("Checklist supports 50 entries; clear checked items first.");
    const fresh=await rpc(token,"get");
    if(fresh.updated_at!==latest.updated_at||JSON.stringify(fresh.tasks)!==JSON.stringify(latest.tasks))throw new Error("Checklist changed during publish. Try again.");
    if(live.current.active||live.current.frozen||!live.current.allowed||planSignature(live.current.activities)!==planSignature(p.activities))throw new Error("Plan changed during publish. Try again.");
    const saved=await rpc(token,"put",{p_title:latest.title||"Checklist",p_tasks:merged});
    if(live.current.active||live.current.frozen||planSignature(live.current.activities)!==planSignature(p.activities)){setStatus("Published · reload later to link the current plan");return;}
    const next=p.activities.map(a=>linked.find(x=>x.id===a.id)||a);
    save({plan:planSignature(next),remote:remoteSignature(saved)});
    p.setActivities(next);setStatus("Published · activities linked");
  });
  if(!props.allowed&&!link.enabled)return null;
  const locked=props.active||props.frozen||!props.allowed;
  const button="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-40";
  return <section className="mb-3 rounded-xl border border-slate-200 bg-white p-3 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex flex-wrap items-center gap-2"><button className={button+" font-semibold"} disabled={busy||locked} onClick={link.enabled?()=>{save({enabled:false,plan:"",remote:""});setStatus("Checklist unlinked");}:load}>{link.enabled?"Checklist sync: ON":"Link Checklist"}</button>
    {link.enabled&&<><button className={button} disabled={busy||locked} onClick={load}>Load open tasks</button><button className={button} disabled={busy||locked} onClick={publish}>Send tasks to Checklist</button></>}
    <button className={button+" font-semibold"} disabled={busy||locked||!props.setSessionDuration} onClick={loadCapacity}>Use capacity plan</button><a className={button+" font-semibold"} href={CAPACITY_URL+(link.token?"#token="+encodeURIComponent(link.token):"")} target="_blank" rel="noopener noreferrer">Day capacity ↗</a><a className="ml-auto text-xs underline" href="https://snetyn.github.io/flow-timer-watch/checklist.html?phone=1" target="_blank" rel="noopener">Open Checklist ↗</a></div><p className="mt-1 text-xs opacity-70" aria-live="polite">{status||"Link open Checklist tasks · assign their durations here"}</p>
  </section>;
}
