import Dexie from "dexie";
import { normalizeFocusRest } from "../domain/focusRest";
import { normalizeActivitySessionRecord } from "../domain/activitySession";
import {
  normalizeLifeArea,
  normalizeActivityFolder,
  normalizeActivityDefinition,
} from "../domain/activityCatalog";
import {
  normalizeTaskOccurrence,
  normalizeDailyPlan,
} from "../domain/taskPlanning";
import { normalizePersistedSessionRun } from "../domain/sessionSnapshot";
import {
  timeSliceDb,
  WORKSPACE_REVISION_ID,
  type TimeSliceDatabase,
} from "./timesliceDb";

export const BACKUP_TABLES = [
  "settings",
  "sessionActivities",
  "dailyActivities",
  "tags",
  "templates",
  "categories",
  "counters",
  "timers",
  "sessionReports",
  "sessionRuns",
  "activitySessions",
  "lifeAreas",
  "activityFolders",
  "activityDefinitions",
  "decisionOpportunities",
  "decisionMomentum",
  "taskOccurrences",
  "dailyPlans",
  "compatibility",
  "meta",
] as const;
const ROLLBACK_ID = "backup:before-last-restore";
type Row = Record<string, unknown> & { id: string };
export type WorkspaceBackup = {
  format: "timeslice-workspace";
  version: 1;
  schemaVersion: 5;
  createdAt: string;
  tables: Record<string, Row[]>;
  checksum: string;
};
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const digest = async (value: unknown) => {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};
const bodyOf = ({ checksum: _checksum, ...body }: WorkspaceBackup) => body;
const validators: Record<string, (value: unknown) => unknown> = {
  activitySessions: normalizeActivitySessionRecord,
  lifeAreas: normalizeLifeArea,
  activityFolders: normalizeActivityFolder,
  activityDefinitions: normalizeActivityDefinition,
  taskOccurrences: normalizeTaskOccurrence,
  dailyPlans: normalizeDailyPlan,
};

export async function validateBackup(value: unknown): Promise<WorkspaceBackup> {
  if (
    !object(value) ||
    value.format !== "timeslice-workspace" ||
    value.version !== 1 ||
    value.schemaVersion !== 5 ||
    typeof value.createdAt !== "string" ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    !object(value.tables) ||
    typeof value.checksum !== "string"
  )
    throw new Error("Not a supported TimeSlice backup. Nothing was changed.");
  if (
    Object.keys(value.tables).length !== BACKUP_TABLES.length ||
    BACKUP_TABLES.some(
      (name) => !Array.isArray((value.tables as Record<string, unknown>)[name]),
    )
  )
    throw new Error("Backup tables are missing or unsupported.");
  for (const name of BACKUP_TABLES) {
    const ids = new Set<string>();
    for (const row of value.tables[name] as unknown[]) {
      if (
        !object(row) ||
        typeof row.id !== "string" ||
        !row.id ||
        ids.has(row.id) ||
        !Number.isInteger(row.revision) ||
        Number(row.revision) < 0 ||
        typeof row.updatedAtMs !== "number" ||
        !Number.isFinite(row.updatedAtMs)
      )
        throw new Error(`Invalid or duplicate record in ${name}.`);
      if (
        ![
          "activitySessions",
          "lifeAreas",
          "activityFolders",
          "activityDefinitions",
          "decisionOpportunities",
          "decisionMomentum",
          "taskOccurrences",
          "dailyPlans",
        ].includes(name) &&
        !("value" in row)
      )
        throw new Error(`Missing value in ${name}.`);
      if (name === "compatibility") {
        if (typeof row.value !== "string")
          throw new Error("Invalid compatibility data.");
        // Some compatibility keys are plain strings (dates and mode names).
        if (
          /^timeSlice(Activities|DailyActivities|Settings|SessionState|Flowmodoro|SingleActivityState|FocusRest)$/.test(
            row.id,
          )
        )
          JSON.parse(row.value);
        if (
          row.id === "timeSliceFocusRest" &&
          !normalizeFocusRest(JSON.parse(row.value))
        )
          throw new Error("Invalid Focus & Rest checkpoint.");
      }
      ids.add(row.id);
      if (validators[name] && !validators[name](row))
        throw new Error(`Invalid domain record in ${name}.`);
      if (name === "sessionRuns" && !normalizePersistedSessionRun(row.value))
        throw new Error("Invalid Session checkpoint.");
      if (
        name === "timers" &&
        (!object(row.value) ||
          !["idle", "running", "paused", "completed", "cancelled"].includes(
            String(row.value.status),
          ))
      )
        throw new Error("Invalid timer checkpoint.");
    }
  }
  const backup = value as WorkspaceBackup;
  if ((await digest(bodyOf(backup))) !== backup.checksum)
    throw new Error("Backup integrity check failed. Nothing was changed.");
  return backup;
}

