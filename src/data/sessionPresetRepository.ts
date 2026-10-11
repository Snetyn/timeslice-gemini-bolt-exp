import { timeSliceDb, transact } from "./timesliceDb";
import { readSessionPreset, type SessionPreset } from "../domain/sessionPreset";
const prefix = "session-preset:";
export async function listSessionPresets() {
  const rows = await timeSliceDb.meta.where("id").startsWith(prefix).toArray();
  return rows
    .map((row) => readSessionPreset(row.value))
    .filter((preset): preset is SessionPreset => !!preset)
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function saveSessionPreset(preset: SessionPreset) {
  if (!readSessionPreset(preset)) throw new Error("Invalid preset.");
  await transact([], async (revision) => {
    await timeSliceDb.meta.put({
      id: prefix + preset.id,
      value: preset,
      revision,
      updatedAtMs: Date.now(),
    });
  });
}
export async function deleteSessionPreset(id: string) {
  await transact([], async () => {
    await timeSliceDb.meta.delete(prefix + id);
  });
}
