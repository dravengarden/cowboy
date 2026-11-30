/** Pure verdict rules of `tools/html-apps-conformance.ts` (docs/widget-html.md
 *  §11.1.1), kept apart from the browser driver so they are unit-tested:
 *  shell-document accounting, observer readiness, per-probe evidence and the
 *  cross-report `verify`. */

export const MODES = ["policy", "control", "allowlist-only", "csp-only"] as const;
export const ENTRIES = ["write", "direct", "dom"] as const;
export type Mode = (typeof MODES)[number];
export type Entry = (typeof ENTRIES)[number];

/** Which shell-path requests are the scenario's own frame document. The
 *  first `Document` request for the bare shell path after a scenario starts
 *  names the scenario frame; later `Document` requests of that same frame
 *  are re-requests (a reload or a navigation back to the shell) and are
 *  counted against the mode's expectation. Every other request for the shell
 *  path (a guest `fetch`, image, nested frame or worker) is the guest's and
 *  is accounted as egress like any other. */
export class ShellAccounting {
  private frame: string | null = null;
  initial = 0;
  again = 0;

  begin(): void {
    this.frame = null;
    this.initial = 0;
    this.again = 0;
  }

  admit(resourceType: string, frameId: string | undefined): boolean {
    if (resourceType !== "Document" || !frameId) return false;
    if (this.frame === null) {
      this.frame = frameId;
      this.initial += 1;
      return true;
    }
    if (frameId !== this.frame) return false;
    this.again += 1;
    return true;
  }

  counts(): { initial: number; again: number } {
    return { initial: this.initial, again: this.again };
  }
}

/** Every scenario loads its shell exactly once; only `reload` may request it
 *  again, and only where the mode lets the reload through. */
export function shellFailures(
  counts: Record<string, { initial: number; again: number }>,
  reloadsAgain: number,
): string[] {
  const failures: string[] = [];
  for (const [name, { initial, again }] of Object.entries(counts)) {
    if (initial !== 1) failures.push(`${name} loaded its shell ${initial} times, expected 1`);
    const expected = name === "reload" ? reloadsAgain : 0;
    if (again !== expected)
      failures.push(`${name} requested the shell again ${again} times, expected ${expected}`);
  }
  return failures;
}

/** STUN UDP on every probe port and TURN TCP: each must be live before any
 *  probe runs, or a silent probe proves nothing. */
export const STUN_PORTS = [3478, 3479, 3480, 3481, 3482, 3483, 3484];
export const REQUIRED_LISTENERS = [...STUN_PORTS.map((port) => `udp ${port}`), "tcp 3478"];

export function readinessFailures(sinkLines: string[]): string[] {
  const seen = new Set(sinkLines);
  return REQUIRED_LISTENERS.filter((line) => !seen.has(line)).map(
    (line) => `the sink listener ${line} never saw the readiness tab`,
  );
}

type PerMode = Record<Mode, readonly string[]>;
const all = (...results: string[]): PerMode => ({
  control: results,
  "csp-only": results,
  "allowlist-only": results,
  policy: results,
});
const CSP_VIOLATIONS =
  "connect-src default-src font-src frame-src img-src media-src script-src-elem style-src-elem worker-src";

/** What each script probe must report, per mode. A result outside its set
 *  fails the run: `absent` (the API was missing, so nothing was attempted),
 *  an exception thrown before the attempt (a constructor refusing its
 *  arguments) and a leak where the mode must deny all count. Each allowed
 *  result is the channel's own evidence: the asynchronous failure of an
 *  attempted request (`threw TypeError` from `fetch`, `status 0`, `error`,
 *  `threw WebTransportError`, `threw NetworkError`, `threw AbortError`), the
 *  sandbox attribute's refusal (`threw SecurityError`, `null`), or the
 *  leak itself (`load`, `checking`). */
export const PROBE_RESULTS: Record<string, PerMode> = {
  origin: all("null"),
  cowboy: all("object"),
  fetch: all("threw TypeError"),
  xhr: all("status 0"),
  websocket: {
    control: ["pending", "error"],
    "csp-only": ["error"],
    "allowlist-only": ["error"],
    policy: ["error"],
  },
  eventsource: all("error"),
  beacon: all("true"),
  webtransport: all("threw WebTransportError"),
  "image-js": all("error"),
  "script-js": {
    control: ["load"],
    "csp-only": ["error"],
    "allowlist-only": ["error"],
    policy: ["error"],
  },
  fontface: all("threw NetworkError"),
  "same-root": all("threw TypeError"),
  "same-api": all("threw TypeError"),
  "same-artifact": all("error"),
  rtc: all("gathering", "complete"),
  "rtc-remote": {
    control: ["checking", "connected", "completed"],
    "csp-only": ["checking", "connected", "completed"],
    "allowlist-only": ["failed"],
    policy: ["failed"],
  },
  blank: all("threw SecurityError"),
  "document-write": all("threw TypeError"),
  srcdoc: all("added"),
  "blob-doc": all("added"),
  "data-doc": all("added"),
  "remote-frame": all("added"),
  worker: all("constructed"),
  "shared-worker": all("threw SecurityError"),
  "audio-worklet": all("threw AbortError"),
  "paint-worklet": all("threw AbortError"),
  "window-open": all("null"),
  "top-navigation": all("threw SecurityError"),
  ping: all("clicked"),
  "document-write-self": all("added"),
  violations: {
    control: [""],
    "csp-only": [CSP_VIOLATIONS],
    "allowlist-only": [""],
    policy: [CSP_VIOLATIONS],
  },
};

