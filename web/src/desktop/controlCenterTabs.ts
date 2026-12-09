export const CONTROL_CENTER_TABS = [
  { value: "settings", label: "Settings", shortcut: "1" },
  { value: "notifications", label: "Notifications", shortcut: "2" },
  { value: "providers", label: "Providers", shortcut: "3" },
  { value: "machines", label: "Machines", shortcut: "4" },
  { value: "info", label: "Info", shortcut: "5" },
  { value: "logs", label: "Logs", shortcut: "6" },
  { value: "account", label: "Account", shortcut: "7" },
  { value: "experiments", label: "Experiments", shortcut: "8" },
  { value: "integration", label: "Matrix Integration", shortcut: "9" },
] as const;

// Upgrades is a v4/Touch destination, not a replacement for any legacy
// Control Center tab or its shortcut.
export type ControlCenterTab = (typeof CONTROL_CENTER_TABS)[number]["value"] | "upgrades";

export function controlCenterTabForShortcut(key: string): ControlCenterTab | null {
  return CONTROL_CENTER_TABS.find((tab) => tab.shortcut === key)?.value ?? null;
}

export function adjacentControlCenterTab(
  current: ControlCenterTab,
  direction: -1 | 1,
): ControlCenterTab {
  const index = CONTROL_CENTER_TABS.findIndex((tab) => tab.value === current);
  const next = (index + direction + CONTROL_CENTER_TABS.length) % CONTROL_CENTER_TABS.length;
  return CONTROL_CENTER_TABS[next]?.value ?? "settings";
}

// Desktop v4 uses a separate IA; legacy entry points and touch routes retain
// their stable public identifiers.
export const SETTINGS_V4_SECTIONS = [
  "Appearance & Reading",
  "Editor & Keys",
  "Notifications",
  "Agents & Skills",
  "Providers & Accounts",
  "Machines & Placement",
  "Usage & Quotas",
  "Observability & Performance",
  "Upgrades & Rollouts",
  "Account, Security & Diagnostics",
] as const;

/** Use names wherever a consumer refers to a section, not its position. */
export const SETTINGS_V4_INDEX = {
  appearance: SETTINGS_V4_SECTIONS.indexOf("Appearance & Reading"),
  editor: SETTINGS_V4_SECTIONS.indexOf("Editor & Keys"),
  notifications: SETTINGS_V4_SECTIONS.indexOf("Notifications"),
  agents: SETTINGS_V4_SECTIONS.indexOf("Agents & Skills"),
  providers: SETTINGS_V4_SECTIONS.indexOf("Providers & Accounts"),
  machines: SETTINGS_V4_SECTIONS.indexOf("Machines & Placement"),
  usage: SETTINGS_V4_SECTIONS.indexOf("Usage & Quotas"),
  observability: SETTINGS_V4_SECTIONS.indexOf("Observability & Performance"),
  upgrades: SETTINGS_V4_SECTIONS.indexOf("Upgrades & Rollouts"),
  account: SETTINGS_V4_SECTIONS.indexOf("Account, Security & Diagnostics"),
} as const;

export function settingsV4SectionShortcutLabel(index: number): string {
  return index === 9 ? "0" : String(index + 1);
}

/** Independent of the legacy Control Center shortcuts; use canonical digits. */
export function settingsV4SectionForShortcut(key: string): number | null {
  const index = SETTINGS_V4_SECTIONS.findIndex((_, i) => settingsV4SectionShortcutLabel(i) === key);
  return index < 0 ? null : index;
}

export function adjacentSettingsV4Section(current: number, direction: -1 | 1): number {
  const count = SETTINGS_V4_SECTIONS.length;
  return (current + direction + count) % count;
}

export function settingsV4Section(tab: ControlCenterTab, focus: "agent" | "code"): number {
  switch (tab) {
    case "settings":
      return focus === "code" ? SETTINGS_V4_INDEX.editor : SETTINGS_V4_INDEX.appearance;
    case "notifications":
      return SETTINGS_V4_INDEX.notifications;
    case "integration":
      return SETTINGS_V4_INDEX.agents;
    case "providers":
      return SETTINGS_V4_INDEX.providers;
    case "machines":
      return SETTINGS_V4_INDEX.machines;
    case "info":
      return SETTINGS_V4_INDEX.usage;
    case "logs":
      return SETTINGS_V4_INDEX.observability;
    case "upgrades":
      return SETTINGS_V4_INDEX.upgrades;
    case "account":
    case "experiments":
      return SETTINGS_V4_INDEX.account;
  }
}
