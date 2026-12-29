import { useEffect, useState } from "react";
import { allocateSessionSeconds } from "../lib/session";
import { linkedChecklistToken, sharedChecklistKey, checklistTaskId } from "../lib/checklistCloudBridge";
import { displayActivityColor } from "../domain/activityColor";

const API = "https://kpqwkrxntneysggrpdwv.supabase.co/rest/v1/rpc/timeslice_watch_";
const PUBLIC_KEY = "sb_publishable_bbGjSflkJlu_-oWvzsZNWQ_ctPGUdow";
const PAIR_KEY = "timeslice-checklist-watch-v1";
const BRIDGE = "https://snetyn.github.io/flow-timer-watch/timeslice/connect.html";
const BRIDGE_ORIGIN = "https://snetyn.github.io";
const normalizeKey = (value: string) => String(value || "").replace(/[\s-]/g, "").toUpperCase();
const validKey = (value: string) => /^[A-Z2-7]{20}$/.test(value);

export function loadKey() {
  try { const stored=normalizeKey(JSON.parse(localStorage.getItem(PAIR_KEY) || '""')); return validKey(stored)?stored:sharedChecklistKey(linkedChecklistToken()); }
  catch { return ""; }
}

function toHex(color: string) {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return "#64748b";
  context.fillStyle = "#64748b";
  context.fillStyle = color;
  return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : "#64748b";
}

export function handoffId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const s = Array.from(bytes).map(n => n.toString(16).padStart(2, "0")).join("");
  return s.slice(0,8)+"-"+s.slice(8,12)+"-"+s.slice(12,16)+"-"+s.slice(16,20)+"-"+s.slice(20);
}

export function buildWatchSession(activities: any[], totalMinutes: number, settings: any) {
  if (!activities.length || activities.length > 20) throw new Error("The watch supports 1–20 activities.");
  const allocations = allocateSessionSeconds(activities, Math.max(0, Math.round(totalMinutes * 60)));
  const items = activities.map(a => {
    const plannedSeconds = a.countUp ? 0 : allocations[a.id] || 0;
    if (!a.name?.trim()) throw new Error("Name every activity before sending.");
    if (plannedSeconds > 86400) throw new Error("Watch activities must be at most 24 hours.");
    return {
      id: String(a.id), name: a.name.trim().slice(0, 60),
      color: toHex(displayActivityColor(a.color || "#64748b", settings.colorIntensity === "vivid" ? "vivid" : "standard")),
      plannedSeconds, minutes: Math.max(1, Math.min(480, Math.round(plannedSeconds / 60))),
      countUp: Boolean(a.countUp), priority: Boolean(a.priority), isLocked: Boolean(a.isLocked),
      showOnBar: a.showOnBar !== false, manualOnly: Boolean(a.manualOnly),
      parentActivityId: a.parentActivityId || undefined,
      checklistId: linkedChecklistToken() ? checklistTaskId(a) || undefined : undefined,
      tags: Array.isArray(a.tags) ? a.tags.map(String).slice(0, 20) : [],
    };
  });
  if (!items.some(a => !a.manualOnly && (a.countUp || a.plannedSeconds > 0))) throw new Error("Allocate time to at least one activity.");
  const payload = {
    title: "TimeSlice session",
    engineVersion: 1,
    handoffId: handoffId(),
    activities: items,
    options: {
      overtimeMode: settings.overtimeType || "none",
      overtimeDrainStrategy: settings.overtimeDrainStrategy || "proportional",
      earlyCompletionPolicy: settings.earlyCompletionPolicy || "vault",
      earlyCompletionTargetId: settings.earlyCompletionTargetId || undefined,
      progressType: settings.activityProgressType || "drain",
      visual: {
        style: settings.progressBarStyle || "default",
        aggregation: settings.progressAggregationMode || "activity",
        showMainProgress: settings.showMainProgress !== false,
        showHUD: settings.circleShowHUD !== false,
        showActivityRing: settings.circleShowActivityRing !== false,
        showOuterRing: settings.circleShowOuterRing !== false,
        showCenterPercent: settings.circleShowPercent !== false,
        centerEffect: settings.circleCenterEffect || "none",
        centerSource: settings.circleCenterSource || "activity",
        showActivityTimer: settings.showActivityTimer !== false,
        showOverallTime: settings.showOverallTime !== false,
        showAllocation: Boolean(settings.showCircularAllocation),
        showSegmentLabels: settings.circleShowLabels === true,
        tapSelectSegments: settings.circleTapSelect === true,
        stripes: settings.segmentShowCompletedStripes !== false,
        highlight: settings.segmentHighlightStyle || "pulse",
      },
    },
  };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 24000) throw new Error("The watch session is too large.");
  return payload;
}

