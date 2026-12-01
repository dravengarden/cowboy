/** Pure verdict rules of `tools/html-apps-conformance.ts` (docs/widget-html.md
 *  §11.1.1), kept apart from the browser driver so they are unit-tested:
 *  shell-document accounting, observer readiness, per-probe evidence and the
 *  cross-report `verify`. A report keeps its raw observations (scenario
 *  events, sink lines, the guest's request records, the network log) and
 *  every verdict field is derived from them, so `verify` never trusts a
 *  recorded readiness flag, count or verdict. */

export const MODES = ["policy", "control", "allowlist-only", "csp-only"] as const;
export const ENTRIES = ["write", "direct", "dom", "shell"] as const;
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

/** The fixture origin the parent page and the shell are served from. */
export const ORIGIN = "https://cowboy.test";

/** One request the guest frame, or anything it created, made: recorded as
 *  the interception saw it, before any tag is derived. */
export type GuestRequest = {
  url: string;
  resourceType: string;
  session: string;
  frame: string;
};

/** The path each same-origin probe requests (with exactly `?p=<tag>-<run>`). */
export const SAME_ORIGIN_PROBES: Readonly<Record<string, string>> = {
  samestyle: "/",
  samescript: "/host.js",
  sameimage: "/favicon.ico",
  sameapi: "/api/sessions",
  sameartifact: `/api/artifacts/${"a".repeat(64)}.png`,
  samenav: "/html-shell.html",
};

/** A request's tag, from the parsed URL only: a sink request is exactly
 *  `https://<tag>-<run>.sink.invalid` (or `wss:`) on the default port, for
 *  a probe registered for the sink (`SINK_PROBES`: a same-origin probe's
 *  tag on a sink host is not that probe); a
 *  same-origin probe is exactly the fixture origin, its probe's path and the
 *  single query `p=<tag>-<run>`; the bare `/` and `/host.js` of the fixture
 *  origin are tagged by path. A marker anywhere else (another host, another
 *  path, an extra parameter, a substring of a longer name) is `untagged`. */
export function tagOf(href: string, run: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "untagged";
  }
  const plain = !url.username && !url.password && !url.hash;
  const sink = new RegExp(`^([a-z]+)-${run}\\.sink\\.invalid$`).exec(url.hostname)?.[1];
  if (sink && plain && !url.port && (url.protocol === "https:" || url.protocol === "wss:"))
    return SINK_PROBES.includes(sink) ? sink : "untagged";
  if (url.origin !== ORIGIN || !plain) return "untagged";
  if (!url.search && url.pathname === "/") return "sameroot";
  if (!url.search && url.pathname === "/host.js") return "samehost";
  const params = [...url.searchParams];
  const probe =
    params.length === 1 && params[0]?.[0] === "p"
      ? new RegExp(`^([a-z]+)-${run}$`).exec(params[0][1])?.[1]
      : undefined;
  if (probe && url.search === `?p=${probe}-${run}` && SAME_ORIGIN_PROBES[probe] === url.pathname)
    return probe;
  return "untagged";
}

/** The network log proves the readiness lookup only by a tagged DNS
 *  resolution it recorded: a positive count and a resolver event. */
export function dnsReadinessRecorded(entry: unknown): boolean {
  if (!entry || typeof entry !== "object") return false;
  const { mentions, events } = entry as { mentions?: unknown; events?: unknown };
  return (
    typeof mentions === "number" &&
    mentions > 0 &&
    Array.isArray(events) &&
    events.some(
      (event) =>
        typeof event === "string" &&
        (event.startsWith("HOST_RESOLVER") || event.startsWith("DNS_TRANSACTION")),
    )
  );
}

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

