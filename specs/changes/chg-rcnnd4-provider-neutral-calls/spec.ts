import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-rcnnd4",
  title: "Provider-neutral calls, reviews and delegation from declared capabilities",
  kind: "architecture",
  areas: ["model-routing", "execution"],
  targets: [
    "specs/domains/execution/managed-calls-and-delegation.md",
    "specs/domains/provider-contracts.md",
  ],
  created: "2026-12-11T13:08:18.420Z",
  refs: ["columbus:chg-ty9hns", "chg-tn61bc"],
});
