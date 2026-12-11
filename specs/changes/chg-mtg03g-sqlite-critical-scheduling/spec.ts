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
  approved: {
    digest: "sha256:4be31dc30f5e1b2f2bad8b3ad0b39b3a60d022fc3dc75e5b54b6469d758a2fe2",
    blob: "61bce9e25101eb60bb64026b99985eaf13ba3e2f",
    at: "2026-12-11T22:01:31.152Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
