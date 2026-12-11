import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-r048tz",
  title: "Native-deadline stops settle keeper tasks",
  kind: "bug",
  areas: ["execution"],
  targets: ["specs/domains/execution/turns-steering-and-recovery.md"],
  created: "2026-12-11T10:59:28.474Z",
  approved: {
    digest: "sha256:785870a8490b1be0aeef56d0d15df5f5ed76648b4381731d90c2e97e47607bcb",
    blob: "3d208e4469133d4d4c9d6fbb58539903d6467c2d",
    at: "2026-12-11T11:28:08.759Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
