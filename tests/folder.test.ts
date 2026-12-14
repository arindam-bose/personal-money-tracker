// A connected folder: which side wins when the tracker and a file differ, and that neither a
// missing folder, a damaged file nor a deleted year ever costs anyone their ledger. As in the Habit Tracker.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { exportYear, importYear } from "../src/backup";
import { getSetting, loadYear, putSetup } from "../src/db";
import { contentHash, disconnectFolder, folderProblems, folderState, reconnectFolder, syncFolder, useFolder, yearOfFileName } from "../src/folder";
import { closeYear, current, eraseEverything, openYear, pins, removeYear, saveEntry, startYear, storeAndOpen, switchYear } from "../src/state";
import type { Expense, YearFile } from "../src/types";
import { freshDb, sample } from "./helpers";

// A browser's folder handle can be stored in IndexedDB; a stand-in with methods can't, so it's kept here.
const kept = vi.hoisted(() => ({ folder: undefined as unknown, broken: false }));
vi.mock("../src/db", async (load) => {
  const db = await load<typeof import("../src/db")>();
  return {
    ...db,
    getSetting: async (key: never) => {
      if (kept.broken) throw new Error("no database");
      return key === "folder" ? kept.folder : db.getSetting(key);
    },
    setSetting: async (key: never, value: never) => (key === "folder" ? void (kept.folder = value) : db.setSetting(key, value)),
    dropSettings: (...keys: never[]) => {
      if (keys.includes("folder" as never)) kept.folder = undefined;
      return db.dropSettings(...keys);
    },
    eraseAll: () => {
      kept.folder = undefined;
      return db.eraseAll();
    },
  };
});

class FakeFolder {
  files = new Map<string, string>();
  permission: PermissionState = "granted";
  gone = false;
  writes = 0;
  /** A file another program has open. */
  locked = "";
  /** Runs once, after the next file is read: something happening at just the wrong moment. */
  afterRead: (() => Promise<unknown>) | null = null;
  constructor(readonly name: string) {}
  queryPermission = async () => this.permission;
  requestPermission = async () => (this.permission = "granted");
  isSameEntry = async (other: unknown) => other === this;
  async *keys() {
    if (this.gone) throw new DOMException("gone", "NotFoundError");
    yield* [...this.files.keys()];
  }
  async getFileHandle(name: string, options?: { create: boolean }) {
    if (this.gone || (!options?.create && !this.files.has(name))) throw new DOMException("gone", "NotFoundError");
    return {
      getFile: async () => ({
        text: async () => {
          const text = this.files.get(name)!;
          const then = this.afterRead;
          this.afterRead = null;
          await then?.();
          return text;
        },
      }),
      createWritable: async () => {
        if (name === this.locked) throw new DOMException("locked", "NoModificationAllowedError");
        let text = "";
        return {
          write: async (t: string) => void (text = t),
          close: async () => {
            this.files.set(name, text);
            this.writes++;
          },
          abort: async () => undefined,
        };
      },
    };
  }
  put(file: YearFile) {
    this.files.set(`money-tracker-${file.year}.json`, JSON.stringify(file));
  }
  year(year = 2026): YearFile {
    return JSON.parse(this.files.get(`money-tracker-${year}.json`)!) as YearFile;
  }
}

const connect = (f: FakeFolder) => useFolder(f as unknown as FileSystemDirectoryHandle);

const spent = (id: string, extra: Partial<Expense> = {}): Expense => ({ ...sample().expenses[0]!, id, date: "2026-02-01", item: id, ...extra });
/** The sample year with these expenses on top. */
const year = (...ids: string[]): YearFile => ({ ...sample(), expenses: [...sample().expenses, ...ids.map((id) => spent(id))] });
const add = (id: string) => saveEntry({ kind: "expense", entry: spent(id) });
const added = (list: Expense[] | undefined) => list?.map((e) => e.id).filter((id) => id.startsWith("new")).sort();
const here = async () => added((await loadYear(2026))?.expenses);
const inFile = () => added(folder.year().expenses);

