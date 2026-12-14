// JSON import and export. The exported file is the real backup: it holds one whole year,
// in the same shape the importer and tools/notion_import.py produce.

import { getSetting, loadYear, putSetup, replaceYear, setSetting } from "./db";
import { localToday } from "./derive";
import { detectDevice, type Device } from "./device";
import { iraLimitOf, withChange, withUniqueAccountNames, withoutPeople } from "./setup";
import { PIN_SETTINGS, type FileSettings, type YearFile, type YearSetup } from "./types";
import { validateYearFile, type ValidationResult } from "./validate";

/** Build the backup file for a stored year, or null if the year isn't stored. */
export async function exportYear(year: number, now = new Date()): Promise<YearFile | null> {
  const stored = await loadYear(year);
  if (!stored) return null;
  // A closed year saved before people were dropped still holds them in storage; the backup leaves them out.
  const cleaned = withoutPeople(stored);
  const data = cleaned ? withChange(stored, cleaned) : stored;
  // Accounts sharing a name, in a closed year from before that was refused, would be refused on the way back in.
  const setup = withUniqueAccountNames(data.setup);
  const settings: FileSettings = {};
  const saved = await Promise.all(PIN_SETTINGS.map((key) => getSetting(key)));
  PIN_SETTINGS.forEach((key, i) => { if (saved[i]?.length) settings[key] = saved[i]; });
  return {
    app: "money-tracker",
    schema: 1,
    year,
    ...(setup.start ? { start: setup.start } : {}),
    exportedAt: now.toISOString(),
    ...(setup.lastChangedAt ? { lastChangedAt: setup.lastChangedAt } : {}),
    ...(setup.setupChangedAt ? { setupChangedAt: setup.setupChangedAt } : {}),
    ...(setup.closed ? { closed: true } : {}),
    accounts: setup.accounts,
    categories: setup.categories,
    tags: setup.tags,
    ...(setup.members ? { members: setup.members } : {}),
    expenses: data.expenses,
    earnings: data.earnings,
    transfers: data.transfers,
    budgets: setup.budgets,
    iraLimit: iraLimitOf(setup),
    ...(setup.iraBeforeStart !== undefined ? { iraBeforeStart: setup.iraBeforeStart } : {}),
    ...(Object.keys(settings).length ? { settings } : {}),
  };
}

/**
 * Validate parsed JSON and, if it is a valid year file, store it, replacing that year.
 * The file being imported is itself a backup, so it counts as the last backup, unless `kept` says
 * when that was (a connected folder's file isn't one).
 * Its app-wide settings are used only where this device has none yet, so restoring an old
 * year never undoes today's choices.
 */
export async function importYear(data: unknown, kept?: Pick<YearSetup, "lastBackupAt">): Promise<ValidationResult> {
  const result = validateYearFile(data);
  if (!result.ok) return result;
  const { file } = result;
  // A file without a usable export time (hand-made, say) still imports; it just isn't a dated backup.
  const exported = Date.parse(file.exportedAt);
  await replaceYear(file, kept ?? (Number.isNaN(exported) ? {} : { lastBackupAt: new Date(exported).toISOString() }));
  for (const key of PIN_SETTINGS) {
    const pinned = file.settings?.[key];
    if (pinned && (await getSetting(key)) === undefined) await setSetting(key, pinned);
  }
  return result;
}

/** Record that a year was just backed up, for the "last backup" reminder. */
export async function markBackedUp(year: number, at = new Date()): Promise<void> {
  const data = await loadYear(year);
  if (data) await putSetup({ ...data.setup, lastBackupAt: at.toISOString() });
}

/**
 * "money-tracker-2026_2026-10-25_21-30-05_chrome_linux.json": the year, then when the backup
 * was taken on the reader's own clock (UTC would date an evening's backup tomorrow in the
 * Americas), then the browser and system. The time is hyphenated because Windows won't have
 * a colon in a file name, and to the second so two backups on one day never overwrite each other.
 * A browser or system that can't be made out is left out.
 */
export function backupFileName(year: number, at: Date, device: Device): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const time = `${two(at.getHours())}-${two(at.getMinutes())}-${two(at.getSeconds())}`;
  const names = [device.browser, device.system].filter((x): x is string => !!x)
    .map((x) => x.toLowerCase().replace(/\s+/g, "-"));
  return [`money-tracker-${year}`, localToday(at), time, ...names].join("_") + ".json";
}

// --- Browser-only helpers ---

/** Read a user-picked file as JSON. Throws a readable message if it isn't JSON. */
export async function readJsonFile(file: File): Promise<unknown> {
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error(`"${file.name}" is not a valid JSON file.`);
  }
}

/** A year file as it is written out, by Backup and to a connected folder alike. */
export const yearFileText = (file: YearFile): string => JSON.stringify(file, null, 1);

/** Hand a year file to the browser to download under `name`. */
export function saveYearFile(file: YearFile, name: string): void {
  const blob = new Blob([yearFileText(file)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Give the browser a moment to start the download before freeing the blob.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Save a year file through the browser's download, then mark the year as backed up. */
export async function downloadYear(year: number): Promise<void> {
  const now = new Date();
  const file = await exportYear(year, now);
  if (!file) throw new Error(`There is no data for ${year}.`);
  saveYearFile(file, backupFileName(year, now, detectDevice()));
  await markBackedUp(year, now);
}
