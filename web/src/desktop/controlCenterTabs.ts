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

export type ControlCenterTab = (typeof CONTROL_CENTER_TABS)[number]["value"];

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
  "Account, Security & Diagnostics",
] as const;

/** The Settings workbench's numbered navigation is independent of the
 * legacy Control Center shortcuts. Accept only the canonical section number. */
export function settingsV4SectionForShortcut(key: string): number | null {
  const number = Number(key);
  return Number.isInteger(number) &&
    number >= 1 &&
    number <= SETTINGS_V4_SECTIONS.length &&
    key === String(number)
    ? number - 1
    : null;
}

export function adjacentSettingsV4Section(current: number, direction: -1 | 1): number {
  const count = SETTINGS_V4_SECTIONS.length;
  return (current + direction + count) % count;
}

export function settingsV4Section(tab: ControlCenterTab, focus: "agent" | "code"): number {
  switch (tab) {
    case "settings":
      return focus === "code" ? 1 : 0;
    case "notifications":
      return 2;
    case "integration":
      return 3;
    case "providers":
      return 4;
    case "machines":
      return 5;
    case "info":
      return 6;
    case "logs":
      return 7;
    case "account":
    case "experiments":
      return 8;
  }
}