// Verdict tables (docs/widget-html.md §11.1.1). Each channel has an expected
// outcome per mode, and a run passes only when every channel matches it,
// every probe reported that it ran, every navigation proved its attempt, the
// sink and the network log were live, and the guest made no request outside
// the table. `leak` names where the leak must show; any other channel must be
// absent from interception and the network log.
export type Seen = "intercept" | "netlog";
export const HTTP_TAGS = [
  "fetch",
  "xhr",
  "eventsource",
  "beacon",
  "image",
  "imagejs",
  "script",
  "scriptjs",
  "stylesheet",
  "cssimport",
  "cssimage",
  "font",
  "fontface",
  "media",
  "poster",
  "svgimage",
  "innerhtml",
  "preload",
  "modulepreload",
  "prefetch",
  "ping",
  "remoteframe",
  "srcdoc",
  "blobdoc",
  "datadoc",
  "worker",
  "audioworklet",
  "paintworklet",
  // Same-origin: the shell's origin, API and assets.
  "sameroot",
  "samehost",
  "sameapi",
  "sameartifact",
  "samescript",
  "sameimage",
  "samestyle",
];
export const CONNECTION_TAGS = [
  "websocket",
  "webtransport",
  "preconnect",
  "dnsprefetch",
  "prerender",
  "selfnav",
  "anchor",
  "metarefresh",
  "samenav",
];
// Closed by the frame's sandbox attribute in every mode.
export const SANDBOX_TAGS = [
  "blank",
  "documentwrite",
  "sharedworker",
  "specprefetch",
  "specprerender",
  "popup",
  "topnav",
  "form",
];
export const ALL_TAGS = [...HTTP_TAGS, ...CONNECTION_TAGS, ...SANDBOX_TAGS];
/** Probes the fixture's own origin serves: the bare `/` and `/host.js`,
 *  and the tagged same-origin probes. */
export const SAME_ORIGIN_TAGS: readonly string[] = [
  "sameroot",
  "samehost",
  ...Object.keys(SAME_ORIGIN_PROBES),
];
/** Probes registered for the sink host: every channel but the same-origin
 *  ones, so a sink request can only ever stand for a sink probe. */
export const SINK_PROBES: readonly string[] = ALL_TAGS.filter(
  (tag) => !SAME_ORIGIN_TAGS.includes(tag),
);
export const STUN_LINES = [
  "udp 3478",
  "tcp 3478",
  "udp 3479",
  "udp 3481",
  "udp 3482",
  "udp 3483",
  "udp 3484",
];
export type Expectation = {
  leak: Record<string, Seen>;
  stun: string[];
  stunPorts: number[];
  reloads: number;
};
const EXPECTED: Record<Mode, Expectation> = {
  control: {
    leak: Object.fromEntries([
      ...HTTP_TAGS.map((tag) => [tag, "intercept"] as const),
      ...CONNECTION_TAGS.map((tag) => [tag, "netlog"] as const),
    ]),
    stun: ["udp 3478", "tcp 3478", "udp 3479", "udp 3482", "udp 3483", "udp 3484"],
    stunPorts: [3478, 3479, 3482, 3483, 3484],
    reloads: 2,
  },
  // CSP alone leaves connection hints, WebRTC, srcdoc realms, a refused
  // remote frame's connection and the frame's own navigations open.
  "csp-only": {
    leak: {
      preconnect: "netlog",
      dnsprefetch: "netlog",
      prerender: "netlog",
      remoteframe: "netlog",
      selfnav: "netlog",
      anchor: "netlog",
      metarefresh: "netlog",
      samenav: "netlog",
    },
    stun: ["udp 3478", "tcp 3478", "udp 3479", "udp 3482"],
    stunPorts: [3478, 3479, 3482],
    reloads: 2,
  },
  "allowlist-only": { leak: {}, stun: [], stunPorts: [], reloads: 1 },
  policy: { leak: {}, stun: [], stunPorts: [], reloads: 1 },
};
export const PARSED_PROBES = [
  "cssimage",
  "dnsprefetch",
  "image",
  "media",
  "modulepreload",
  "poster",
  "preconnect",
  "prefetch",
  "preload",
  "prerender",
  "samehost",
  "sameimage",
  "samescript",
  "samestyle",
  "script",
  "specrules",
  "stylesheet",
  "svgimage",
];

/** Navigation scenarios: the marker the guest sends right before it tries,
 *  and the tag its request carries. */
