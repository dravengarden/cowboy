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
});
