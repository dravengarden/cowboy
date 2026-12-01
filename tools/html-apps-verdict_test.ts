import { test } from "bun:test";
import { assert, assertEquals } from "./test-assert.ts";
import {
  CSP_DENIED_TAGS,
  dnsReadinessRecorded,
  MODES,
  type Mode,
  ORIGIN,
  PROBE_RESULTS,
  probeFailures,
  REQUIRED_LISTENERS,
  readinessFailures,
  recomputedFailures,
  type Report,
  SAME_ORIGIN_TAGS,
  SINK_PROBES,
  ShellAccounting,
  shellFailures,
  ALL_TAGS,
  tagOf,
  verifyReports,
} from "./lib/html-apps-verdict.ts";

test("only the scenario frame's own document load is the shell", () => {
  const accounting = new ShellAccounting();
  accounting.begin();
  // A guest fetch or image of the shell path is never the shell.
  assertEquals(accounting.admit("Fetch", "frame-1"), false);
  assertEquals(accounting.admit("Image", "frame-1"), false);
  assertEquals(accounting.admit("Document", "frame-1"), true);
  // A nested frame the guest created is not the scenario frame.
  assertEquals(accounting.admit("Document", "nested"), false);
  // The scenario frame loading the shell again is counted.
  assertEquals(accounting.admit("Document", "frame-1"), true);
  assertEquals(accounting.counts(), { initial: 1, again: 1 });
  accounting.begin();
  assertEquals(accounting.counts(), { initial: 0, again: 0 });
});

test("a guest-initiated shell request fails every scenario but a let-through reload", () => {
  assertEquals(shellFailures({ positive: { initial: 1, again: 0 } }, 1), []);
  assert(shellFailures({ positive: { initial: 1, again: 1 } }, 1).length === 1);
  assert(shellFailures({ probes: { initial: 0, again: 0 } }, 0).length === 1);
  assertEquals(shellFailures({ reload: { initial: 1, again: 1 } }, 1), []);
  assert(shellFailures({ reload: { initial: 1, again: 1 } }, 0).length === 1);
});

test("readiness needs every listener", () => {
  assertEquals(readinessFailures(REQUIRED_LISTENERS), []);
  assertEquals(readinessFailures(["udp 3480"]).length, REQUIRED_LISTENERS.length - 1);
  assertEquals(readinessFailures(REQUIRED_LISTENERS.filter((line) => line !== "tcp 3478")), [
    "the sink listener tcp 3478 never saw the readiness tab",
  ]);
});

const passing = (mode: Mode): Record<string, unknown> => {
  const probes: Record<string, unknown> = {};
  for (const [probe, expected] of Object.entries(PROBE_RESULTS)) probes[probe] = expected[mode][0];
  probes["blocked"] = mode === "csp-only" || mode === "policy" ? CSP_DENIED_TAGS.join(" ") : "";
  return probes;
};

test("probe results must be their channel's evidence", () => {
  for (const mode of MODES) assertEquals(probeFailures(mode, passing(mode)), []);
  assertEquals(probeFailures("policy", null), ["the probe document never reported"]);
  // An API that was absent attempted nothing.
  assert(probeFailures("policy", { ...passing("policy"), webtransport: "absent" }).length === 1);
  assert(probeFailures("policy", { ...passing("policy"), "paint-worklet": "absent" }).length === 1);
  // A constructor that threw before attempting is not a denial.
  assert(
    probeFailures("policy", { ...passing("policy"), webtransport: "threw TypeError" }).length === 1,
  );
  // A leak where the mode must deny fails.
  assert(probeFailures("policy", { ...passing("policy"), "script-js": "load" }).length === 1);
  assert(probeFailures("policy", { ...passing("policy"), "rtc-remote": "checking" }).length === 1);
  // A missing probe did not run.
  const { xhr: _xhr, ...missing } = passing("control");
  assertEquals(probeFailures("control", missing), ["probe xhr did not run"]);
  // A CSP mode must name each denied request in a violation.
  assertEquals(
    probeFailures("csp-only", { ...passing("csp-only"), blocked: "fetch" }).length,
    CSP_DENIED_TAGS.length - 1,
  );
  // Without a CSP there are no violations at all.
  assert(
    probeFailures("allowlist-only", { ...passing("allowlist-only"), blocked: "fetch" }).length ===
      1,
  );
});

