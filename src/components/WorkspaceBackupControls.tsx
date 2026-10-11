import { useState } from "react";
import { OverlayFrame } from "./OverlayFrame";
import {
  exportWorkspace,
  validateBackup,
  restoreWorkspace,
  readRestoreSafetyCopy,
  assertNoActiveWork,
  type WorkspaceBackup,
} from "../data/workspaceBackup";
import { readWorkspaceRevision } from "../data/timesliceDb";
import { appStorage, flushAppStorage } from "../lib/storage";
import { timerController } from "../lib/controller";

function download(backup: WorkspaceBackup, prefix = "timeslice-backup") {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(backup)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${prefix}-${backup.createdAt.slice(0, 10)}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function WorkspaceBackupControls({ active }: { active: boolean }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [candidate, setCandidate] = useState<{
    backup: WorkspaceBackup;
    revision: number;
  } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The operation failed. Nothing was restored.",
      );
    } finally {
      setBusy(false);
    }
  };
  const requireController = () => {
    if (!timerController.getSnapshot().isController)
      throw new Error("Use the controlling TimeSlice tab for this operation.");
    if (active)
      throw new Error("Finish or reset active and paused timers first.");
  };
  return (
    <section
      className="ts-data-tools"
      aria-labelledby="backup-heading"
      id="settings-backup"
    >
      <h3 id="backup-heading" className="text-base font-semibold">
        Backup & restore
      </h3>
      <p className="mt-1 text-sm text-slate-600">
        Your data stays on this device. Save a complete copy before changing
        browser, phone, or preview site. Finish active work first.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          className="ts-tool-button"
          disabled={busy || active}
          onClick={() =>
            void run(async () => {
              requireController();
              await flushAppStorage();
              download(await exportWorkspace());
              setMessage(
                "Backup downloaded. Keep it somewhere safe; it contains your personal data.",
              );
            })
          }
        >
          Export backup
        </button>
        <label
          className={`ts-tool-button ${busy || active ? "opacity-50" : ""}`}
        >
          Choose backup
          <input
            className="sr-only"
            type="file"
            accept=".json,application/json"
            disabled={busy || active}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void run(async () => {
                requireController();
                if (file.size > 32 * 1024 * 1024)
                  throw new Error(
                    "This backup exceeds the 32 MB import limit.",
                  );
                const backup = await validateBackup(
                  JSON.parse(await file.text()),
                );
                assertNoActiveWork(backup.tables);
                await flushAppStorage();
                setConfirmation("");
                setCandidate({
                  backup,
                  revision: (await readWorkspaceRevision()) || 0,
                });
              });
            }}
          />
        </label>
        <button
          className="ts-tool-button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const copy = await readRestoreSafetyCopy();
              if (!copy) throw new Error("No restore safety copy exists yet.");
              download(copy, "timeslice-before-restore");
              setMessage("Pre-restore safety copy downloaded.");
            })
          }
        >
          Export restore safety copy
        </button>
      </div>
      {message && (
        <p className="mt-2 text-sm" role="status">
          {message}
        </p>
      )}
      <OverlayFrame
        open={!!candidate}
        onClose={() => {
          if (!busy) setCandidate(null);
        }}
        label="Review backup restore"
        closeOnEscape={!busy}
      >
        <div className="p-4 space-y-3">
          <h2 className="text-lg font-semibold">
            Replace this device’s workspace?
          </h2>
          <p className="text-sm">
            Backup from{" "}
            {candidate
              ? new Date(candidate.backup.createdAt).toLocaleString()
              : ""}
            .{" "}
            {candidate
              ? Object.values(candidate.backup.tables).reduce(
                  (sum, rows) => sum + rows.length,
                  0,
                )
              : 0}{" "}
            records across all tables.
          </p>
          <p className="text-sm">
            This replaces—not merges—settings, plans, history, tags, presets and
            rewards. A complete safety copy is retained. The app reloads after a
            successful restore. Production and preview data are separate.
          </p>
          <label className="block text-sm font-medium">
            Type RESTORE to confirm
            <input
              className="mt-1 min-h-11 w-full rounded border p-2 text-base"
              value={confirmation}
              disabled={busy}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="off"
            />
          </label>
          {message && (
            <p role="alert" className="text-sm text-rose-700">
              {message}
            </p>
          )}
          <div className="flex gap-2">
            <button
              className="ts-tool-button"
              disabled={busy}
              onClick={() => setCandidate(null)}
            >
              Cancel
            </button>
            <button
              className="ts-tool-button"
              disabled={busy || confirmation !== "RESTORE"}
              onClick={() =>
                void run(async () => {
                  requireController();
                  if (!candidate) return;
                  await flushAppStorage();
                  requireController();
                  const requireRestoreAuthority = () => {
                    requireController();
                    if (!timerController.getSnapshot().supported)
                      throw new Error(
                        "Safe restore requires browser Web Locks. Use current Chrome or Samsung Internet on HTTPS and close other TimeSlice windows.",
                      );
                  };
                  await restoreWorkspace(
                    candidate.backup,
                    candidate.revision,
                    undefined,
                    requireRestoreAuthority,
                  );
                  appStorage.notifyWorkspaceReplaced();
                  window.location.reload();
                })
              }
            >
              {busy ? "Restoring…" : "Restore & reload"}
            </button>
          </div>
        </div>
      </OverlayFrame>
    </section>
  );
}