let folder: FakeFolder;
async function reset() {
  kept.folder = undefined;
  await freshDb();
  current.value = null;
  folder = new FakeFolder("Money");
}
afterEach(() => vi.unstubAllGlobals());
beforeEach(reset);

/** The sample year stored, open, and saved to the folder. */
async function connected() {
  await importYear(sample());
  await openYear(2026);
  await connect(folder);
}

it("only takes its own year files, not dated backups", () => {
  expect(yearOfFileName("money-tracker-2026.json")).toBe(2026);
  for (const name of ["money-tracker-2026_2026-11-11_21-30-05_chrome_linux.json", "habit-tracker-2026.json", "money-tracker-2026 (1).json"]) {
    expect(yearOfFileName(name)).toBeNull();
  }
});

it("takes the same ledger as the same, whatever the order, export time and change times", async () => {
  const a = year("new1", "new2");
  const b = { ...year("new2", "new1"), exportedAt: "2026-12-01T00:00:00Z", lastChangedAt: "2026-12-01T00:00:00Z" };
  expect(await contentHash(a)).toBe(await contentHash(b));
  expect(await contentHash({ ...a, closed: true })).not.toBe(await contentHash(a));
  expect(await contentHash({ ...a, iraLimit: 1 })).not.toBe(await contentHash(a));
  expect(await contentHash(year("new1"))).not.toBe(await contentHash(a));
  expect(await contentHash({ ...a, budgets: { default: {} } })).not.toBe(await contentHash(a));
});

it("doesn't take bringing an older year up to date for a change", async () => {
  // No Uncategorized categories and no IRA limit: opening adds the first, exporting the second.
  const { iraLimit: _i, ...old } = sample();
  await importYear(old);
  await openYear(2026);
  const exported = (await exportYear(2026))!;
  expect(exported.categories.expense.length).toBeGreaterThan(old.categories.expense.length);
  expect(exported.iraLimit).toBeDefined();
  expect(await contentHash(exported)).toBe(await contentHash(old));
  // So the same old file in the folder raises no question, and neither does loading one.
  folder.put(old);
  await connect(folder);
  expect(folderProblems.value).toEqual([]);
  expect(folder.writes).toBe(0);
  await reset();
  folder.put(old);
  await connect(folder);
  await syncFolder();
  expect(current.value!.setup.year).toBe(2026);
  expect(folder.writes).toBe(0);
});

it("saves every year to a new folder, in the backup's format", async () => {
  await connected();
  expect([...folder.files.keys()]).toEqual(["money-tracker-2026.json"]);
  expect({ ...folder.year(), exportedAt: "" }).toEqual({ ...(await exportYear(2026)), exportedAt: "" });
  expect(folderState.value).toEqual({ kind: "saved", name: "Money" });
});

it("loads the folder's years on a device with nothing stored, pins included", async () => {
  folder.put({ ...year("new1"), settings: { pinnedTags: ["t_x"] } });
  await connect(folder);
  expect(current.value?.setup.year).toBe(2026);
  expect(await here()).toEqual(["new1"]);
  expect(pins.pinnedTags.value).toEqual(["t_x"]);
  expect(folder.writes).toBe(0);
});

it("writes a change made here, and writes nothing when nothing changed", async () => {
  await connected();
  await syncFolder();
  expect(folder.writes).toBe(1);
  await add("new1");
  await syncFolder();
  expect(inFile()).toEqual(["new1"]);
  expect(folder.writes).toBe(2);
});

it("loads a change made to the file", async () => {
  await connected();
  folder.put(year("new1"));
  await syncFolder();
  expect(added(current.value!.expenses)).toEqual(["new1"]);
  expect(folderProblems.value).toEqual([]);
});

it("saves closing a year, which sets no change time", async () => {
  await connected();
  await closeYear();
  await syncFolder();
  expect(folder.year().closed).toBe(true);
  expect(folder.files.has("money-tracker-2027.json")).toBe(true);
});