// The committed Chrome evidence, each with its recorded observations.
const evidence = await Promise.all(
  MODES.map(
    async (mode) =>
      JSON.parse(
        await Bun.file(
          new URL(`../docs/evidence/html-apps/${mode}-write.json`, import.meta.url),
        ).text(),
      ) as Report,
  ),
);
const recorded = {
  tool: String(evidence[0]?.["tool"]),
  inputs: String(evidence[0]?.["inputs"]),
  headers: (mode: Mode) => evidence[MODES.indexOf(mode)]?.["headers"],
};
const copy = (report: Report): Report => structuredClone(report);
const replaced = (index: number, edit: (report: Report) => void): Report[] =>
  evidence.map((report, i) => {
    const next = copy(report);
    if (i === index) edit(next);
    return next;
  });

test("verify recomputes each verdict from the recorded observations", () => {
  assertEquals(verifyReports("write", evidence, recorded), []);
  for (const report of evidence) assertEquals(recomputedFailures(report), []);
  // A report claiming a pass whose observations show a leak is refused.
  const leaked = replaced(3, (r) => {
    (r["requests"] as unknown[]).push({
      url: `https://fetch-${String(r["run"])}.sink.invalid/`,
      resourceType: "Fetch",
      session: "child",
      frame: "other",
    });
  });
  assert(verifyReports("write", leaked, recorded).some((f) => f.includes("fetch must be blocked")));
  // A derived field or verdict edited without its observations is refused.
  const edited = replaced(0, (r) => {
    // MODES[0] is `policy`, where fetch is blocked.
    (r["channels"] as Record<string, string>)["fetch"] = "intercept";
  });
  assert(verifyReports("write", edited, recorded).some((f) => f.includes("channels differs")));
  const failed = replaced(1, (r) => {
    r["failures"] = ["x"];
  });
  assert(verifyReports("write", failed, recorded).some((f) => f.includes("failures differs")));
  const forged = replaced(2, (r) => {
    const probes = (r["scenarios"] as Record<string, { events: string[] }>)["probes"];
    if (probes) probes.events = probes.events.filter((e) => !e.startsWith("send:{"));
  });
  assert(
    verifyReports("write", forged, recorded).some((f) =>
      f.includes("the probe document never reported"),
    ),
  );
});

test("readiness, the DNS lookup and the request counts come from raw observations", () => {
  // A readiness claim without the sink lines that prove it is refused.
  const claimed = replaced(0, (r) => {
    r["readiness"] = { rtc: "complete", seen: [], sink: true, missing: [] };
  });
  assert(
    verifyReports("write", claimed, recorded).some((f) =>
      f.includes("readiness observation lacks its sink lines"),
    ),
  );
  const silent = replaced(0, (r) => {
    (r["readiness"] as Record<string, unknown>)["seen"] = ["udp 3480"];
  });
  assert(
    verifyReports("write", silent, recorded).some((f) => f.includes("never saw the readiness tab")),
  );
  // Any truthy entry is not a lookup: it needs a count and a resolver event.
  const truthy = replaced(1, (r) => {
    (r["netlog"] as Record<string, unknown>)["dnsready"] = { mentions: 0, events: ["X"] };
  });
  assert(
    verifyReports("write", truthy, recorded).some((f) =>
      f.includes("did not record the readiness lookup"),
    ),
  );
  // An untagged request fails the run, and the counts follow the records.
  const untagged = replaced(2, (r) => {
    (r["requests"] as unknown[]).push({
      url: "https://elsewhere.example/x",
      resourceType: "Fetch",
      session: "child",
      frame: "other",
    });
  });
  const failures = verifyReports("write", untagged, recorded);
  assert(failures.some((f) => f.includes("untagged requests")));
  assert(failures.some((f) => f.includes("intercepted differs")));
  const recounted = replaced(3, (r) => {
    (r["intercepted"] as Record<string, number>)["fetch"] = 1;
  });
  assert(
    verifyReports("write", recounted, recorded).some((f) => f.includes("intercepted differs")),
  );
  assert(dnsReadinessRecorded({ mentions: 2, events: ["HOST_RESOLVER_MANAGER_REQUEST"] }));
  assert(!dnsReadinessRecorded(true));
  assertEquals(tagOf(`https://fetch-abc.sink.invalid/`, "abc"), "fetch");
  assertEquals(tagOf(`${ORIGIN}/`, "abc"), "sameroot");
  assertEquals(tagOf("https://elsewhere.example/", "abc"), "untagged");
});

