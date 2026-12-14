// Saving to a folder, on screen: the card in Settings, the words in the strip under the top bar,
// and the question when the tracker and a file have both changed. The work is in ../folder.ts.

import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import {
  disconnectFolder, folderFileName, folderProblems, folderState, folderSupported, reconnectFolder, syncFolder,
  type FolderProblem, type Keep,
} from "../folder";
import { years } from "../state";
import { ConnectFolderButton } from "./connect-folder";
import { CompareYears } from "./importer";
import { Modal } from "./modal";

/** The year being asked about, if any. */
const deciding = signal<number | null>(null);

/** What a problem is, in a sentence. */
function problemText(p: FolderProblem): string {
  return p.kind === "differs" ? `${p.year} isn't being saved: its file holds a different ledger.`
    : p.kind === "waiting" ? `${p.year} changed in the folder. It loads once you finish what's open.`
    : p.kind === "failed" ? `${p.year} couldn't be saved. ${p.why}`
    : p.stored ? `${p.year} isn't being saved: its file can't be read.`
    : `${folderFileName(p.year)} can't be read.`;
}

/** What can be done about a problem: a choice to make, what's wrong to read, or another try. */
function ProblemButton({ problem: p }: { problem: FolderProblem }) {
  if (p.kind === "waiting") return null;
  if (p.kind === "failed") return <button type="button" class="link" onClick={() => syncFolder()}>Try again</button>;
  return (
    <button type="button" class="link" onClick={() => (deciding.value = p.year)}>
      {p.kind === "damaged" && !p.stored ? "Details…" : "Choose…"}
    </button>
  );
}

/** Where the folder stands, for the strip under the top bar; nothing without a folder. */
export function FolderStatus() {
  const s = folderState.value;
  if (s.kind === "none") return null;
  if (s.kind === "ask") {
    return <span class="folder-status attention">Not saving to “{s.name}” yet · <button type="button" class="link" onClick={() => reconnectFolder()}>Reconnect</button></span>;
  }
  if (s.kind === "failed") {
    return <span class="folder-status attention">Couldn't save to “{s.name}” · {s.why} <button type="button" class="link" onClick={() => syncFolder()}>Try again</button></span>;
  }
  const problem = folderProblems.value[0];
  if (problem) {
    return <span class="folder-status attention">{problemText(problem)} <ProblemButton problem={problem} /></span>;
  }
  return <span class="folder-status">{s.kind === "checking" ? `Checking “${s.name}”…` : s.kind === "saving" ? `Saving to “${s.name}”…` : `Saved to “${s.name}”`}</span>;
}

/** Settings: connect a folder, see how it's going, and stop. Only where the browser can do it. */
export function FolderCard() {
  if (!folderSupported()) return null;
  const s = folderState.value;
  return (
    <section class="panel settings" id="folder">
      <h2>Save to a folder</h2>
      {s.kind === "none" ? (
        <>
          <p class="muted">
            Pick a folder on this computer, and every year is saved there by itself, a second after each change:
            a file per year, such as {folderFileName(new Date().getFullYear())}. Year files already in the folder are loaded.
          </p>
          <div class="setting-row"><ConnectFolderButton class="striped">Connect a folder…</ConnectFolderButton></div>
          <p class="muted small">
            It's optional. An empty folder of its own works best, such as one named Money Tracker in your Documents.
          </p>
        </>
      ) : (
        <>
          <p class="muted">
            {s.kind === "ask" ? <>Your browser wants you to allow “{s.name}” again. Until then your ledger is kept in this browser, and the folder catches up once you reconnect.</>
              : s.kind === "failed" ? <>Couldn't save to “{s.name}”. {s.why} Your ledger is safe in this browser, and the folder catches up once it's back.</>
              : <>Every change is saved to “{s.name}” by itself, and a change made to a file there is loaded.</>}
          </p>
          {folderProblems.value.map((p) => (
            <p class="warn" key={p.year}>
              {problemText(p)} <ProblemButton problem={p} />
            </p>
          ))}
          <div class="setting-row">
            {s.kind === "ask" && <button type="button" class="primary" onClick={() => reconnectFolder()}>Reconnect</button>}
            {s.kind === "failed" && <button type="button" class="primary" onClick={() => syncFolder()}>Try again</button>}
            <ConnectFolderButton>Use another folder…</ConnectFolderButton>
            <button type="button" onClick={() => disconnectFolder()}>Disconnect</button>
          </div>
          <p class="muted small">
            The files are never deleted: not by disconnecting, deleting a year or erasing everything. Saved files keep
            your mistakes too, so a Backup now and then is still worth having.
          </p>
        </>
      )}
    </section>
  );
}

