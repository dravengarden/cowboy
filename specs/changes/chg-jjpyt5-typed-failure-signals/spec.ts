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
    digest: "sha256:07a5f0040704b21912c27d2ee529d29b51957c59cb9b8422c4e36d635d164cd4",
    blob: "da6670d93b66ed9c959b3eaf07187120db7de087",
    at: "2026-12-11T03:12:15.072Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
