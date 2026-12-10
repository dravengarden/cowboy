import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-f8vagh",
  title: "In-flight delegated work moves to a new session by explicit transfer",
  kind: "bug",
  areas: ["execution", "state", "agent-api", "web"],
  targets: [
    "specs/domains/execution/managed-calls-and-delegation.md",
    "specs/domains/session-deletion-lifecycle.md",
    "specs/ui/web/background-work-and-navigation.md",
  ],
  created: "2026-12-10T07:25:08.490Z",
  approved: {
    digest: "sha256:86fc014826ddbb68d0c34f09c704444eaa3dca428f0822a8e37232bb0a6388b1",
    blob: "7bf30117b86947885e82fbc20cdadf460344e94b",
    at: "2026-12-10T07:43:27.842Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
