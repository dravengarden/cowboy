import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-kaszke",
  title: "Client memory budgets, ownership and evidence",
  kind: "architecture",
  areas: ["web", "native-client", "observability", "platform"],
  targets: ["specs/domains/client-memory.md"],
  created: "2026-12-11T12:27:32.748Z",
});
