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
  approved: {
    digest: "sha256:fc1e6476665732223d1f3e5f05c2d6cbd2435fa7b857547ee64c8b3e49b8983d",
    blob: "7917e6ddee34e2c7d227c185d609042d4917f40b",
    at: "2026-12-12T02:48:49.897Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
