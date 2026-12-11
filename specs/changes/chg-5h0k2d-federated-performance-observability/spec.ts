import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-5h0k2d",
  title: "Unified local-first Trace and Performance evidence",
  kind: "architecture",
  areas: [
    "observability",
    "platform",
    "execution",
    "agent-api",
    "web",
    "native-client",
    "providers",
    "accounts",
  ],
  targets: [
    "specs/domains/observability/federated-performance.md",
    "specs/domains/plugin-releases.md",
    "specs/domains/observability/telemetry-and-logs.md",
  ],
  created: "2026-12-11T13:23:45.433Z",
});