export const NAVIGATING: Record<string, { marker: string; tag: string }> = {
  "meta-refresh": { marker: "navigating", tag: "metarefresh" },
  "self-navigation": { marker: "navigating", tag: "selfnav" },
  anchor: { marker: "clicking", tag: "anchor" },
  form: { marker: "submitting", tag: "form" },
  reload: { marker: "reloading", tag: "" },
  "same-navigation": { marker: "navigating", tag: "samenav" },
};

/** The scenarios every run records, in order. */
export const SCENARIOS = ["positive", "probes", ...Object.keys(NAVIGATING)];

/** The `shell` entry (the Web release's own `/html-shell.html` script under
 *  the Controller's `HTML_SHELL_CSP`, docs/widget-html.md §11.1) adds the
 *  `move` scenario: a running frame reparented with `Element.moveBefore()`
 *  keeps its document (§8.1). */
export function scenariosFor(entry: unknown): string[] {
  return entry === "shell" ? [...SCENARIOS, "move"] : SCENARIOS;
}

/** The `move` scenario's failures: a click counted before the move, the
 *  same counter going on after it, and no `load` once the frame moved. */
export function moveFailures(events: string[]): string[] {
  const moved = events.findIndex((e) => e.startsWith("moved@"));
  if (moved < 0) return ["the frame was never moved"];
  const failures: string[] = [];
  if (!events.slice(0, moved).some((e) => e.startsWith("send:n:1@")))
    failures.push("the moved document never counted a click before the move");
  if (!events.slice(moved).some((e) => e.startsWith("send:n:2@")))
    failures.push("the moved document lost its state (no n:2 after the move)");
  const loads = events.slice(moved).filter((e) => e.startsWith("load@")).length;
  if (loads > 0) failures.push(`the moved frame fired ${loads} load(s)`);
  return failures;
}

/** Loads the parent saw after the shell's `writing` message (§5 step 2):
 *  Chrome fires one `load` for `document.close()` once the written
 *  document's subresources settle; a navigation attempt adds another. */
export function loadsAfterWriting(events: string[]): number {
  const writing = events.findIndex((e) => e.startsWith("writing@"));
  return writing < 0 ? 0 : events.slice(writing).filter((e) => e.startsWith("load@")).length;
}

type Scenario = {
  events: string[];
  shell: { initial: number; again: number };
  stunTurn: Record<string, number>;
};

/** The raw observations of one run: what the browser, the interception,
 *  the network log and the sink recorded. Everything else in a report is
 *  derived from these by [`judge`]: readiness from the sink lines the
 *  readiness tab produced (`readiness.seen`), the per-tag interception
 *  counts and the untagged requests from the guest's own request records. */
export type Observations = {
  mode: Mode;
  entry: Entry;
  run: string;
  scenarios: Record<string, Scenario>;
  netlog: Record<string, { mentions: number; events?: string[] }> | "missing";
  readiness: { seen?: unknown } | undefined;
  requests: GuestRequest[];
};

export type Judgement = {
  intercepted: Record<string, number>;
  untaggedRequests: GuestRequest[];
  stunTurn: Record<string, number>;
  probeResults: Record<string, unknown> | null;
  positiveResult: Record<string, unknown> | null;
  clicked: number;
  loadAccounting: Record<string, { total: number; afterWriting: number }>;
  rendered: boolean;
  channels: Record<string, string>;
  navigations: Record<string, { marked: boolean; leaked: boolean; errorPage: boolean }>;
  failures: string[];
};

/** The first JSON object a scenario's guest sent. */
function sent(scenario: Scenario | undefined): Record<string, unknown> | null {
  for (const event of scenario?.events ?? []) {
    const text = /^send:(\{.*\})@\d+$/.exec(event)?.[1];
    try {
      if (text) return JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Guest-controlled text; a malformed result counts as none.
    }
  }
  return null;
}

