import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-scbq5x",
  title: "Session agent foundation (S1 of chg-y04py9)",
  kind: "architecture",
  areas: ["execution", "state", "accounts"],
  targets: [
    "specs/architecture/session-agents.md",
    "specs/domains/execution/worker-and-machine-lifecycle.md",
    "specs/domains/accounts/provider-accounts-and-isolation.md",
    "specs/domains/session-deletion-lifecycle.md",
  ],
  created: "2026-12-10T10:34:01.033Z",
  refs: ["chg-y04py9"],
});
