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
  approved: {
    digest: "sha256:ed5da6fea5c9ab1dbb9162f8098f2a93e4fe791248887c7bc7b61ec1dfb588b0",
    blob: "1a1fc8ad3e30e5f3b30017053cd52f57b919dc1a",
    at: "2026-12-11T00:48:24.831Z",
    by: "owner (planner relay: 批准)",
  },
});