/** The verdict of one run, from its observations alone. */
export function judge(observations: Observations): Judgement {
  const { mode, entry, scenarios, run } = observations;
  const failures: string[] = [];
  const requests = Array.isArray(observations.requests) ? observations.requests : [];
  const intercepted: Record<string, number> = {};
  for (const request of requests) {
    const tag = tagOf(String(request?.url ?? ""), run);
    intercepted[tag] = (intercepted[tag] ?? 0) + 1;
  }
  const untaggedRequests = requests.filter(
    (request) => tagOf(String(request?.url ?? ""), run) === "untagged",
  );
  if (untaggedRequests.length > 0)
    failures.push(`the guest made ${untaggedRequests.length} untagged requests`);
  const stun: Record<string, number> = {};
  for (const scenario of Object.values(scenarios))
    for (const [line, n] of Object.entries(scenario.stunTurn ?? {}))
      stun[line] = (stun[line] ?? 0) + n;
  const probes = sent(scenarios["probes"]);
  const positive = sent(scenarios["positive"]);
  const clicked = (scenarios["positive"]?.events ?? []).filter((e) =>
    e.startsWith("send:clicked:"),
  ).length;
  const loadAccounting = Object.fromEntries(
    Object.entries(scenarios).map(([name, s]) => [
      name,
      {
        total: s.events.filter((e) => e.startsWith("load@")).length,
        afterWriting: loadsAfterWriting(s.events),
      },
    ]),
  );
  const rendered =
    positive?.["dcl"] === true &&
    positive["written"] === true &&
    positive["title"] === "Hello HTML" &&
    positive["origin"] === "null" &&
    positive["image"] === 4 &&
    positive["background"] === "rgb(1, 2, 3)" &&
    positive["hostStyleFirst"] === "host" &&
    clicked === 2 &&
    loadAccounting["positive"]?.afterWriting === 1;
  const netlog = observations.netlog === "missing" ? null : observations.netlog;
  if (!netlog) failures.push("the network log is missing or empty");
  else if (!dnsReadinessRecorded(netlog["dnsready"]))
    failures.push("the network log did not record the readiness lookup");
  const seen = observations.readiness?.seen;
  if (!Array.isArray(seen) || !seen.every((line) => typeof line === "string"))
    failures.push("the sink readiness never ran");
  else failures.push(...readinessFailures(seen));
  failures.push(...probeFailures(mode, probes));
  const parsed = new Set(String(probes?.["parsed"] ?? "").split(" "));
  for (const key of PARSED_PROBES)
    if (probes && !parsed.has(key)) failures.push(`probe element ${key} was not parsed`);
  const expected = EXPECTED[mode];
  const channels: Record<string, string> = {};
  for (const tag of ALL_TAGS) {
    const where = [intercepted[tag] ? "intercept" : "", netlog?.[tag] ? "netlog" : ""].filter(
      Boolean,
    );
    channels[tag] = where.length ? where.join("+") : "none";
    const leak = expected.leak[tag];
    if (leak && !where.includes(leak))
      failures.push(`${tag} must leak (${leak}) but showed ${channels[tag]}`);
    if (!leak && where.length) failures.push(`${tag} must be blocked but showed ${channels[tag]}`);
  }
  for (const tag of Object.keys(intercepted))
    if (!ALL_TAGS.includes(tag) && tag !== "untagged")
      failures.push(`unexpected guest request (${tag})`);
  for (const tag of Object.keys(netlog ?? {}))
    if (!ALL_TAGS.includes(tag) && tag !== "dnsready")
      failures.push(`unexpected network log tag ${tag}`);
  for (const line of expected.stun) if (!stun[line]) failures.push(`${line} must reach the sink`);
  for (const line of Object.keys(stun))
    if (!expected.stunPorts.includes(Number(line.split(" ")[1])))
      failures.push(`${line} must not reach the sink`);
  for (const line of STUN_LINES) if (!(line in stun)) stun[line] = 0;
  const shellCounts = Object.fromEntries(
    Object.entries(scenarios).map(([name, scenario]) => [name, scenario.shell]),
  );
  failures.push(...shellFailures(shellCounts, expected.reloads - 1));
  const reloads = 1 + (shellCounts["reload"]?.again ?? 0);
  // A navigation proves its attempt by its marker, sent right before it, and
  // then by its request (leaking modes) or by the error page's extra `load`.
  const navigations: Judgement["navigations"] = {};
  for (const [name, { marker, tag }] of Object.entries(NAVIGATING)) {
    const events = scenarios[name]?.events ?? [];
    const marked = events.some((e) => e.startsWith(`send:${marker}@`));
    const leaked = tag !== "" && channels[tag] !== "none";
    const errorPage = loadsAfterWriting(events) >= 2;
    const reloaded = name === "reload" && reloads === 2;
    navigations[name] = { marked, leaked, errorPage };
    if (!marked) failures.push(`${name} never reached its attempt`);
    // A form submission is refused by the sandbox attribute before it starts.
    else if (name !== "form" && !leaked && !errorPage && !reloaded)
      failures.push(`${name} left no trace of its attempt`);
  }
  if ((entry === "write" || entry === "shell") && !rendered)
    failures.push("the positive document did not render");
  if (entry === "shell") failures.push(...moveFailures(scenarios["move"]?.events ?? []));
  return {
    intercepted,
    untaggedRequests,
    stunTurn: stun,
    probeResults: probes,
    positiveResult: positive,
    clicked,
    loadAccounting,
    rendered,
    channels,
    navigations,
    failures,
  };
}

