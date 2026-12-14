// A folder on this computer that the years are saved to by themselves, for browsers that let a page
// keep one (Chrome, Edge and the like; not Firefox or Safari). Optional: nothing here runs until a
// folder is connected. The same as the Habit Tracker's.
//
// IndexedDB stays the working copy, and the folder mirrors it: one money-tracker-<year>.json per
// year, in the backup's format. So a folder that's missing, or that the browser wants asked about
// again, never stands between the user and their ledger.
//
// Each year's content is remembered (as a hash) from when the two last agreed. Whichever side still
// matches it hasn't changed, so the other one wins; when neither does, the user is asked. Change
// times can't decide it: closing a year doesn't set them, and clocks differ between devices.

import { signal } from "@preact/signals";
import { exportYear, importYear, yearFileText } from "./backup";
import { dropSettings, getSetting, loadYear, setSetting, setSynced, setupOf } from "./db";
import { iraLimitOf, withChange } from "./setup";
import { changes, current, refreshYears, storeAndOpen, upgrade, years } from "./state";
import type { YearFile } from "./types";
import { validateYearFile } from "./validate";

export type FolderState =
  /** No folder is connected. */
  | { kind: "none" }
  /** There is one, not looked at yet since the app opened. */
  | { kind: "checking"; name: string }
  /** The browser wants the user to allow the folder again, which takes a click. */
  | { kind: "ask"; name: string }
  /** A change is on its way to the folder. */
  | { kind: "saving"; name: string }
  /** Everything is in the folder, but for the years in `problems`. */
  | { kind: "saved"; name: string }
  | { kind: "failed"; name: string; why: string };

/** A year that isn't in step with its file: most wait on the user. */
export type FolderProblem =
  /** The tracker's year and the file both changed since they last agreed. */
  | { kind: "differs"; year: number; file: YearFile }
  /** The file can't be read as that year. `stored`: the tracker has the year, so could replace it. */
  | { kind: "damaged"; year: number; errors: string[]; stored: boolean }
  /** The file changed, and is loaded once the form or dialog that's open closes. */
  | { kind: "waiting"; year: number }
  /** Reading or writing this one file failed (another program has it open, say). */
  | { kind: "failed"; year: number; why: string };

export const folderState = signal<FolderState>({ kind: "none" });
export const folderProblems = signal<FolderProblem[]>([]);

/** Which side to keep, when the user has been asked. */
export type Keep = "tracker" | "file";

export const folderSupported = () => typeof window !== "undefined" && "showDirectoryPicker" in window;

const SAVE_AFTER_MS = 1000;
const WAIT_MS = 2000;

/**
 * Something is open that was filled in from the year as it is: loading a file under it would let
 * Save put the old version back. Forms that change an existing item carry `data-editing`; one that
 * only adds doesn't, as it can stay open for a long time and has nothing old in it.
 */
const editing = () => typeof document !== "undefined" && document.querySelector("dialog[open], [data-editing]") !== null;

const ACCESS = { mode: "readwrite" } as const;

export const folderFileName = (year: number) => `money-tracker-${year}.json`;

/** The year a file in the folder is for, or null for any other file (a dated backup, say). */
export function yearOfFileName(name: string): number | null {
  const m = /^money-tracker-(\d{4})\.json$/.exec(name);
  return m ? Number(m[1]) : null;
}

/** JSON with every object's keys in order, so the same data always reads the same. */
function ordered(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === "object" && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v);
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * A hash of what a year holds. Left out: when it was exported or changed, so the same ledger on two
 * devices is the same, and the app-wide settings, which an import only uses where there are none.
 * An older year counts as brought up to date, with its IRA limit filled in, as opening and exporting
 * it do: neither is a change the user made.
 */
export async function contentHash(file: YearFile): Promise<string> {
  const data = { setup: setupOf(file), expenses: file.expenses, earnings: file.earnings, transfers: file.transfers };
  const older = upgrade(data);
  const { setup, ...entries } = older ? withChange(data, older) : data;
  const { lastChangedAt: _l, setupChangedAt: _s, ...rest } = setup;
  const bytes = new TextEncoder().encode(ordered({
    setup: { ...rest, iraLimit: iraLimitOf(setup) },
    expenses: [...entries.expenses].sort(byId),
    earnings: [...entries.earnings].sort(byId),
    transfers: [...entries.transfers].sort(byId),
  }));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type Read = { kind: "none" } | { kind: "ok"; file: YearFile } | { kind: "damaged"; errors: string[] };

async function readFile(dir: FileSystemDirectoryHandle, year: number): Promise<Read> {
  let text: string;
  try {
    text = await (await (await dir.getFileHandle(folderFileName(year))).getFile()).text();
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") return { kind: "none" };
    throw err;
  }
  // A first save cut short leaves the file made but empty: there's nothing in it to lose.
  if (!text.trim()) return { kind: "none" };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: "damaged", errors: ["It isn't valid JSON."] };
  }
  const check = validateYearFile(data);
  if (!check.ok) return { kind: "damaged", errors: check.errors };
  if (check.file.year !== year) return { kind: "damaged", errors: [`It holds ${check.file.year}, not ${year}.`] };
  return { kind: "ok", file: check.file };
}

