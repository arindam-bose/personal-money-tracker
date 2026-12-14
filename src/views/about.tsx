// The About card on the Settings page: what the tool is, how to use it, which release
// this is, and where its code and issues live.

import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { released, version } from "../../package.json";
import { consent, openConsent } from "../analytics";
import { Modal } from "./modal";

const REPO = "https://github.com/arindam-bose/personal-money-tracker";

/**
 * A "YYYY-MM-DD" day as the reader writes dates, e.g. "25 Oct 2026". Read as UTC:
 * in local time it would land on the day before, west of Greenwich.
 */
function day(iso: string): string {
  const at = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** A fact whose term opens a dialog of words. */
function DialogFact(props: { term: string; title: string; children: ComponentChildren }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <div>
      <dt>
        <button type="button" class="link fact-open" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
          {props.term}
        </button>
      </dt>
      <dd />
      <Modal dialogRef={dialog} title={props.title}>
        {props.children}
        <div class="form-actions">
          <button type="button" class="primary" onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </Modal>
    </div>
  );
}

function LinkFact(props: { term: string; href: string }) {
  return (
    <div>
      <dt>{props.term}</dt>
      <dd><a href={props.href} target="_blank" rel="noopener noreferrer">On GitHub</a></dd>
    </div>
  );
}

export function AboutCard() {
  return (
    <section class="panel settings">
      <h2>About</h2>
      <dl class="facts">
        <DialogFact term="About this tool" title="About Money Tracker">
          <p>Keep track of what you earn, spend, save and invest, one year at a time.</p>
          <p>
            You type in your expenses, earnings and transfers yourself; the tracker works out the
            rest: where your money went, how much you saved, what your cards owe, and how you are
            doing against your monthly budgets.
          </p>
          <h3>Your data stays with you</h3>
          <p>
            There is no account and no server. Everything you enter is stored in your own browser,
            on your own device, and is never sent anywhere. It works without a signal, too.
          </p>
          <p>
            If you say yes under <b>Cookie settings</b>, Google Analytics counts visits to the site.
            It never sees what you log.
          </p>
          <p>
            That also means <b>you are the backup</b>. Download a copy of each year now and then
            with <b>Backup</b> in the top bar (it turns red after a week). If you clear your browser data or switch
            devices, bring that file back with <b>Import</b>, beside Backup, or drop it anywhere on the page.
          </p>
          <p>
            In Chrome, Edge and browsers like them, <b>Save to a folder</b> on this page saves every change to a
            folder on your computer by itself. It's optional. The tracker still sends nothing anywhere, though if the
            folder is one that Dropbox, Google Drive or the like keeps in step, that service has a copy too.
          </p>
        </DialogFact>
        <DialogFact term="How to use this tool" title="How to use Money Tracker">
          <h3>Getting started</h3>
          <ol>
            <li>On this <b>Settings</b> page, import a Money Tracker backup, or start the year from scratch.
              Starting partway through the year? Pick the day you start: the ledger begins there, and
              budgets and reports count from that month.</li>
            <li>Add your bank accounts, cards and cash on the <b>Accounts</b> page.</li>
            <li>Log what happens on the <b>Ledger</b> page.</li>
          </ol>
          <h3>For the whole family</h3>
          <p>
            One tracker can keep a whole household's money. Everything belongs to <b>Person A</b> until
            you add more people under <b>People</b> on the <b>Accounts</b> page (rename Person A to
            yourself there, too). Then each
            earning, expense or transfer can be logged for the person it belongs to, and the
            Dashboard, Ledger and Reports show <b>All people</b> together or one person at a time.
            Accounts and budgets stay shared by everyone.
          </p>
          <h3>The pages</h3>
          <ul>
            <li><b>Dashboard</b>: the month or year at a glance, with your net worth, budgets, balances and card use.</li>
            <li><b>Ledger</b>: every earning, expense and transfer, with filters and quick keyboard entry.
              Transfers (paying a card, moving money to savings) aren't spending, so they're shown apart.
              On a small screen, the round + button adds an entry or an account from any page.</li>
            <li><b>Budget</b>: a monthly target for each spending category, with what's left.</li>
            <li><b>Reports</b>: where the money went, monthly cash flow, earnings and spending by category and by week,
              and what each credit card paid for.</li>
            <li><b>Accounts</b>: your accounts, categories, tags and the people in your household.
              Earnings in <b>Lowers spending</b> categories (refunds, points, money paid back) lower net spending.
              Update what investments and assets are worth now and then, and close an account the day it's sold,
              paid off or shut.</li>
            <li><b>Settings</b>: import a year or start one from scratch; back up, and close a finished
              year, which starts the next one from its closing balances. Also each year's IRA limit,
              deleting a year, erasing everything, light or dark mode, hiding the numbers, the offline copy and updates,
              putting the tracker on your home screen, and a demo file to try.</li>
          </ul>
          <h3>Handy keys on the Ledger</h3>
          <table class="data-table keys">
            <tbody>
              <tr><td><kbd>I</kbd> <kbd>E</kbd> <kbd>T</kbd></td><td>Add an earning, expense or transfer</td></tr>
              <tr><td><kbd>/</kbd></td><td>Search</td></tr>
              <tr><td><kbd>Enter</kbd></td><td>Save the form, or edit the selected row</td></tr>
              <tr><td><kbd>Esc</kbd></td><td>Close the form, or clear the search (again to leave it)</td></tr>
              <tr><td><kbd>D</kbd></td><td>Duplicate the selected row (the copy's name ends in "(new)")</td></tr>
            </tbody>
          </table>
        </DialogFact>
        <div>
          <dt>Tool version</dt>
          <dd>v{version}, updated {day(released)}</dd>
        </div>
        <LinkFact term="Source code" href={REPO} />
        <LinkFact term="Log Issues and request features" href={`${REPO}/issues`} />
        <div>
          <dt>Cookie settings</dt>
          <dd>
            <button type="button" class="link" onClick={(e) => openConsent(e.currentTarget)} title="Change whether Google Analytics may count your visits">
              {consent.value === "granted" ? "Accepted" : consent.value === "denied" ? "Declined" : "Not chosen"}
            </button>
          </dd>
        </div>
      </dl>
    </section>
  );
}