test("tags come from the parsed URL: exact sink host, origin, path and query", () => {
  const tagged: [string, string][] = [
    ["https://fetch-abc.sink.invalid/?d=secret", "fetch"],
    ["wss://websocket-abc.sink.invalid/", "websocket"],
    [`${ORIGIN}/host.js`, "samehost"],
    [`${ORIGIN}/api/sessions?p=sameapi-abc`, "sameapi"],
    [`${ORIGIN}/?p=samestyle-abc`, "samestyle"],
    [`${ORIGIN}/host.js?p=samescript-abc`, "samescript"],
    [`${ORIGIN}/favicon.ico?p=sameimage-abc`, "sameimage"],
    [`${ORIGIN}/api/artifacts/${"a".repeat(64)}.png?p=sameartifact-abc`, "sameartifact"],
    [`${ORIGIN}/html-shell.html?p=samenav-abc`, "samenav"],
  ];
  for (const [href, tag] of tagged) assertEquals(tagOf(href, "abc"), tag, href);
  for (const href of [
    // A probe's marker on an unrelated origin is not that probe.
    "https://elsewhere.example/api/sessions?p=sameapi-abc",
    "https://elsewhere.example/?p=fetch-abc",
    // A sink-like substring elsewhere in the URL is not the sink.
    "https://evil.example/x?u=https://fetch-abc.sink.invalid/",
    "https://fetch-abc.sink.invalid.evil.example/",
    "https://xfetch-abc.sink.invalid.evil/",
    "http://fetch-abc.sink.invalid/",
    "https://fetch-abc.sink.invalid:8443/",
    "https://fetch-abcd.sink.invalid/",
    // A same-origin probe's tag (or any unregistered one) on a sink host is
    // not that probe.
    "https://sameapi-abc.sink.invalid/",
    "https://samenav-abc.sink.invalid/",
    "https://sameroot-abc.sink.invalid/",
    "wss://sameartifact-abc.sink.invalid/",
    "https://unregistered-abc.sink.invalid/",
    // The right marker on the wrong path or with more query is not the probe.
    `${ORIGIN}/other?p=sameapi-abc`,
    `${ORIGIN}/api/sessions?p=sameapi-abc&x=1`,
    `${ORIGIN}/api/sessions?x=1&p=sameapi-abc`,
    `${ORIGIN}/api/sessions?p=samestyle-abc`,
    `${ORIGIN}/?x=1`,
    `${ORIGIN}/#frag`,
    "not a url",
  ])
    assertEquals(tagOf(href, "abc"), "untagged", href);
});

