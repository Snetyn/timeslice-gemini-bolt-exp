import { useEffect, useRef, useState } from "react";
import { connectExistingWatch, handoffId, loadKey, rpc } from "./WatchSendButton";

const ALPHABET="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const displayKey=(key:string)=>key.split("").map(c=>ALPHABET[ALPHABET.indexOf(c)^27]).join("");
const KEEP="keep";
type Choice={key:string;label:string;choices:[string,string][]};
const visibility:[string,string][]=[["phone","Follow session"],["show","Show"],["hide","Hide"]];
const controls:Choice[]=[
  {key:"theme",label:"Background",choices:[["dark","Dark"],["light","White"]]},
  {key:"vivid",label:"Colors",choices:[["standard","Standard"],["vivid","Vivid"]]},
  {key:"effect",label:"Center effect",choices:[["phone","Follow session"],["none","Off"],["expand","Expanding circle"],["rise","Bottom-up fill"],["liquid","Liquid"],["pulse","Pulse"],["drops","Drops"]]},
  {key:"source",label:"Fill by",choices:[["phone","Follow session"],["activity","Current activity"],["session","Entire session"],["seconds","60-second cycle"]]},
  {key:"hud",label:"Center HUD",choices:visibility},
  {key:"inner",label:"Inner activity ring",choices:visibility},
  {key:"outer",label:"Outer task ring (center fills)",choices:visibility},
  {key:"showCenterPercent",label:"Progress percentage",choices:visibility},
  {key:"showActivityTimer",label:"Activity timer",choices:visibility},
  {key:"showOverallTime",label:"Remaining time",choices:visibility},
  {key:"showMainProgress",label:"Main progress rings",choices:visibility},
  {key:"style",label:"Ring style",choices:[["phone","Follow session"],["default","Overall"],["segmented","Segments"],["dynamicColor","Elapsed colors"]]},
  {key:"aggregation",label:"Ring grouping",choices:[["phone","Follow session"],["activity","Activity"],["tag","Tags"]]},
  {key:"showSegmentLabels",label:"Activity names on ring",choices:visibility},
  {key:"tapSelectSegments",label:"Tap ring to select",choices:visibility},
  {key:"showAllocation",label:"Allocation ring",choices:visibility},
  {key:"stripes",label:"Completed stripes",choices:visibility},
  {key:"highlight",label:"Active segment highlight",choices:[["phone","Follow session"],["none","Off"],["pulse","Pulse"],["static","Static"]]},
];

export function WatchDisplayPanel(){
  const [values,setValues]=useState<Record<string,string>>({});
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState<{key:string;revision:number;id:string}|null>(null);
  const sending=useRef(false);
  const selected=controls.filter(c=>values[c.key]&&values[c.key]!==KEEP);
  const send=async(reset=false)=>{
    if(sending.current||(!reset&&!selected.length))return;
    sending.current=true;setBusy(true);setPending(null);setStatus("Sending display settings…");
    try{
      let key=loadKey();
      if(!key){key=await connectExistingWatch();localStorage.setItem("timeslice-checklist-watch-v1",JSON.stringify(key));}
      const patch:Record<string,string>={};
      if(reset){controls.forEach(c=>{if(c.key!=="theme"&&c.key!=="vivid")patch[c.key]="phone";});}
      else selected.forEach(c=>{patch[c.key]=values[c.key];});
      const id=handoffId(),k=displayKey(key);
      // Preserve an earlier display patch that the offline watch has not applied yet.
      const previous=await rpc("get",{p_key:k});
      const previousPatch=previous?.session?.options?.watchDisplay;
      if(Number(previous?.revision)>Number(previous?.received_revision||0)&&previousPatch?.version===1&&previousPatch.patch){
        for(const c of controls){const value=previousPatch.patch[c.key];if(!(c.key in patch)&&c.choices.some(([v])=>v===value))patch[c.key]=value;}
      }
      const result=await rpc("send",{p_key:k,p_session:{
        title:"Watch display",
        activities:[{name:"Display settings",minutes:1,color:"#64748b"}],
        options:{watchDisplay:{version:1,id,patch}}
      }});
      const revision=Number(result?.revision);
      if(!revision)throw Error("Server did not accept the display settings.");
      setPending({key:k,revision,id});
      setStatus("Sent · waiting for watch confirmation");
      setValues({});
    }catch(error){setStatus(error instanceof Error?error.message:"Unable to send display settings");}
    finally{sending.current=false;setBusy(false);}
  };
  useEffect(()=>{
    if(!pending)return;
    let cancelled=false,reading=false;
    const check=async()=>{
      if(cancelled||reading)return;reading=true;
      try{
        const result=await rpc("get",{p_key:pending.key});
        if(cancelled)return;
        if(Number(result?.revision)>pending.revision){setStatus("A newer display update replaced this one");setPending(null);}
        else if(Number(result?.received_revision)>=pending.revision&&result?.session?.options?.watchDisplay?.id===pending.id){
          setStatus("Applied on watch");setPending(null);
        }
      }catch{if(!cancelled)setStatus("Sent · waiting for watch to reconnect");}
      finally{reading=false;}
    };
    void check();const timer=window.setInterval(check,2000);
    return()=>{cancelled=true;window.clearInterval(timer);};
  },[pending]);
  return <details className="mx-auto mb-2 max-w-2xl rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800">
    <summary className="cursor-pointer font-semibold">Watch display settings</summary>
    <p className="mt-2 text-xs text-slate-500">Change the watch independently, even during a session. Unchanged fields keep their current watch settings.</p>
    <div className="mt-3 grid gap-2">
      {[
        {title:"Theme & center",keys:["theme","vivid","effect","source","hud","showCenterPercent","showActivityTimer","showOverallTime"]},
        {title:"Rings & activity colors",keys:["inner","outer","showMainProgress","style","aggregation","showSegmentLabels","showAllocation","stripes","highlight"]},
        {title:"Interaction",keys:["tapSelectSegments"]},
      ].map(group=><details className="ts-setting-group" key={group.title}><summary><span><strong>{group.title}</strong></span><span aria-hidden="true">›</span></summary><div className="ts-setting-body grid gap-3">
        {controls.filter(c=>group.keys.includes(c.key)).map(c=><label key={c.key} className="flex items-center justify-between gap-2">
          <span className="min-w-0 text-xs font-medium">{c.label}</span>
          <select className="min-h-11 max-w-[57%] rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs" value={values[c.key]||KEEP} onChange={e=>setValues(prev=>({...prev,[c.key]:e.target.value}))}>
            <option value={KEEP}>No change</option>
            {c.choices.map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
        </label>)}
      </div></details>)}
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-40" disabled={busy||!!pending||!selected.length} onClick={()=>void send()}>Apply to watch{selected.length? " ("+selected.length+")":""}</button>
      <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 disabled:opacity-40" disabled={busy||!!pending} onClick={()=>void send(true)}>Follow session UI</button>
      {pending&&<button type="button" className="text-xs underline" onClick={()=>{setPending(null);setStatus("Sent · watch will apply when online");}}>Stop waiting</button>}
    </div>
    {status&&<p role="status" className="mt-2 text-xs text-slate-600">{status}</p>}
  </details>;
}
