import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  experimentDetailUrl,
  experimentMetricsUrl,
  experimentsListUrl,
  formatArmOverrideSummary,
  formatMetricNumber,
  formatPercent,
  formatSessionAssignmentBadge,
  groupExperimentsByStatus,
  sessionExperimentsUrl,
  verdictBadgeMeta,
  type ExperimentListItem,
  type SessionExperimentAssignment,
} from "./experimentsApi.ts";

function makeItem(
  id: string,
  state: ExperimentListItem["experiment"]["state"],
  pending = 0,
): ExperimentListItem {
  return {
    experiment: {
      id,
      owner_user_id: "owner-1",
      name: `Experiment ${id}`,
      description: "",
      layer: "cowboy_mcp",
      state,
      revision: 1,
      spec_sha256: "abcdef0123456789",
      spec_json: "{}",
      safety_fenced: state === "halted_safety",
      fenced_capability_json: null,
      winner_arm: null,
      halt_reason: state === "halted_safety" ? "confirmed_safety_breach" : null,
      created_at_ms: 1,
      started_at_ms: state === "running" ? 2 : null,
      updated_at_ms: 3,
      concluded_at_ms: null,
    },
    spec: null,
    pending_proposals: pending,
    randomized_assigned: 12,
    randomized_exposed: 10,
  };
}

test("experiments URL builders encode path segments and query parameters", () => {
  assertEquals(experimentsListUrl(), "/api/experiments");
  assertEquals(
    experimentsListUrl({ state: "running", layer: "matrix_mcp" }),
    "/api/experiments?state=running&layer=matrix_mcp",
  );
  assertEquals(experimentDetailUrl("exp/1"), "/api/experiments/exp%2F1");
  assertEquals(experimentDetailUrl("exp-1", 3), "/api/experiments/exp-1?revision=3");
  assertEquals(
    experimentMetricsUrl("exp-1", { mode: "exploratory", provider: "codex" }),
    "/api/experiments/exp-1/metrics?mode=exploratory&provider=codex",
  );
  assertEquals(
    sessionExperimentsUrl("sess-123"),
    "/api/sessions/sess-123/experiments",
  );
});

test("groupExperimentsByStatus orders safety halts, running, draft/pending, and concluded", () => {
  const groups = groupExperimentsByStatus([
    makeItem("c1", "concluded"),
    makeItem("d1", "draft"),
    makeItem("r1", "running"),
    makeItem("h1", "halted_safety"),
    makeItem("p1", "paused", 1),
  ]);
  assertEquals(
    groups.map((g) => [g.key, g.items.map((i) => i.experiment.id)]),
    [
      ["halted_safety", ["h1"]],
      ["running", ["r1"]],
      ["draft_pending", ["d1", "p1"]],
      ["other", ["c1"]],
    ],
  );
});

test("verdictBadgeMeta prioritizes safety fence and formats all verdicts", () => {
  assertEquals(verdictBadgeMeta("go", true), { label: "Halted (Safety)", color: "error" });
  assertEquals(verdictBadgeMeta("go", false), { label: "Go", color: "success" });
  assertEquals(verdictBadgeMeta("no_go", false), { label: "No-Go", color: "error" });
  assertEquals(verdictBadgeMeta("redesign", false), { label: "Redesign", color: "warning" });
  assertEquals(verdictBadgeMeta("diagnostic", false), { label: "Diagnostic", color: "info" });
  assertEquals(verdictBadgeMeta("inconclusive", false), { label: "Inconclusive", color: "default" });
});

test("formatting helpers render rates, numbers, arm overrides, and session badges", () => {
  assertEquals(formatPercent(0.1234), "12.3%");
  assertEquals(formatPercent(null), "—");
  assertEquals(formatMetricNumber(3.456), "3.46");
  assertEquals(formatMetricNumber(undefined), "—");
  assertEquals(
    formatArmOverrideSummary({
      id: "v2",
      role: "treatment",
      weight_bps: 5000,
      overrides: { cowboy_mcp: { profile: "v2_compact" } },
    }),
    "cowboy_mcp:v2_compact",
  );
  assertEquals(
    formatArmOverrideSummary({
      id: "direct",
      role: "treatment",
      weight_bps: 5000,
      overrides: { matrix_mcp: { surface_id: "direct_v1" } },
    }),
    "matrix_mcp:direct_v1",
  );

  const assigned: SessionExperimentAssignment = {
    session_id: "sess-1",
    session_created_at_ms: 100,
    experiment_id: "cowboy-mcp-v2",
    experiment_revision: 2,
    layer: "cowboy_mcp",
    arm_id: "v2_compact",
    assignment_prob_bps: 5000,
    assignment_source: "randomized",
    exposure_state: "exposed",
    ineligible_reason: null,
    resolved_target_json: JSON.stringify({ cowboy_mcp_profile: "v2_compact" }),
    assigned_at_ms: 100,
  };
  assertEquals(
    formatSessionAssignmentBadge(assigned),
    "cowboy-mcp-v2: v2_compact (v2_compact) · randomized",
  );
  assertEquals(
    formatSessionAssignmentBadge({ ...assigned, exposure_state: "fenced" }),
    "cowboy-mcp-v2: v2_compact (v2_compact) · randomized · FENCED",
  );
});
