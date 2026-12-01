// Admission of scripted HTML widgets (docs/widget-html.md §2, §11.1): its own
// table, never `dom_app`'s, because the shell policy differs (§4.1). Only
// configurations whose `html-apps` suite passed run the document; every other
// client keeps the poster and the fallback. Whether this Controller serves
// HTML apps at all (the Service setting `widgets.html_apps`) is read from the
// shell route itself, which answers 404 while the setting is off.

import { HTML_SHELL_URL } from "./htmlAppHost";

type Brands = {
  brands?: readonly { brand: string; version: string }[];
  mobile?: boolean;
  platform?: string;
};

type Client = {
  __TAURI_INTERNALS__?: unknown;
  webkit?: { messageHandlers?: unknown };
  navigator?: Navigator & { userAgentData?: Brands };
};

/** Admitted rows (§11.1): Google Chrome on macOS from the major the suite
 *  passed on (docs/evidence/html-apps/, policy version `html-shell/1`). The
 *  suite is rerun on later majors (tools/html-apps-conformance.ts); a failure
 *  removes the row. */
export const HTML_ADMITTED: readonly { platform: string; chromeMajor: number }[] = [
  { platform: "macOS", chromeMajor: 158 },
];

export function htmlAppsAdmittedFor(client: Client): boolean {
  if (client.__TAURI_INTERNALS__ !== undefined || client.webkit?.messageHandlers !== undefined) {
    return false;
  }
  const data = client.navigator?.userAgentData;
  if (data?.mobile !== false) return false;
  const chrome = (data.brands ?? []).find((entry) => entry.brand === "Google Chrome");
  if (!chrome) return false;
  const major = Number.parseInt(chrome.version, 10);
  return HTML_ADMITTED.some((row) => row.platform === data.platform && major >= row.chromeMajor);
}

export function htmlAppsAdmitted(): boolean {
  return htmlAppsAdmittedFor(globalThis as typeof globalThis & Client);
}

let probe: Promise<boolean> | null = null;
let probedAt = 0;
/** A refused or failed probe is asked again after this long. */
const RETRY_MS = 60_000;

/** Whether the Controller serves the shell, i.e. `widgets.html_apps` is on.
 *  One request per page while it says yes; a no is asked again later, so
 *  turning the setting on reaches open pages without a reload. */
export function htmlShellServed(fetcher: typeof fetch = fetch): Promise<boolean> {
  const now = Date.now();
  if (probe && now - probedAt < RETRY_MS) return probe;
  probedAt = now;
  const next = fetcher(HTML_SHELL_URL, { cache: "no-store", credentials: "same-origin" })
    .then((response) => {
      void response.body?.cancel();
      return response.ok;
    })
    .catch(() => false);
  probe = next.then((served) => {
    // A yes is final for the page; a no is re-asked after RETRY_MS.
    if (served) probedAt = Number.POSITIVE_INFINITY;
    return served;
  });
  return probe;
}

/** Test seam: forget the page's probe. */
export function resetHtmlShellProbe(): void {
  probe = null;
  probedAt = 0;
}
