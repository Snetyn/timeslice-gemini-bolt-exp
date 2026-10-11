import { useRef, useState } from "react";
import { OverlayFrame } from "./OverlayFrame";
import { createInboxTask } from "../data/taskPlanningRepository";
import { timerController } from "../lib/controller";

export function InterruptionCapture({ returnTo }: { returnTo: string }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("5");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const duration = Number(minutes);
  const valid =
    !!title.trim() &&
    Number.isInteger(duration) &&
    duration >= 1 &&
    duration <= 779;
  return (
    <>
      <button
        className="ts-tool-button"
        type="button"
        onClick={() => {
          setTitle("");
          setMinutes("5");
          setMessage("");
          setOpen(true);
        }}
      >
        Capture for later
      </button>
      <OverlayFrame
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        label="Capture interruption"
        initialFocusRef={inputRef}
        closeOnEscape={!busy}
      >
        <form
          className="p-4 space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid || busy) return;
            if (!timerController.getSnapshot().isController) {
              setMessage("Use the controlling tab to capture a task.");
              return;
            }
            setBusy(true);
            setMessage("");
            void createInboxTask({
              title,
              kind: "one-off",
              baselineDurationSeconds: duration * 60,
            })
              .then(() => {
                setTitle("");
                setMessage(
                  "Saved to Tasks → Inbox. No timer or allocation was changed.",
                );
              })
              .catch((error) =>
                setMessage(
                  error instanceof Error
                    ? error.message
                    : "Could not save the task.",
                ),
              )
              .finally(() => setBusy(false));
          }}
        >
          <h2 className="text-lg font-semibold">Capture interruption</h2>
          <p className="text-sm text-slate-600">
            Put it in the existing Tasks Inbox, then return to your work. The
            current timer keeps its current running or paused state while you
            type.
          </p>
          <label className="block text-sm font-semibold">
            Task name
            <input
              ref={inputRef}
              className="mt-1 min-h-11 w-full rounded border p-2 text-base"
              value={title}
              maxLength={200}
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="block text-sm font-semibold">
            Estimate (minutes)
            <input
              className="mt-1 min-h-11 w-full rounded border p-2 text-base"
              type="number"
              inputMode="numeric"
              min={1}
              max={779}
              value={minutes}
              disabled={busy}
              onChange={(event) => setMinutes(event.target.value)}
            />
          </label>
          <p className="rounded bg-slate-50 p-3 text-sm">
            Return to: <strong>{returnTo || "your Session"}</strong>
          </p>
          {message && (
            <p className="text-sm" role="status">
              {message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              className="ts-tool-button"
              type="submit"
              disabled={!valid || busy}
            >
              {busy ? "Saving…" : "Save to Inbox"}
            </button>
            <button
              className="ts-tool-button"
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Return to Session
            </button>
          </div>
        </form>
      </OverlayFrame>
    </>
  );
}
