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
  approved: {
    digest: "sha256:bfce1c419f0373cbe5d998e317b50ccd23092d0ae55bbc637501c7c72a329deb",
    blob: "e4ac5b95a52233fa28f7eb3a1c0b66e4bd24b464",
    at: "2026-12-12T02:49:05.791Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