/** The question about a year, mounted once in app.tsx. It opens by itself the first time a year differs. */
export function FolderLayer() {
  const asked = useRef(new Set<number>());
  const problems = folderProblems.value.filter((p) => p.kind === "differs" || p.kind === "damaged");
  const { kind } = folderState.value;
  useEffect(() => {
    const open = deciding.value;
    if (open !== null) {
      // Settled meanwhile (the file was put right, say): nothing left to ask.
      if (!problems.some((p) => p.year === open)) deciding.value = null;
      return;
    }
    // Only once the folder was read: when it can't be, no year has been found to agree again.
    if (kind !== "saved" && kind !== "saving") return;
    const differ = problems.filter((p) => p.kind === "differs").map((p) => p.year);
    for (const year of asked.current) if (!differ.includes(year)) asked.current.delete(year);
    const next = differ.find((year) => !asked.current.has(year));
    if (next === undefined) return;
    asked.current.add(next);
    deciding.value = next;
  }, [folderProblems.value, kind, deciding.value]);
  const problem = problems.find((p) => p.year === deciding.value);
  return problem ? <DecideDialog key={problem.year} problem={problem} /> : null;
}

function DecideDialog({ problem }: { problem: Extract<FolderProblem, { kind: "differs" | "damaged" }> }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const { year } = problem;
  const s = folderState.value;
  const where = s.kind === "none" ? "" : ` in “${s.name}”`;
  const stored = years.value.find((y) => y.setup.year === year);
  const close = () => dialog.current?.close();
  const choose = (keep: Keep) => {
    close();
    void syncFolder({ year, keep });
  };
  const done = () => (deciding.value = null);

  if (problem.kind === "damaged") {
    return (
      <Modal dialogRef={dialog} title={`${folderFileName(year)} can't be read`} onClose={done}>
        <p>The tracker found this in the file{where}, and left it as it is:</p>
        <ul>
          {problem.errors.slice(0, 5).map((e) => <li>{e}</li>)}
          {problem.errors.length > 5 && <li>and {problem.errors.length - 5} more</li>}
        </ul>
        <p>
          {problem.stored
            ? `Your ${year} is safe in the tracker. Saving over the file replaces what's in it.`
            : "Put the file right, or move it out of the folder."}
        </p>
        <div class="form-actions">
          <button type="button" onClick={close}>{problem.stored ? "Leave it for now" : "Close"}</button>
          {problem.stored && <button type="button" class="danger-solid" onClick={() => choose("tracker")}>Save over the file</button>}
        </div>
      </Modal>
    );
  }
  return (
    <Modal dialogRef={dialog} title={`Which ${year} do you want to keep?`} onClose={done}>
      <p>The tracker and {folderFileName(year)}{where} hold different ledgers for {year}. The one you keep replaces the other.</p>
      {stored && <CompareYears stored={stored} file={problem.file} />}
      <p class="muted">This can't be undone. Until you choose, both stay as they are and {year} isn't saved to the folder.</p>
      <div class="form-actions">
        <button type="button" onClick={close}>Decide later</button>
        <button type="button" class="danger-solid" onClick={() => choose("file")}>Keep the file's</button>
        <button type="button" class="danger-solid" onClick={() => choose("tracker")}>Keep the tracker's</button>
      </div>
    </Modal>
  );
}
