import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimeSliceDatabase, WORKSPACE_REVISION_ID } from "./timesliceDb";
import {
  exportWorkspace,
  restoreWorkspace,
  readRestoreSafetyCopy,
  validateBackup,
} from "./workspaceBackup";

describe("portable workspace backup", () => {
  let db: TimeSliceDatabase;
  beforeEach(async () => {
    vi.stubGlobal("crypto", webcrypto);
    db = new TimeSliceDatabase(`backup-${crypto.randomUUID()}`);
    await db.open();
    await db.meta.put({
      id: WORKSPACE_REVISION_ID,
      value: 2,
      revision: 2,
      updatedAtMs: 1,
    });
    await db.compatibility.put({
      id: "timeSliceSettings",
      value: JSON.stringify({ colorIntensity: "vivid" }),
      revision: 2,
      updatedAtMs: 1,
    });
    await db.meta.put({
      id: "session-preset:test",
      value: { name: "Morning" },
      revision: 2,
      updatedAtMs: 1,
    });
  });
  afterEach(async () => {
    await db.delete();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it("round-trips every table and retains the replaced workspace", async () => {
    const backup = await exportWorkspace(db);
    expect(await validateBackup(JSON.parse(JSON.stringify(backup)))).toEqual(
      backup,
    );
    expect(Object.keys(backup.tables)).toHaveLength(db.tables.length);
    await db.compatibility.put({
      id: "timeSliceSettings",
      value: '{"different":true}',
      revision: 3,
      updatedAtMs: 2,
    });
    await db.meta.put({
      id: WORKSPACE_REVISION_ID,
      value: 3,
      revision: 3,
      updatedAtMs: 2,
    });
    await restoreWorkspace(backup, 3, db);
    expect((await db.compatibility.get("timeSliceSettings"))?.value).toContain(
      "vivid",
    );
    expect((await db.meta.get("session-preset:test"))?.value).toEqual({
      name: "Morning",
    });
    const before = await readRestoreSafetyCopy(db);
    expect(before?.tables.compatibility[0].value).toBe('{"different":true}');
    expect((await db.meta.get(WORKSPACE_REVISION_ID))?.value).toBe(4);
    expect(
      (await exportWorkspace(db)).tables.meta.some(
        (row) => row.id === "backup:before-last-restore",
      ),
    ).toBe(false);
  });
  it("rejects corrupt, partial and duplicate-ID archives without writing", async () => {
    const backup = await exportWorkspace(db);
    const corrupt = structuredClone(backup);
    corrupt.tables.compatibility[0].value = "{}";
    await expect(restoreWorkspace(corrupt, 2, db)).rejects.toThrow("integrity");
    const duplicate = structuredClone(backup);
    duplicate.tables.meta.push(duplicate.tables.meta[0]);
    await expect(validateBackup(duplicate)).rejects.toThrow("duplicate");
    const partial = structuredClone(backup);
    delete partial.tables.tags;
    await expect(validateBackup(partial)).rejects.toThrow("missing");
    expect((await db.compatibility.get("timeSliceSettings"))?.value).toContain(
      "vivid",
    );
  });
  it("refuses stale confirmation and active/paused destination work", async () => {
    const backup = await exportWorkspace(db);
    await expect(restoreWorkspace(backup, 1, db)).rejects.toThrow("changed");
    await db.compatibility.put({
      id: "timeSliceSessionState",
      value: '{"isTimerActive":true,"isPaused":true}',
      revision: 2,
      updatedAtMs: 1,
    });
    await expect(restoreWorkspace(backup, 2, db)).rejects.toThrow(
      "active work",
    );
    await expect(exportWorkspace(db)).rejects.toThrow("active work");
  });
  it("refuses backup and restore while Focus & Rest is paused", async () => {
    const backup = await exportWorkspace(db);
    await db.compatibility.put({
      id: "timeSliceFocusRest",
      value: '{"status":"paused"}',
      revision: 2,
      updatedAtMs: 1,
    });
    await expect(exportWorkspace(db)).rejects.toThrow("active work");
    await expect(restoreWorkspace(backup, 2, db)).rejects.toThrow(
      "active work",
    );
  });
  it("rolls back all table replacements if an IndexedDB write fails", async () => {
    const backup = await exportWorkspace(db);
    await db.compatibility.put({
      id: "timeSliceSettings",
      value: '{"keep":true}',
      revision: 2,
      updatedAtMs: 1,
    });
    vi.spyOn(db.table("compatibility"), "bulkPut").mockRejectedValueOnce(
      new Error("disk full"),
    );
    await expect(restoreWorkspace(backup, 2, db)).rejects.toThrow("disk full");
    expect((await db.compatibility.get("timeSliceSettings"))?.value).toBe(
      '{"keep":true}',
    );
    expect(await readRestoreSafetyCopy(db)).toBeNull();
  });
  it("aborts atomically if controlling-tab authority is lost during restore", async () => {
    const backup = await exportWorkspace(db);
    await db.compatibility.put({
      id: "timeSliceSettings",
      value: '{"keep":true}',
      revision: 2,
      updatedAtMs: 1,
    });
    let checks = 0;
    await expect(
      restoreWorkspace(backup, 2, db, () => {
        if (++checks === 3) throw new Error("lost controller");
      }),
    ).rejects.toThrow("lost controller");
    expect((await db.compatibility.get("timeSliceSettings"))?.value).toBe(
      '{"keep":true}',
    );
    expect(await readRestoreSafetyCopy(db)).toBeNull();
  });
  it("rejects invalid domain records before replacing any tables", async () => {
    const backup = await exportWorkspace(db);
    backup.tables.taskOccurrences.push({
      id: "invalid",
      revision: 1,
      updatedAtMs: 1,
    });
    await expect(validateBackup(backup)).rejects.toThrow(
      "Invalid domain record",
    );
    expect((await db.meta.get(WORKSPACE_REVISION_ID))?.value).toBe(2);
  });
});
