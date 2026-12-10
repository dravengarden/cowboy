import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-wh6gjz",
  title: "Plugin review extensions (M2 & M3): GitHub resources and installable Vasco plugin",
  kind: "architecture",
  areas: ["spec-review", "providers", "state", "agent-api", "code-workspace", "web", "execution"],
  targets: [
    "specs/architecture/reviewable-resources.md",
    "specs/ui/spec-review.md",
    "specs/domains/durable-store.md",
  ],
  created: "2026-12-10T14:23:00.893Z",
  refs: ["adr-4p2k7j"],
  approved: {
    digest: "sha256:e9b5007f560cd0eb6aa6c29400859e49305e673c32b32a04003f811e91d38b3b",
    blob: "e5522e3b93571dbebe76995af2650f827df63dd4",
    at: "2026-12-10T14:45:02.490Z",
    by: "draven <dravengarden@gmail.com>",
  },
});
