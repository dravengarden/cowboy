import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import {
  buildEvalsLink,
  consumeEvalsDeepLink,
  decodeEvalsState,
  DEFAULT_EVALS_STATE,
  encodeEvalsState,
  normalizeEvalsState,
  type EvalsViewState,
} from "./deepLink";

const state: EvalsViewState = {
  section: "explorer",
  window: "28d",
  filters: { provider: ["codex", "claude-code"], session_origin: ["interactive"] },
  metric: "evals-cache/cache_hit_ratio",
  granularity: "day",
  by: "model",
  sharedY: false,
  dim: "provider",
  compare: { mode: "strata", dim: "provider", a: "codex", b: "claude-code" },
  chart: "drilldown",
};

test("a deep link round-trips the full workspace state", () => {
  assertEquals(decodeEvalsState(encodeEvalsState(state)), state);
  assertEquals(decodeEvalsState(encodeEvalsState(DEFAULT_EVALS_STATE)), DEFAULT_EVALS_STATE);
  const windows = {
    ...state,
    compare: { mode: "windows", a_window: "7d", b_window: "90d" },
  } as const;
  assertEquals(decodeEvalsState(encodeEvalsState(windows)), windows);
});

test("the encoding is base64url and only carries non-default fields", () => {
  const encoded = encodeEvalsState({ ...DEFAULT_EVALS_STATE, window: "90d" });
  assertEquals(/^[A-Za-z0-9_-]+$/.test(encoded), true);
  assertEquals(JSON.parse(atob(encoded.replaceAll("-", "+").replaceAll("_", "/"))), {
    window: "90d",
  });
});

test("invalid or hostile fields fall back instead of failing", () => {
  assertEquals(decodeEvalsState("%%%"), null);
  assertEquals(decodeEvalsState("bm90IGpzb24"), null);
  const normalized = normalizeEvalsState({
    section: "admin",
    window: "999d",
    filters: { provider: ["ok", "<script>", 3], unknown: ["x"] },
    metric: "a b",
    compare: { mode: "strata", dim: "provider", a: "x" },
  });
  assertEquals(normalized.section, "scorecard");
  assertEquals(normalized.window, "7d");
  assertEquals(normalized.filters, { provider: ["ok"] });
  assertEquals(normalized.metric, null);
  assertEquals(normalized.compare, null);
  // A metric alone opens the explorer.
  assertEquals(normalizeEvalsState({ metric: "evals-mcp/mcp_error_rate" }).section, "explorer");
});

test("a copied link replaces query and hash, and boot consumption strips only evals", () => {
  const link = buildEvalsLink("https://matrix.example/app?session=sess-1#drafts/x", state);
  const url = new URL(link);
  assertEquals(url.hash, "");
  assertEquals([...url.searchParams.keys()], ["evals"]);
  const consumed = consumeEvalsDeepLink(
    `https://matrix.example/?keep=1&evals=${url.searchParams.get("evals")}#tasks`,
  );
  assertEquals(consumed.present, true);
  assertEquals(consumed.state, state);
  assertEquals(consumed.cleaned, "/?keep=1#tasks");
  assertEquals(consumeEvalsDeepLink("https://matrix.example/?keep=1").present, false);
  const broken = consumeEvalsDeepLink("https://matrix.example/?evals=***");
  assertEquals([broken.present, broken.state, broken.cleaned], [true, null, "/"]);
});
