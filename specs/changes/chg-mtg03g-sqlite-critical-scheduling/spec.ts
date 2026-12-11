import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-mtg03g",
  title: "Isolate measured SQLite persistence work and attribute remaining stalls",
  kind: "bug",
  areas: ["state", "execution", "accounts", "platform", "observability"],
  targets: [
    "specs/domains/durable-store.md",
    "specs/domains/observability/sqlite-and-cache-metrics.md",
    "specs/domains/observability/telemetry-and-logs.md",
    "specs/domains/session-deletion-lifecycle.md",
  ],
  created: "2026-12-11T10:40:12.673Z",
});