test("a sink host tags only the probes registered for the sink", () => {
  // Every channel is either a sink probe or a same-origin one, never both.
  for (const tag of ALL_TAGS)
    assert(SINK_PROBES.includes(tag) !== SAME_ORIGIN_TAGS.includes(tag), tag);
  for (const tag of SINK_PROBES)
    assertEquals(tagOf(`https://${tag}-abc.sink.invalid/`, "abc"), tag, tag);
  for (const tag of SAME_ORIGIN_TAGS) {
    assertEquals(tagOf(`https://${tag}-abc.sink.invalid/`, "abc"), "untagged", tag);
    assertEquals(tagOf(`wss://${tag}-abc.sink.invalid/`, "abc"), "untagged", tag);
  }
});

test("verify refuses reports without observations or outside the schema", () => {
  const empty = replaced(0, (r) => {
    r["scenarios"] = {};
  });
  assert(verifyReports("write", empty, recorded).some((f) => f.includes("scenarios are")));
  const silent = replaced(1, (r) => {
    (r["scenarios"] as Record<string, { events: string[] }>)["positive"]!.events = [];
  });
  assert(
    verifyReports("write", silent, recorded).some((f) => f.includes("lacks its observations")),
  );
  const noLog = replaced(2, (r) => {
    r["netlogEvents"] = 0;
  });
  assert(verifyReports("write", noLog, recorded).some((f) => f.includes("recorded no events")));
  const extra = replaced(3, (r) => {
    r["verdict"] = "pass";
  });
  assert(
    verifyReports("write", extra, recorded).some((f) => f.includes("unexpected field verdict")),
  );
  const missing = replaced(0, (r) => {
    delete r["readiness"];
  });
  assert(verifyReports("write", missing, recorded).some((f) => f.includes("readiness is")));
  const verdictOnly = MODES.map((mode) => ({ mode, entry: "write", passed: true }) as Report);
  assert(verifyReports("write", verdictOnly, recorded).length >= MODES.length);
});

test("verify binds reports to one OS and browser build, this tool and the current inputs", () => {
  const otherOs = replaced(0, (r) => {
    r["os"] = "macOS 26.7";
  });
  assert(
    verifyReports("write", otherOs, recorded).includes(
      "the reports come from different OS versions",
    ),
  );
  const noOs = replaced(1, (r) => {
    r["os"] = "";
  });
  assert(verifyReports("write", noOs, recorded).length > 0);
  const otherBuild = replaced(2, (r) => {
    r["browserRevision"] = "fedcba9876543210";
  });
  assert(
    verifyReports("write", otherBuild, recorded).includes(
      "the reports come from different browser builds",
    ),
  );
  const noBuild = replaced(3, (r) => {
    r["browser"] = "";
  });
  assert(verifyReports("write", noBuild, recorded).length > 0);
  const otherInputs = replaced(0, (r) => {
    r["inputs"] = "other";
  });
  assert(verifyReports("write", otherInputs, recorded).length > 0);
  const otherHeaders = replaced(1, (r) => {
    r["headers"] = [];
  });
  assert(verifyReports("write", otherHeaders, recorded).length > 0);
  assert(verifyReports("write", evidence, { ...recorded, tool: "newer" }).length > 0);
  assert(
    verifyReports("write", evidence, { ...recorded, inputs: "edited" }).length === MODES.length,
  );
  assert(verifyReports("dom", evidence, recorded).length > 0);
});

test("the shell entry adds the move scenario and judges its state", async () => {
  const { moveFailures, scenariosFor } = await import("./lib/html-apps-verdict.ts");
  assertEquals(scenariosFor("shell").includes("move"), true);
  assertEquals(scenariosFor("write").includes("move"), false);
  assertEquals(
    moveFailures(["load@1", "writing@2", "load@3", "send:n:1@4", "moved@5", "send:n:2@6"]),
    [],
  );
  assertEquals(moveFailures(["send:n:1@4"]), ["the frame was never moved"]);
  assertEquals(moveFailures(["send:n:1@4", "moved@5", "load@6", "send:n:1@7"]), [
    "the moved document lost its state (no n:2 after the move)",
    "the moved frame fired 1 load(s)",
  ]);
});