export function connectExistingWatch(): Promise<string> {
  return new Promise((resolve, reject) => {
    const nonce=handoffId();
    let popup: Window | null = null;
    let timer = 0;
    const finish = (error?: Error, key?: string) => {
      window.removeEventListener("message", receive);
      window.clearTimeout(timer);
      if (error) reject(error); else resolve(key!);
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== BRIDGE_ORIGIN || event.source !== popup || !event.data) return;
      if (event.data.type === "timeslice-watch-ready") {
        popup?.postMessage({type:"timeslice-watch-connect",nonce},BRIDGE_ORIGIN);
      } else if (event.data.nonce === nonce && event.data.type === "timeslice-watch-key" && validKey(event.data.key)) {
        finish(undefined,event.data.key);
      } else if (event.data.nonce === nonce && event.data.type === "timeslice-watch-error") {
        finish(new Error(String(event.data.message || "No existing watch connection.")));
      }
    };
    window.addEventListener("message", receive);
    popup=window.open(BRIDGE,"timeslice-watch-connect","popup,width=460,height=560");
    if (!popup) {finish(new Error("Allow the connection popup, then try again."));return;}
    timer=window.setTimeout(()=>finish(new Error("Connection timed out. Try opening TimeSlice in your normal browser.")),60000);
  });
}

export async function rpc(name: string, data: object) {
  const abort=new AbortController();const timeout=window.setTimeout(()=>abort.abort(),9000);
  try { const response = await fetch(API+name, {
    signal:abort.signal,
    method: "POST",
    headers: { apikey: PUBLIC_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("Watch sync error "+response.status);
  return await response.json();
  } finally {window.clearTimeout(timeout);}
}

export function WatchSendButton({activities, totalMinutes, settings, disabledReason}: {
  activities: any[]; totalMinutes: number; settings: any; disabledReason?: string;
}) {
  const [key,setKey]=useState(loadKey);
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState("");
  const [revision,setRevision]=useState(0);
  useEffect(() => {
    if (!revision || !validKey(key)) return;
    let active=true;
    const check=async()=>{
      try {
        const result=await rpc("get",{p_key:key});
        if(active&&Number(result.received_revision)>=revision){setStatus("Received on watch · start the watch-local session.");setRevision(0);}
      } catch { /* Wait for the watch to reconnect. */ }
    };
    void check();
    const timer=window.setInterval(check,5000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[revision,key]);
  const send=async(reconnect=false)=>{
    if(disabledReason||busy)return;
    if(!reconnect&&(()=>{try{return localStorage.getItem("timeslice-live-watch-enabled-v1")==="1";}catch{return false;}})()){setStatus("Turn off Live mirror before sending a watch-only plan, or use Shared session.");return;}
    setBusy(true);setRevision(0);setStatus("Sending…");
    try {
      const session=buildWatchSession(activities,totalMinutes,settings);
      let destination=key||loadKey();
      if(reconnect||!validKey(destination)){
        setStatus("Connecting through your existing checklist…");
        destination=await connectExistingWatch();
      }
      try {localStorage.setItem(PAIR_KEY,JSON.stringify(destination));}catch{}
      setKey(destination);
      if(reconnect){setStatus("Watch connection refreshed. Send a local plan or open Shared session.");return;}
      const shared=await rpc("cloud_get",{p_key:destination});
      if(shared?.frame&&shared.frame.status!=="archived") throw new Error("A shared session already exists. Continue or save it first.");
      session.activities.forEach(a=>{a.checklistId=undefined;}); // Local handoffs do not synchronize task completion.
      const result=await rpc("send",{p_key:destination,p_session:session});
      if(!(Number(result.revision)>0))throw new Error("Unexpected sync response.");
      
      setRevision(Number(result.revision));
      setStatus("Plan sent. Open TimeSlice on the watch; start it there. For shared control, use Shared session.");
    } catch(error){setStatus(error instanceof Error?error.message:"Could not send session.");}
    finally{setBusy(false);}
  };
  return <div className="mt-3 space-y-2">
    <button type="button" className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
      disabled={busy||!!disabledReason} onClick={()=>void send()}>{busy?"Sending…":"Send plan to watch (local)"}</button>
    {disabledReason&&<p className="text-sm text-amber-700">{disabledReason}</p>}
    {status&&<p role="status" className="text-center text-sm text-slate-700">{status}</p>}
    {validKey(key)&&<button type="button" className="block mx-auto text-xs text-slate-500 underline" disabled={busy||!!disabledReason} onClick={()=>void send(true)}>Reconnect watch</button>}
  </div>;
}