it("asks when both changed, touching neither until told which to keep", async () => {
  for (const keep of ["tracker", "file"] as const) {
    await reset();
    await connected();
    folder.put(year("new-file"));
    await add("new-here");
    await syncFolder();
    await syncFolder();
    expect(folderProblems.value).toMatchObject([{ kind: "differs", year: 2026 }]);
    expect(inFile()).toEqual(["new-file"]);
    expect(await here()).toEqual(["new-here"]);

    await syncFolder({ year: 2026, keep });
    const expected = keep === "tracker" ? ["new-here"] : ["new-file"];
    expect(folderProblems.value).toEqual([]);
    expect(await here()).toEqual(expected);
    expect(inFile()).toEqual(expected);
  }
});

it("asks when a folder is first connected whose file differs", async () => {
  folder.put(year("new1"));
  await connected();
  expect(folderProblems.value).toMatchObject([{ kind: "differs" }]);
  expect(folder.writes).toBe(0);
});

it("doesn't load a file over a change made while it was being read", async () => {
  await connected();
  folder.put(year("new-file"));
  // Queued as the file's turn to load comes, so it lands between the decision and the load.
  let change: Promise<void> | undefined;
  folder.afterRead = async () => {
    void storeAndOpen(() => new Promise((r) => setTimeout(r, 50)), 2026);
    change = add("new-here");
  };
  await syncFolder();
  await change;
  expect(await here()).toEqual(["new-here"]);
  await syncFolder();
  expect(folderProblems.value).toMatchObject([{ kind: "differs" }]);
});

it("leaves a damaged file alone until told to replace it", async () => {
  await importYear(sample());
  await openYear(2026);
  for (const text of ["{ half", JSON.stringify({ app: "habit-tracker" })]) {
    folder.files.set("money-tracker-2026.json", text);
    await connect(folder);
    expect(folderProblems.value).toMatchObject([{ kind: "damaged", year: 2026, stored: true }]);
    expect(folder.files.get("money-tracker-2026.json")).toBe(text);
  }
  await syncFolder({ year: 2026, keep: "tracker" });
  expect(folderProblems.value).toEqual([]);
  expect(folder.year().expenses).toHaveLength(sample().expenses.length);
});

it("leaves a deleted year's file, doesn't load it back, and asks before a new start replaces it", async () => {
  await connected();
  // Deleted and started again before the folder is looked at, as when it needs reconnecting.
  folder.permission = "prompt";
  await removeYear(2026);
  await startYear(2026);
  folder.permission = "granted";
  await syncFolder();
  expect(folderProblems.value).toMatchObject([{ kind: "differs" }]);
  expect(folder.writes).toBe(1);

  await removeYear(2026);
  await syncFolder();
  await syncFolder();
  expect(await loadYear(2026)).toBeNull();
  expect(folder.year().expenses).toHaveLength(sample().expenses.length);
  expect(folderProblems.value).toEqual([]);
});

it("keeps the ledger when the folder is gone or not allowed, and catches up after", async () => {
  await connected();
  folder.gone = true;
  await add("new1");
  await syncFolder();
  expect(folderState.value).toMatchObject({ kind: "failed", why: expect.stringContaining("isn't there") });
  folder.gone = false;
  folder.permission = "prompt";
  await syncFolder();
  expect(folderState.value).toEqual({ kind: "ask", name: "Money" });
  expect(inFile()).toEqual([]);
  await reconnectFolder();
  expect(folderState.value.kind).toBe("saved");
  expect(inFile()).toEqual(["new1"]);
});

it("disconnecting, or erasing everything, leaves the files", async () => {
  await connected();
  await disconnectFolder();
  expect(folderState.value).toEqual({ kind: "none" });
  expect(await getSetting("folderSynced")).toBeUndefined();
  expect(await loadYear(2026)).not.toBeNull();

  await connect(folder);
  await eraseEverything();
  await syncFolder();
  expect(folderState.value).toEqual({ kind: "none" });
  expect(await loadYear(2026)).toBeNull();
  expect(folder.year().expenses).toHaveLength(sample().expenses.length);

  // Connected again, the folder brings it all back.
  await connect(folder);
  expect(await loadYear(2026)).not.toBeNull();
});

