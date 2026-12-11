import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-jjpyt5",
  title: "Typed failure signals: no swallowed errors, a code registry and a triage-to-regression loop",
  kind: "architecture",
  areas: ["observability", "web", "platform", "execution", "state"],
  targets: [
    "specs/architecture/failure-signals.md",
    "specs/domains/observability/telemetry-and-logs.md",
  ],
  created: "2026-12-11T02:51:36.604Z",
  approved: {
    digest: "sha256:fd90013d900cc70694508505abf573c6967a650f48cd09cf80be1bcbda773898",
    blob: "eb3daf12341e986ca9ebce7b2a50418f6b2f8865",
    at: "2026-12-11T05:42:42.893Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
