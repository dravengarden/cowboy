import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-s8y7kc",
  title: "Bound main-thread stall evidence by histogram cells instead of raw completions",
  kind: "bug",
  areas: ["web", "observability"],
  targets: ["specs/ui/web/performance-budgets.md"],
  created: "2026-12-11T10:47:13.259Z",
  refs: ["chg-q9hvcn"],
});