/** The browser writes to a copy and swaps it in on close, so a save cut short leaves the old file whole. */
async function writeFile(dir: FileSystemDirectoryHandle, file: YearFile): Promise<void> {
  const handle = await dir.getFileHandle(folderFileName(file.year), { create: true });
  const out = await handle.createWritable();
  try {
    await out.write(yearFileText(file));
  } catch (err) {
    await out.abort().catch(() => undefined);
    throw err;
  }
  await out.close();
}

/** Bring one year and its file together. Returns what the user has to decide, if anything. */
async function syncYear(dir: FileSystemDirectoryHandle, year: number, keep?: Keep): Promise<FolderProblem | null> {
  const read = await readFile(dir, year);
  const stored = await exportYear(year);
  const agreed = (await getSetting("folderSynced"))?.[year];

  if (!stored) {
    // A year known before was deleted in the tracker: its file is left alone, and not loaded back.
    if (agreed !== undefined && keep !== "file") {
      if (agreed !== "") await setSynced(year, "");
      return null;
    }
    if (read.kind === "damaged") return { kind: "damaged", year, errors: read.errors, stored: false };
    return read.kind === "ok" ? loadFile(read.file, null, keep) : null;
  }

  const ours = await contentHash(stored);
  const save = async () => {
    await writeFile(dir, stored);
    await setSynced(year, ours);
    return null;
  };
  if (read.kind === "none" || keep === "tracker") return save();
  if (read.kind === "damaged") return { kind: "damaged", year, errors: read.errors, stored: true };
  const theirs = await contentHash(read.file);
  if (theirs === ours) {
    if (agreed !== ours) await setSynced(year, ours);
    return null;
  }
  if (keep === "file" || ours === agreed) return loadFile(read.file, ours, keep);
  if (theirs === agreed) return save();
  // Known from now on, so deleting the year here doesn't bring the file's back.
  if (agreed === undefined) await setSynced(year, "");
  return { kind: "differs", year, file: read.file };
}

/**
 * Put a file's year in the tracker, in turn with the changes being saved. `expected` is the hash of
 * the tracker's year when that was decided: if it changed since, nothing is loaded, and the change
 * itself brings the next sync, which decides again. It waits while something is being edited, unless
 * the user just chose the file.
 */
async function loadFile(file: YearFile, expected: string | null, keep?: Keep): Promise<FolderProblem | null> {
  if (!keep && editing()) return { kind: "waiting", year: file.year };
  const loaded = await storeAndOpen(async () => {
    if (!(await getSetting("folder"))) return false; // disconnected, or everything erased, meanwhile
    const now = await exportYear(file.year);
    if ((now && (await contentHash(now))) !== expected) return false;
    // Not a backup the user took, so the last one they did stays as it was.
    return (await importYear(file, { lastBackupAt: (await loadYear(file.year))?.setup.lastBackupAt })).ok;
  }, () => current.value?.setup.year ?? file.year);
  if (loaded) await setSynced(file.year, await contentHash(file));
  return null;
}

// One at a time, in this tab and in any other: two tabs share the one folder.
let running: Promise<unknown> = Promise.resolve();

function alone<T>(work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  const run = running.then(() => (locks ? (locks.request("money-tracker-folder", work) as Promise<T>) : work()));
  running = run.catch(() => undefined);
  return run;
}

function reason(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotFoundError") return "The folder isn't there: it may have been moved, renamed or deleted.";
    if (err.name === "NoModificationAllowedError") return "Another program is using the file.";
    if (err.name === "QuotaExceededError") return "The disk is full.";
  }
  return err instanceof Error ? err.message : String(err);
}

let timer: ReturnType<typeof setTimeout> | undefined;

