import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-0knd9s",
  title: "Delegated executors ask their planner, not the human",
  kind: "bug",
  areas: ["execution"],
  targets: ["specs/domains/execution/turns-steering-and-recovery.md"],
  created: "2026-12-11T11:49:49.671Z",
  approved: {
    digest: "sha256:1583d3ed68cf5d534906cb9dffdf350fe5d3afaef0a81c5f0b18a4649bbb4800",
    blob: "9a7c9fe31444bb6e5dbc262603d72a8510ef757c",
    at: "2026-12-11T11:50:26.116Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