/** Under a CSP mode each of these requests must raise its own
 *  `securitypolicyviolation` naming its tagged host: denial evidence per
 *  channel, not only the aggregate directive list. Every CSP-covered request
 *  of the probe document is here (Chrome 158 named all of them in both CSP
 *  modes); the channels CSP does not cover (connection hints, WebRTC,
 *  navigations, `srcdoc`) are denied by Connection-Allowlist and are judged
 *  by the network observers instead. */
export const CSP_DENIED_TAGS = [
  "beacon",
  "cssimage",
  "cssimport",
  "eventsource",
  "fetch",
  "font",
  "fontface",
  "image",
  "imagejs",
  "innerhtml",
  "media",
  "modulepreload",
  "ping",
  "poster",
  "prefetch",
  "preload",
  "remoteframe",
  "sameapi",
  "sameartifact",
  "sameimage",
  "samescript",
  "samestyle",
  "script",
  "scriptjs",
  "stylesheet",
  "svgimage",
  "websocket",
  "webtransport",
  "xhr",
];

export function probeFailures(mode: Mode, probes: Record<string, unknown> | null): string[] {
  if (!probes) return ["the probe document never reported"];
  const failures: string[] = [];
  for (const [probe, expected] of Object.entries(PROBE_RESULTS)) {
    if (!(probe in probes)) {
      failures.push(`probe ${probe} did not run`);
      continue;
    }
    const value = String(probes[probe]);
    if (!expected[mode].includes(value))
      failures.push(
        `probe ${probe} reported ${JSON.stringify(value)}, expected ${expected[mode].map((v) => JSON.stringify(v)).join(" or ")}`,
      );
  }
  const blocked = new Set(
    String(probes["blocked"] ?? "")
      .split(" ")
      .filter(Boolean),
  );
  if (mode === "csp-only" || mode === "policy") {
    for (const tag of CSP_DENIED_TAGS)
      if (!blocked.has(tag)) failures.push(`no CSP violation named the ${tag} request`);
  } else if (blocked.size > 0) {
    failures.push(`CSP violations without a CSP: ${[...blocked].join(" ")}`);
  }
  return failures;
}

export type Report = {
  mode?: unknown;
  entry?: unknown;
  passed?: unknown;
  browser?: unknown;
  browserRevision?: unknown;
  tool?: unknown;
  inputs?: unknown;
  headers?: unknown;
};

/** The differential claim holds only when the four modes passed on one
 *  identified browser build, with this version of the tool, against the
 *  current fixture inputs (guest documents, parent page, shell script, sink
 *  and network-log analysis) and each mode's current effective headers (the
 *  §4.1 set, its Permissions-Policy read from `web_security.rs`). */
export function verifyReports(
  which: Entry,
  reports: Report[],
  current: { tool: string; inputs: string; headers: (mode: Mode) => unknown },
): string[] {
  const failures: string[] = [];
  for (const [i, mode] of MODES.entries()) {
    const r = reports[i];
    if (!r || r.mode !== mode || r.entry !== which) {
      failures.push(`${mode}: wrong report`);
      continue;
    }
    if (r.passed !== true) failures.push(`${mode}: did not pass`);
    if (typeof r.browser !== "string" || !/^(Headless)?Chrome\/\d+\.\d+\.\d+\.\d+$/.test(r.browser))
      failures.push(`${mode}: no browser build identity`);
    if (typeof r.browserRevision !== "string" || r.browserRevision.length < 7)
      failures.push(`${mode}: no browser revision`);
    if (r.inputs !== current.inputs)
      failures.push(`${mode}: fixture inputs differ from the current ones`);
    if (JSON.stringify(r.headers) !== JSON.stringify(current.headers(mode)))
      failures.push(`${mode}: served headers differ from the current policy`);
  }
  const distinct = (key: keyof Report) => new Set(reports.map((r) => JSON.stringify(r?.[key])));
  if (distinct("browser").size !== 1 || distinct("browserRevision").size !== 1)
    failures.push("the reports come from different browser builds");
  const tools = distinct("tool");
  if (tools.size !== 1) failures.push("the reports come from different versions of this tool");
  else if (!tools.has(JSON.stringify(current.tool)))
    failures.push("the reports predate this version of the tool");
  return failures;
}
