import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-r170fm",
  title: "Matrix Evals E0a: Controller fact ledger",
  kind: "feature",
  areas: ["evals", "observability", "state", "agent-api"],
  targets: ["specs/architecture/evals.md"],
  created: "2026-12-11T14:47:56.269Z",
  refs: ["chg-1sq9ck"],
  approved: {
    digest: "sha256:01f94eabf3414c863f92b3b1c26963d45d9c1af841958ddc21147d29908e111e",
    blob: "2e29470a9e8fb7baa4f9fd66f65f5b777bd0e174",
    at: "2026-12-11T22:01:10.907Z",
    by: "draven",
  },
  amendments: [
    {
      reason: "Address Neon design review call-mq9zb4gs: store-crate capture, per-session event cursors, live terminal delegations, named-account windows, ownership of gates and routes, evals.sqlite copy and concurrency details",
      at: "2026-12-11T15:12:47.604Z",
      priorDigest: "sha256:d4cd22763e31b1d6ebfd6bb472373ef18fea08e7403cafb937daca20c9ee16ff",
    },
  ],
});
