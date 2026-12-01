// The production HTML stage of a page (docs/widget-html.md §8.1): the real
// shell host, the source route of §4.3 with the node's digest checked before
// anything is sent to the frame (§5 step 1), and the page's full-app
// ownership and runtime slots shared with `dom_app` and `mcp_app` (§10).

import { claimFullApp } from "../dom/fullAppOwner";
import { startHtmlApp } from "./htmlAppHost";
import { htmlAppsAdmitted, htmlShellServed } from "./htmlAppsEnabled";
import type { HtmlStageTarget } from "./htmlStageModel";
import { HtmlStageStore } from "./htmlStageStore";

/** Sources are at most 4 MiB (§9.1). */
const MAX_SOURCE_BYTES = 4 * 1024 * 1024;

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The version's source, refused unless it matches `target.sha256`. */
export async function loadHtmlSource(
  target: HtmlStageTarget,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const path = [target.sessionId, target.widgetId]
    .map((part) => encodeURIComponent(part))
    .join("/widgets/");
  const response = await fetcher(`/api/sessions/${path}/html/${target.version}`, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (response.status === 404) {
    throw new Error("This document is not available: HTML apps are off, or the version is gone.");
  }
  if (!response.ok) throw new Error(`The document could not be loaded (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_SOURCE_BYTES || (await sha256Hex(bytes)) !== target.sha256) {
    throw new Error("The document did not match the published version.");
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function createHtmlStageStore(): HtmlStageStore {
  return new HtmlStageStore({
    launch: startHtmlApp,
    load: (target) => loadHtmlSource(target),
    claim: claimFullApp,
    reserve: async () => (await import("../apps/appRuntimes")).reserveExternalRuntime(),
  });
}

/** Whether this client may run scripted HTML here: an admitted engine
 *  (§11.1) and a Controller serving the shell (`widgets.html_apps`). */
export async function scriptedHtmlAvailable(): Promise<boolean> {
  return htmlAppsAdmitted() && (await htmlShellServed());
}
