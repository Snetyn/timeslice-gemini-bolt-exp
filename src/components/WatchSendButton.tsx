import { useEffect, useState } from "react";
import { allocateSessionSeconds } from "../lib/session";
import { displayActivityColor } from "../domain/activityColor";

const API = "https://kpqwkrxntneysggrpdwv.supabase.co/rest/v1/rpc/timeslice_watch_";
const PUBLIC_KEY = "sb_publishable_bbGjSflkJlu_-oWvzsZNWQ_ctPGUdow";
const PAIR_KEY = "timeslice-editor-pair-v1";
const normalizeKey = (value: string) => value.replace(/[\s-]/g, "").toUpperCase();
const validKey = (value: string) => /^[A-Z2-7]{20}$/.test(value);

function loadKey() {
  try { return normalizeKey(JSON.parse(localStorage.getItem(PAIR_KEY) || '""')); }
  catch { return ""; }
}

function toHex(color: string) {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return "#64748b";
  context.fillStyle = "#64748b";
  context.fillStyle = color;
  return /^#[0-9a-f]{6}$/i.test(context.fillStyle) ? context.fillStyle : "#64748b";
}

function handoffId() {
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
        showActivityTimer: settings.showActivityTimer !== false,
        showOverallTime: settings.showOverallTime !== false,
        showAllocation: Boolean(settings.showCircularAllocation),
        stripes: settings.segmentShowCompletedStripes !== false,
        highlight: settings.segmentHighlightStyle || "pulse",
      },
    },
  };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 24000) throw new Error("The watch session is too large.");
  return payload;
}

async function rpc(name: string, data: object) {
  const response = await fetch(API+name, {
    method: "POST",
    headers: { apikey: PUBLIC_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("Watch sync error "+response.status);
  return response.json();
}

export function WatchSendButton({activities, totalMinutes, settings, disabledReason}: {
  activities: any[]; totalMinutes: number; settings: any; disabledReason?: string;
}) {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(loadKey);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!revision || !validKey(key)) return;
    let active = true;
    const check = async () => {
      try {
        const result = await rpc("get", {p_key:key});
        if (active && Number(result.received_revision) >= revision) {
          setStatus("Received by watch. Start when ready.");
          setRevision(0);
        }
      } catch { /* Continue waiting for the watch to reconnect. */ }
    };
    void check();
    const timer = window.setInterval(check, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [revision, key]);
  const send = async () => {
    if (disabledReason || busy || !validKey(key)) return;
    setBusy(true); setRevision(0); setStatus("Sending…");
    try {
      const session = buildWatchSession(activities, totalMinutes, settings);
      localStorage.setItem(PAIR_KEY, JSON.stringify(key));
      const result = await rpc("send", {p_key:key,p_session:session});
      if (!(Number(result.revision)>0)) throw new Error("Unexpected sync response.");
      setRevision(Number(result.revision));
      setStatus("Sent. Open TimeSlice on the watch to receive it.");
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not send session."); }
    finally { setBusy(false); }
  };
  return <div className="mt-3 space-y-3">
    <button type="button" className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50"
      onClick={() => {setOpen(true); if (validKey(key) && !disabledReason && !busy) void send();}} aria-expanded={open} disabled={busy}> {busy ? "Sending…" : "Send to Watch"}</button>
    {!open && validKey(key) && <button type="button" className="block mx-auto text-xs text-slate-500 underline" onClick={() => setOpen(true)}>Change paired watch</button>}
    {open && <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="text-sm font-semibold">Send current session</div>
      <p className="text-xs text-slate-600">Your activities, timing rules, colors and circular display settings are copied to the watch. Start the session there.</p>
      <label className="block text-xs font-medium text-slate-600" htmlFor="timeslice-watch-key">Watch pairing code</label>
      <input id="timeslice-watch-key" type="text" autoComplete="off" spellCheck={false} value={key} disabled={busy}
        placeholder="20-character code from Pair PC" className="w-full rounded-md border border-slate-300 bg-white p-2 text-sm uppercase"
        onChange={event => {setKey(normalizeKey(event.target.value));setRevision(0);}} />
      {disabledReason && <p className="text-sm text-amber-700">{disabledReason}</p>}
      <button type="button" className="w-full rounded-lg bg-slate-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
        disabled={busy || !validKey(key) || !!disabledReason} onClick={() => void send()}>{busy ? "Sending…" : "Send current session"}</button>
      {status && <p role="status" className="text-sm text-slate-700">{status}</p>}
    </div>}
  </div>;
}
