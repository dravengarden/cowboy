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
    digest: "sha256:abdb52a8d0170679544f6994c606b889d73ebde4c014af99761ab18e82722297",
    blob: "4a692b221946200f4bf8fc9819397cc03c51bc22",
    at: "2026-12-11T02:43:06.141Z",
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