it("takes an empty file, left by a first save cut short, as not there yet", async () => {
  folder.files.set("money-tracker-2026.json", "");
  await connected();
  expect(folderProblems.value).toEqual([]);
  expect(folder.writes).toBe(1);
});

it("still saves the other years when one file is in use, and says which", async () => {
  await importYear({ ...sample(), year: 2025, expenses: [], earnings: [], transfers: [] });
  await importYear(sample());
  await openYear(2026);
  folder.locked = "money-tracker-2026.json";
  await connect(folder);
  expect(folder.files.has("money-tracker-2025.json")).toBe(true);
  expect(folderProblems.value).toEqual([{ kind: "failed", year: 2026, why: "Another program is using the file." }]);
  folder.locked = "";
  await syncFolder();
  expect(folderProblems.value).toEqual([]);
  expect(folder.files.has("money-tracker-2026.json")).toBe(true);
});

it("waits to load a file while something is being edited, unless it was just chosen", async () => {
  await connected();
  folder.put(year("new1"));
  vi.stubGlobal("document", { querySelector: () => ({}) });
  await syncFolder();
  expect(folderProblems.value).toEqual([{ kind: "waiting", year: 2026 }]);
  expect(await here()).toEqual([]);
  // It looks again by itself once the form is closed.
  vi.stubGlobal("document", { querySelector: () => null });
  await vi.waitFor(() => expect(folderProblems.value).toEqual([]), 4000);
  expect(await here()).toEqual(["new1"]);
});

it("doesn't count a file it loads as a backup taken", async () => {
  await connected();
  const before = (await loadYear(2026))!.setup.lastBackupAt;
  expect(before).toBeDefined();
  folder.put({ ...year("new1"), exportedAt: "2026-12-30T00:00:00.000Z" });
  await syncFolder();
  expect(await here()).toEqual(["new1"]);
  expect((await loadYear(2026))!.setup.lastBackupAt).toBe(before);
  await eraseEverything();
  await connect(folder);
  expect(await here()).toEqual(["new1"]);
  expect((await loadYear(2026))!.setup.lastBackupAt).toBeUndefined();
});

it("doesn't go back to a year left while its file was being loaded", async () => {
  await importYear({ ...sample(), year: 2025, expenses: [], earnings: [], transfers: [] });
  await connected();
  folder.put(year("new1"));
  let left: Promise<void> | undefined;
  folder.afterRead = async () => {
    void storeAndOpen(() => new Promise((r) => setTimeout(r, 50)), 2026);
    left = switchYear(2025);
  };
  await syncFolder();
  await left;
  expect(await here()).toEqual(["new1"]);
  expect(current.value!.setup.year).toBe(2025);
});

it("says when the folder can't be reached at all, rather than go on saying Saving", async () => {
  await connected();
  kept.broken = true;
  await syncFolder();
  expect(folderState.value).toEqual({ kind: "failed", name: "Money", why: "no database" });
  kept.broken = false;
  folder.requestPermission = async () => { throw new Error("not now"); };
  await reconnectFolder();
  expect(folderState.value).toEqual({ kind: "failed", name: "Money", why: "not now" });
});

it("saves a year with two accounts of one name, stored before that was refused", async () => {
  await importYear(sample());
  const { setup } = (await loadYear(2026))!;
  const [first, second, ...rest] = setup.accounts;
  await putSetup({ ...setup, accounts: [{ ...first!, name: "Visa" }, { ...second!, name: "visa ", ref: "**2222" }, ...rest] });
  // Not opened, so nothing has brought it up to date.
  await connect(folder);
  await syncFolder();
  expect(folderProblems.value).toEqual([]);
  expect(folder.year().accounts.slice(0, 2).map((a) => a.name)).toEqual(["Visa", "visa (**2222)"]);
  await openYear(2026);
  expect(current.value!.setup.accounts[1]!.name).toBe("visa (**2222)");
  await syncFolder();
  expect(folder.writes).toBe(1);
});
