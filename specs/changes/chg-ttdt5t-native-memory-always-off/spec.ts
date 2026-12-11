import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-ttdt5t",
  title: "Standard Claude and Codex always disable native automatic memory",
  kind: "bug",
  areas: ["providers"],
  targets: ["specs/domains/memory-integration.md"],
  created: "2026-12-11T02:08:38.248Z",
  approved: {
    digest: "sha256:4395e28ccbb1013268118caa720e3dc0d59499b61799b8a1616fc7f26180f0ac",
    blob: "a0cf291a74ac84ad3da667aea8148898453828d0",
    at: "2026-12-11T02:09:04.549Z",
    by: "draven",
  },
});
