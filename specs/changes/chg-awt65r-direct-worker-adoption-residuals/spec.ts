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
    digest: "sha256:bb15dbd4d8734776e05563df9f27947bbc8401e1aeebc4b0a6e3218e49da3898",
    blob: "4a535d1c824175bec030c52ed2af6daef9cf6e1e",
    at: "2026-12-11T04:02:19.164Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