async function syncAll(dir: FileSystemDirectoryHandle, choice?: { year: number; keep: Keep }): Promise<void> {
  const { name } = dir;
  try {
    if ((await dir.queryPermission(ACCESS)) !== "granted") {
      folderProblems.value = [];
      folderState.value = { kind: "ask", name };
      return;
    }
    // Listing the folder also tells one that's gone, which throws, from one with no files yet.
    const all = new Set<number>();
    for await (const file of dir.keys()) {
      const year = yearOfFileName(file);
      if (year !== null) all.add(year);
    }
    await refreshYears();
    for (const y of years.value) all.add(y.setup.year);
    const problems: FolderProblem[] = [];
    // Newest first: on a device with nothing stored, the first one loaded is the one that opens.
    for (const year of [...all].sort((a, b) => b - a)) {
      try {
        const problem = await syncYear(dir, year, choice?.year === year ? choice.keep : undefined);
        if (problem) problems.push(problem);
      } catch (err) {
        // One file in use elsewhere mustn't keep the other years from being saved.
        problems.push({ kind: "failed", year, why: reason(err) });
      }
    }
    if (problems.some((p) => p.kind === "waiting")) timer ??= setTimeout(() => void syncFolder(), WAIT_MS);
    folderProblems.value = problems;
    folderState.value = { kind: timer === undefined ? "saved" : "saving", name };
  } catch (err) {
    folderProblems.value = [];
    folderState.value = { kind: "failed", name, why: reason(err) };
  }
}

/** Bring the tracker and the folder together now. Does nothing without a folder. */
export function syncFolder(choice?: { year: number; keep: Keep }): Promise<void> {
  return alone(async () => {
    // Every change so far is read below, so one waiting to be saved needn't come back.
    clearTimeout(timer);
    timer = undefined;
    const dir = await getSetting("folder");
    if (dir) return syncAll(dir, choice);
    folderProblems.value = [];
    folderState.value = { kind: "none" };
  }).catch(failed);
}

/** Something went wrong before the folder itself was reached: say so, where one is connected. */
function failed(err: unknown): void {
  const s = folderState.value;
  if (s.kind !== "none") folderState.value = { kind: "failed", name: s.name, why: reason(err) };
}

/** Save to the folder shortly: a second after the first change, with whatever else changed by then. */
function syncSoon(): void {
  if (folderState.value.kind === "saved") folderState.value = { ...folderState.value, kind: "saving" };
  timer ??= setTimeout(() => void syncFolder(), SAVE_AFTER_MS);
}

/** Use this folder from now on. What was agreed with another one doesn't count here. */
export async function useFolder(dir: FileSystemDirectoryHandle): Promise<void> {
  await alone(async () => {
    const before = await getSetting("folder");
    if (!before || !(await before.isSameEntry(dir))) await dropSettings("folderSynced");
    await setSetting("folder", dir);
  });
  await syncFolder();
}

/** Ask for a folder and connect it. Call it from a click. Closing the picker changes nothing. */
export async function connectFolder(): Promise<void> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await window.showDirectoryPicker({ id: "money-tracker", ...ACCESS });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
    throw err;
  }
  await useFolder(dir);
}

/** Ask the browser for the folder again. Call it from a click. */
export async function reconnectFolder(): Promise<void> {
  try {
    const dir = await getSetting("folder");
    if (dir) await dir.requestPermission(ACCESS);
  } catch (err) {
    return failed(err);
  }
  await syncFolder();
}

/** Stop using the folder, with the last changes saved to it if they can be. Its files stay. */
export async function disconnectFolder(): Promise<void> {
  await syncFolder();
  await alone(() => dropSettings("folder", "folderSynced"));
  await syncFolder();
}

/** Whether there's a folder, before anything is shown, so nothing says otherwise while it's being read. */
export async function findFolder(): Promise<void> {
  const dir = folderSupported() ? await getSetting("folder").catch(() => undefined) : undefined;
  if (dir && folderState.value.kind === "none") folderState.value = { kind: "checking", name: dir.name };
}

/**
 * Start keeping the folder in step: now, after every change, when the tab is left (the last moment
 * to save) and when it, or its window, is come back to (the files may have changed). Call once,
 * when the app starts.
 */
export function startFolder(): void {
  if (!folderSupported()) return;
  void syncFolder();
  let first = true; // subscribing calls back once straight away
  changes.subscribe(() => {
    if (first) first = false;
    else syncSoon();
  });
  document.addEventListener("visibilitychange", () => void syncFolder());
  // A window left in view beside another never counts as hidden.
  window.addEventListener("focus", () => void syncFolder());
}
