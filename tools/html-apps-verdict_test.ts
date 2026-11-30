import { test } from "bun:test";
import { assert, assertEquals } from "./test-assert.ts";
import {
  CSP_DENIED_TAGS,
  MODES,
  type Mode,
  PROBE_RESULTS,
  probeFailures,
  REQUIRED_LISTENERS,
  readinessFailures,
  type Report,
  ShellAccounting,
  shellFailures,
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

test("verify binds reports to one identified build, this tool and the current inputs", () => {
  const headers = (mode: Mode) => [{ name: "x-mode", value: mode }];
  const current = { tool: "tool-digest", inputs: "inputs-digest", headers };
  const report = (mode: Mode, overrides: Partial<Report> = {}): Report => ({
    mode,
    entry: "write",
    passed: true,
    browser: "HeadlessChrome/158.0.8127.89",
    browserRevision: "0123456789abcdef",
    tool: "tool-digest",
    inputs: "inputs-digest",
    headers: headers(mode),
    ...overrides,
  });
  const reports = MODES.map((mode) => report(mode));
  assertEquals(verifyReports("write", reports, current), []);
  const replaced = (index: number, overrides: Partial<Report>) =>
    reports.map((r, i) => (i === index ? { ...r, ...overrides } : r));
  assert(verifyReports("write", replaced(0, { browser: "" }), current).length > 0);
  assert(verifyReports("write", replaced(1, { browserRevision: "" }), current).length > 0);
  assert(verifyReports("write", replaced(2, { inputs: "other" }), current).length > 0);
  assert(verifyReports("write", replaced(3, { headers: [] }), current).length > 0);
  assert(verifyReports("write", replaced(0, { passed: false }), current).length > 0);
  assert(
    verifyReports("write", replaced(1, { browserRevision: "fedcba9876543210" }), current).length >
      0,
  );
  assert(verifyReports("write", reports, { ...current, tool: "newer" }).length > 0);
  assert(verifyReports("write", reports, { ...current, inputs: "edited" }).length === MODES.length);
  assert(verifyReports("dom", reports, current).length > 0);
});
