import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-kaszke",
  title: "Client resource budgets and optional signed resource Providers",
  kind: "architecture",
  areas: ["web", "native-client", "observability", "platform", "providers"],
  targets: [
    "specs/domains/client-resource-budgets.md",
    "specs/domains/client-resource-ownership.md",
    "specs/domains/client-resource-evidence.md",
    "specs/domains/client-resource-io.md",
    "specs/domains/client-resource-providers.md",
  ],
  created: "2026-12-11T12:27:32.748Z",
});
