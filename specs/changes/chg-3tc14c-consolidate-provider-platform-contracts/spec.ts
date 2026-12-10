import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-3tc14c",
  title: "Consolidate Provider platform, uninstall and account acceptance contracts",
  kind: "feature",
  areas: ["platform", "providers", "accounts", "state", "execution", "agent-api"],
  targets: [
    "specs/architecture/platform-releases.md",
    "specs/domains/plugin-releases.md",
    "specs/domains/provider-contracts.md",
    "specs/domains/plugin-uninstall-lifecycle.md",
    "specs/domains/session-deletion-lifecycle.md",
    "specs/domains/accounts/provider-account-admission-and-acceptance.md",
  ],
  created: "2026-12-10T22:15:26.700Z",
});
