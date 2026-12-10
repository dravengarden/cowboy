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
});
