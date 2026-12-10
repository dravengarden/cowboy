import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-y04py9",
  title: "Session agents and session-owned work",
  kind: "architecture",
  areas: ["execution", "state", "agent-api", "accounts", "web"],
  targets: [
    "specs/architecture/session-agents-and-work.md",
    "specs/domains/session-deletion-lifecycle.md",
  ],
  created: "2026-12-10T08:10:16.166Z",
  approved: {
    digest: "sha256:19aa88b71f3db24b6051b3e144e1b2746910ef8c9302bb8a34f855b650eef4d7",
    blob: "c86ddfd1bcff15c6640ff9e655d7d618a8c50598",
    at: "2026-12-10T10:30:44.716Z",
    by: "draven <dravengarden@gmail.com>",
  },
  amendments: [
    {
      reason: "S1 merges to main before S2/S3: the 13 S2/S3 test anchors become planned manual notes until those phases add the tests",
      at: "2026-12-10T23:12:09.573Z",
      priorDigest: "sha256:19aa88b71f3db24b6051b3e144e1b2746910ef8c9302bb8a34f855b650eef4d7",
    },
  ],
});
