import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-3357xx",
  title: "Reserve committed SQLite reads under writer contention",
  kind: "bug",
  areas: ["state", "accounts", "observability"],
  targets: [
    "specs/domains/durable-store.md",
    "specs/domains/observability/sqlite-and-cache-metrics.md",
  ],
  created: "2026-12-11T06:04:18.595Z",
});
