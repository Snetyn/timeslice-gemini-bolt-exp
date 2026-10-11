import { useEffect, useState } from "react";
import { OverlayFrame } from "./OverlayFrame";
import { makeSessionPreset, type SessionPreset } from "../domain/sessionPreset";
import type { PersistedSessionActivity } from "../domain/sessionSnapshot";
import {
  listSessionPresets,
  saveSessionPreset,
  deleteSessionPreset,
} from "../data/sessionPresetRepository";
import { timerController } from "../lib/controller";

export function SessionPlanningTools({
  activities,
  totalMinutes,
  disabled,
  onLoad,
  onFit,
}: {
  activities: PersistedSessionActivity[];
  totalMinutes: number;
  disabled: boolean;
  onLoad: (preset: SessionPreset) => void;
  onFit: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [presets, setPresets] = useState<SessionPreset[]>([]);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<SessionPreset | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open)
      void listSessionPresets()
        .then(setPresets)
        .catch(() => setMessage("Could not load presets."));
  }, [open]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      if (disabled || !timerController.getSnapshot().isController)
        throw new Error("Use an editable Session in the controlling tab.");
      await action();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not update this plan.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ts-session-tools">
      <div className="flex flex-wrap gap-2">
        <button
          className="ts-tool-button"
          disabled={disabled}
          onClick={() => {
            setMessage("");
            setSelected(null);
            setOpen(true);
          }}
        >
          Session presets
        </button>
        <button
          className="ts-tool-button"
          disabled={disabled || busy}
          onClick={() => void run(onFit)}
        >
          Fit selected task estimates
        </button>
      </div>
      {message && !open && (
        <p role="status" className="mt-1 text-sm">
          {message}
        </p>
      )}
      <OverlayFrame
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        label="Session presets"
        closeOnEscape={!busy}
      >
        <div className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Session presets</h2>
            <button
              className="ts-tool-button"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          </div>
          <p className="text-sm text-slate-600">
            Save work layouts, duration, tags, locks and sub-activities—not
            elapsed work, task links or reward funds. Loading replaces the
            current draft; it never starts a timer.
          </p>
          <label className="block text-sm font-semibold">
            Preset name
            <input
              className="mt-1 min-h-11 w-full rounded border p-2 text-base"
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button
            className="ts-tool-button"
            disabled={busy || disabled || !name.trim()}
            onClick={() =>
              void run(async () => {
                await saveSessionPreset(
                  makeSessionPreset(name, totalMinutes, activities),
                );
                setPresets(await listSessionPresets());
                setName("");
                setMessage("Preset saved.");
              })
            }
          >
            Save current plan
          </button>
          <ul className="space-y-2">
            {presets.map((preset) => (
              <li key={preset.id} className="rounded border p-2">
                <strong className="block break-words">{preset.name}</strong>
                <p className="text-sm">
                  {preset.totalMinutes} min · {preset.activities.length}{" "}
                  activities
                </p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button
                    className="ts-tool-button"
                    disabled={busy || disabled}
                    onClick={() => setSelected(preset)}
                  >
                    Review & load
                  </button>
                  <button
                    className="ts-tool-button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Delete preset “${preset.name}”?`))
                        void run(async () => {
                          await deleteSessionPreset(preset.id);
                          setPresets(await listSessionPresets());
                          setSelected(null);
                        });
                    }}
                  >
                    Delete preset
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {!presets.length && (
            <p className="text-sm text-slate-600">No presets yet.</p>
          )}
          {selected && (
            <div className="rounded border border-amber-300 p-3 space-y-2">
              <p className="text-sm">
                Replace the current draft with “{selected.name}”? Existing task
                links are not carried over. Missing/archived tags are omitted.
              </p>
              <button
                className="ts-tool-button"
                disabled={busy || disabled}
                onClick={() =>
                  void run(async () => {
                    onLoad(selected);
                    setOpen(false);
                    setSelected(null);
                  })
                }
              >
                Replace draft
              </button>
              <button
                className="ts-tool-button ml-2"
                disabled={busy}
                onClick={() => setSelected(null)}
              >
                Keep current draft
              </button>
            </div>
          )}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </div>
      </OverlayFrame>
    </div>
  );
}
