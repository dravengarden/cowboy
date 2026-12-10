import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-2naya1",
  title: "Consolidate session residency, native turns and execution compatibility",
  kind: "feature",
  areas: [
    "execution",
    "state",
    "agent-api",
    "providers",
    "platform",
    "web",
    "observability",
  ],
  targets: [
    "specs/domains/execution/session-residency.md",
    "specs/domains/execution/turns-steering-and-recovery.md",
    "specs/domains/execution/worker-and-machine-lifecycle.md",
    "specs/domains/execution/managed-calls-and-delegation.md",
    "specs/domains/agent-api/skills-and-bindings.md",
    "specs/domains/memory-integration.md",
    "specs/domains/observability/sqlite-and-cache-metrics.md",
  ],
  created: "2026-12-10T22:15:27.203Z",
});
