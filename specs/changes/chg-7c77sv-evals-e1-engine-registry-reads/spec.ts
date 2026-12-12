import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-7c77sv",
  title: "Matrix Evals E1: analysis engine, metric registry, reads and workspace",
  kind: "feature",
  areas: ["evals", "agent-api", "web"],
  targets: ["specs/architecture/evals.md"],
  refs: ["chg-1sq9ck", "chg-r170fm"],
  created: "2026-12-12T02:41:29.034Z",
  approved: {
    digest: "sha256:edbb2b8b2d904deb35b65db3c1ed6b522762becbb2d9d1109824ae4ccc92cdcc",
    blob: "653c640cd1628962fa2973f387910403277be3d8",
    at: "2026-12-12T10:10:42.577Z",
    by: "draven <dravengarden@gmail.com>",
  },
  amendments: [
    {
      reason: "mean_per_unit returns a null estimate on tiers without session identity (t4 finding)",
      at: "2026-12-12T05:43:27.921Z",
      priorDigest: "sha256:b0c48290a72476fb1bdc14735bb18825c986bce95d5b5c45f7d0cfd59f206dab",
    },
  ],
});