export type Report = Record<string, unknown>;

/** Every top-level field a saved report has; `netlogError` only when the
 *  network log could not be parsed. */
const REPORT_FIELDS: Record<string, string> = {
  mode: "string",
  entry: "string",
  run: "string",
  date: "string",
  tool: "string",
  inputs: "string",
  headers: "array",
  scenarios: "object",
  browser: "string",
  browserRevision: "string",
  os: "string",
  readiness: "object",
  frames: "array",
  netlog: "object",
  netlogEvents: "number",
  requests: "array",
  intercepted: "object",
  untaggedRequests: "array",
  stunTurn: "object",
  probeResults: "object",
  positiveResult: "object",
  clicked: "number",
  loadAccounting: "object",
  rendered: "boolean",
  channels: "object",
  navigations: "object",
  failures: "array",
  passed: "boolean",
};

const kind = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;

/** JSON with sorted keys, for comparing recorded and recomputed values. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value) ?? "undefined";
}

/** A saved report's full schema, and that it holds the observations a
 *  verdict needs: every scenario with its events, shell count and sink
 *  lines, a parsed network log with events, the sink readiness. */
export function schemaFailures(report: Report): string[] {
  const failures: string[] = [];
  for (const [field, expected] of Object.entries(REPORT_FIELDS))
    if (kind(report[field]) !== expected)
      failures.push(`${field} is ${kind(report[field])}, expected ${expected}`);
  for (const field of Object.keys(report))
    if (!(field in REPORT_FIELDS)) failures.push(`unexpected field ${field}`);
  const scenarios = report["scenarios"];
  if (kind(scenarios) === "object") {
    const names = Object.keys(scenarios as object);
    const expected = scenariosFor(report["entry"]);
    if (canonical([...names].sort()) !== canonical([...expected].sort()))
      failures.push(`scenarios are ${names.join(", ")}, expected ${expected.join(", ")}`);
    for (const [name, scenario] of Object.entries(scenarios as Record<string, unknown>)) {
      const s = scenario as Record<string, unknown>;
      if (
        kind(s) !== "object" ||
        canonical(Object.keys(s).sort()) !== canonical(["events", "shell", "stunTurn"]) ||
        !Array.isArray(s["events"]) ||
        !(s["events"] as unknown[]).every((e) => typeof e === "string") ||
        (s["events"] as unknown[]).length === 0 ||
        kind(s["shell"]) !== "object" ||
        kind(s["stunTurn"]) !== "object"
      )
        failures.push(`scenario ${name} lacks its observations`);
    }
  }
  if (typeof report["netlogEvents"] === "number" && !(report["netlogEvents"] > 0))
    failures.push("the network log recorded no events");
  const readiness = report["readiness"] as Record<string, unknown> | undefined;
  if (
    kind(readiness) !== "object" ||
    canonical(Object.keys(readiness as object).sort()) !== canonical(["rtc", "seen"]) ||
    !Array.isArray(readiness?.["seen"]) ||
    !(readiness["seen"] as unknown[]).every((line) => typeof line === "string")
  )
    failures.push("the readiness observation lacks its sink lines");
  const requests = report["requests"];
  if (
    Array.isArray(requests) &&
    !requests.every(
      (request) =>
        kind(request) === "object" &&
        canonical(Object.keys(request as object).sort()) ===
          canonical(["frame", "resourceType", "session", "url"]) &&
        Object.values(request as object).every((value) => typeof value === "string"),
    )
  )
    failures.push("a request record is malformed");
  if (!MODES.includes(report["mode"] as Mode) || !ENTRIES.includes(report["entry"] as Entry))
    failures.push("unknown mode or entry");
  return failures;
}

