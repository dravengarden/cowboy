import { defineSpecChange } from "vasco/dsl";

export default defineSpecChange({
  version: 1,
  id: "chg-913f1h",
  title: "Consolidate Desktop, frontend budgets, navigation and client ownership contracts",
  kind: "feature",
  areas: [
    "web",
    "state",
    "observability",
    "code-workspace",
    "platform",
    "execution",
    "providers",
    "native-client",
    "agent-api",
    "spec-review",
  ],
  targets: [
    "specs/ui/web/desktop-cockpit-and-shortcuts.md",
    "specs/ui/web/desktop-layout-and-controls.md",
    "specs/ui/web/shell-continuity-and-perf.md",
    "specs/ui/web/performance-budgets.md",
    "specs/ui/web/background-work-and-navigation.md",
    "specs/domains/code-workspace/workspaces-and-artifacts.md",
    "specs/domains/client-state-sync.md",
    "specs/domains/client-resource-lifetimes.md",
    "specs/domains/native-client.md",
    "specs/ui/web/widget-rendering.md",
    "specs/ui/web/composer-transcript-and-mobile.md",
  ],
  created: "2026-12-10T22:15:27.553Z",
});
