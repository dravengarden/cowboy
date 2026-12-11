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
  approved: {
    digest: "sha256:1ee619eb0f06d0fc1779896f43b980652ffa204f321de29a37e860f37e348ed5",
    blob: "9ade1804b85049210d44ff3cf9cefca2162ef819",
    at: "2026-12-11T07:09:53.202Z",
    by: "draven <dravengarden@gmail.com>",
  },
  amendments: [
    {
      reason: "The reconnect incident identifies the inbound secure-transport browser-device binding SELECT as an actual pre-upgrade waiter. Extend the finite committed-read port to that existing lookup without changing binding writers or account transactions.",
      at: "2026-12-11T07:59:12.364Z",
      priorDigest: "sha256:1ee619eb0f06d0fc1779896f43b980652ffa204f321de29a37e860f37e348ed5",
    },
  ],
});
