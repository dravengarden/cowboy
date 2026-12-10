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
  approved: {
    digest: "sha256:aed4da3f37c1341959cb893f5a316eff06473b9254692aa14cb3a148a8059572",
    blob: "8f7133b34aa7d33296ae4cca94947a2c6a672e1b",
    at: "2026-12-10T12:23:14.960Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
