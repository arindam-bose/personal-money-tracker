// The button that connects a folder, for Settings and the empty first screen.

import { useSignal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { connectFolder } from "../folder";

/** A button that opens the folder picker, with what went wrong, if anything, under it. */
export function ConnectFolderButton(props: { class?: string; children: ComponentChildren }) {
  const error = useSignal<string | null>(null);
  const busy = useSignal(false);
  async function connect() {
    error.value = null;
    busy.value = true;
    try {
      await connectFolder();
    } catch (err) {
      error.value = `The folder couldn't be connected: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      busy.value = false;
    }
  }
  return (
    <>
      <button type="button" class={props.class} disabled={busy.value} onClick={connect}>{props.children}</button>
      {error.value && <p class="form-error" role="alert">{error.value}</p>}
    </>
  );
}