export function assertNoActiveWork(tables: WorkspaceBackup["tables"]) {
  const active = (value: unknown) =>
    object(value) &&
    (["running", "paused", "active"].includes(String(value.status)) ||
      value.isTimerActive === true ||
      value.isActive === true ||
      value.isOnBreak === true);
  if (
    (tables.timers || []).some((row) => active(row.value)) ||
    (tables.activitySessions || []).some(active) ||
    (tables.sessionRuns || []).some(
      (row) => object(row.value) && active(row.value.snapshot),
    ) ||
    (tables.meta || []).some(
      (row) => row.id.startsWith("free-flow:run:") && active(row.value),
    )
  )
    throw new Error(
      "Finish or reset active and paused timers before backing up or restoring.",
    );
  for (const row of tables.compatibility || []) {
    if (
      ![
        "timeSliceSessionState",
        "timeSliceFlowmodoro",
        "timeSliceSingleActivityState",
        "timeSliceFocusRest",
        "timeSliceDailyActivities",
      ].includes(row.id)
    )
      continue;
    const value: unknown = JSON.parse(String(row.value));
    if (active(value) || (Array.isArray(value) && value.some(active)))
      throw new Error(
        "Finish or reset active work and breaks, then make a fresh backup.",
      );
  }
}

async function readTables(db: TimeSliceDatabase) {
  const entries = await Promise.all(
    BACKUP_TABLES.map(
      async (name) =>
        [
          name,
          ((await db.table(name).toArray()) as Row[]).filter(
            (row) => name !== "meta" || row.id !== ROLLBACK_ID,
          ),
        ] as const,
    ),
  );
  return Object.fromEntries(entries);
}
async function seal(
  tables: WorkspaceBackup["tables"],
): Promise<WorkspaceBackup> {
  const body = {
    format: "timeslice-workspace" as const,
    version: 1 as const,
    schemaVersion: 5 as const,
    createdAt: new Date().toISOString(),
    tables,
  };
  return { ...body, checksum: await digest(body) };
}
export async function exportWorkspace(db = timeSliceDb) {
  const tables = await db.transaction("r", db.tables, () => readTables(db));
  assertNoActiveWork(tables);
  return seal(tables);
}
export async function readRestoreSafetyCopy(db = timeSliceDb) {
  const value = (await db.meta.get(ROLLBACK_ID))?.value;
  return value ? validateBackup(value) : null;
}

/** One atomic replacement; a revision check prevents restoring over intervening work. */
export async function restoreWorkspace(
  value: unknown,
  expectedRevision: number,
  db = timeSliceDb,
  assertCanRestore: () => void = () => {},
) {
  const backup = await validateBackup(value);
  assertNoActiveWork(backup.tables);
  assertCanRestore();
  return db.transaction("rw", db.tables, async () => {
    const revision = Number(
      (await db.meta.get(WORKSPACE_REVISION_ID))?.value || 0,
    );
    if (revision !== expectedRevision)
      throw new Error(
        "Your workspace changed. Review the backup again before restoring.",
      );
    const before = await readTables(db);
    assertNoActiveWork(before);
    // Keep the complete pre-restore workspace in the same transaction, not just in a download.
    const safetyCopy = await Dexie.waitFor(seal(before));
    assertCanRestore();
    for (const name of BACKUP_TABLES) {
      await db.table(name).clear();
      if (backup.tables[name].length)
        await db.table(name).bulkPut(backup.tables[name]);
    }
    const nextRevision =
      Math.max(
        revision,
        Number(
          backup.tables.meta.find((row) => row.id === WORKSPACE_REVISION_ID)
            ?.value,
        ) || 0,
      ) + 1;
    await db.meta.put({
      id: ROLLBACK_ID,
      value: safetyCopy,
      revision: nextRevision,
      updatedAtMs: Date.now(),
    });
    await db.meta.put({
      id: WORKSPACE_REVISION_ID,
      value: nextRevision,
      revision: nextRevision,
      updatedAtMs: Date.now(),
    });
    assertCanRestore();
  });
}
