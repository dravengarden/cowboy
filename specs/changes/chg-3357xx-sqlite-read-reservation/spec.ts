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
    digest: "sha256:44fd5b2b486e62729c8d14222af1ac4e1930ef10b6083f212cbcc9aa701710ab",
    blob: "a5f2242c36d68dabb1248797a9c8bb9373f23799",
    at: "2026-12-11T11:02:59.257Z",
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