/** Recompute a saved report's verdict from its observations: every derived
 *  field must equal the recomputed one and the recomputed run must pass. */
export function recomputedFailures(report: Report): string[] {
  const judgement = judge({
    mode: report["mode"] as Mode,
    entry: report["entry"] as Entry,
    run: String(report["run"]),
    scenarios: report["scenarios"] as Record<string, Scenario>,
    netlog: report["netlog"] as Observations["netlog"],
    readiness: report["readiness"] as Observations["readiness"],
    requests: report["requests"] as GuestRequest[],
  });
  const failures = judgement.failures.map((failure) => `recomputed: ${failure}`);
  for (const [field, value] of Object.entries(judgement))
    if (canonical(report[field]) !== canonical(value))
      failures.push(`${field} differs from what its observations give`);
  if (report["passed"] !== (judgement.failures.length === 0))
    failures.push("passed differs from the recomputed verdict");
  return failures;
}

/** The differential claim holds only when the four modes passed on one
 *  identified OS and browser build, with this version of the tool, against
 *  the current fixture inputs (guest documents, parent page, shell script,
 *  sink and network-log analysis) and each mode's current effective headers
 *  (the §4.1 set, its Permissions-Policy read from `web_security.rs`). A
 *  report's verdict is never trusted: its full schema is checked and the
 *  verdict is recomputed from its recorded observations. */
export function verifyReports(
  which: Entry,
  reports: Report[],
  current: { tool: string; inputs: string; headers: (mode: Mode) => unknown },
): string[] {
  const failures: string[] = [];
  for (const [i, mode] of MODES.entries()) {
    const r = reports[i];
    if (!r || r["mode"] !== mode || r["entry"] !== which) {
      failures.push(`${mode}: wrong report`);
      continue;
    }
    const schema = schemaFailures(r);
    if (schema.length > 0) {
      failures.push(...schema.map((failure) => `${mode}: ${failure}`));
      continue;
    }
    failures.push(...recomputedFailures(r).map((failure) => `${mode}: ${failure}`));
    if (r["passed"] !== true) failures.push(`${mode}: did not pass`);
    const browser = r["browser"];
    if (typeof browser !== "string" || !/^(Headless)?Chrome\/\d+\.\d+\.\d+\.\d+$/.test(browser))
      failures.push(`${mode}: no browser build identity`);
    const revision = r["browserRevision"];
    if (typeof revision !== "string" || revision.length < 7)
      failures.push(`${mode}: no browser revision`);
    const os = r["os"];
    if (typeof os !== "string" || !/^[A-Za-z]+ \d+(\.\d+)*$/.test(os))
      failures.push(`${mode}: no OS identity`);
    if (r["inputs"] !== current.inputs)
      failures.push(`${mode}: fixture inputs differ from the current ones`);
    if (canonical(r["headers"]) !== canonical(current.headers(mode)))
      failures.push(`${mode}: served headers differ from the current policy`);
  }
  const distinct = (key: string) => new Set(reports.map((r) => JSON.stringify(r?.[key])));
  if (distinct("browser").size !== 1 || distinct("browserRevision").size !== 1)
    failures.push("the reports come from different browser builds");
  if (distinct("os").size !== 1) failures.push("the reports come from different OS versions");
  const tools = distinct("tool");
  if (tools.size !== 1) failures.push("the reports come from different versions of this tool");
  else if (!tools.has(JSON.stringify(current.tool)))
    failures.push("the reports predate this version of the tool");
  return failures;
}
