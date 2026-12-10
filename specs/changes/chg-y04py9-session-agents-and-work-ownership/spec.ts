import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-y04py9",
  title: "Session agents and session-owned work",
  kind: "architecture",
  areas: ["execution", "state", "agent-api", "accounts", "web"],
  targets: [
    "specs/architecture/session-agents-and-work.md",
    "specs/domains/session-deletion-lifecycle.md",
  ],
  created: "2026-12-10T08:10:16.166Z",
});
