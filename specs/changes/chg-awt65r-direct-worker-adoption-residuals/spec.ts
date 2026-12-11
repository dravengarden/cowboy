import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-awt65r",
  title: "Direct worker adoption residuals from S1-R2 review",
  kind: "bug",
  areas: ["execution"],
  targets: [
    "specs/domains/execution/worker-and-machine-lifecycle.md",
    "specs/architecture/session-agents.md",
  ],
  created: "2026-12-10T23:10:44.979Z",
  refs: ["chg-scbq5x", "chg-y04py9"],
  approved: {
    digest: "sha256:c9e25b0141db2ad4d8a495e6393e4e4674db7daaf9df073199c0a9d95c9fcd39",
    blob: "bf107ff19cd82192f1548486227422350dfe0888",
    at: "2026-12-11T08:24:02.555Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
