/**
 * Typed fixtures for the Desktop v4 sidebar, top-tab and Create flows.
 *
 * Provider names, presets and account labels come from the real manifests via
 * `providerFacts.ts`; projects and machines mirror `mockCowboyFixtures.ts`.
 * Folder defaults use production's keys (`web/src/folderDefaults.ts`), plus an
 * `account` default the v4 Create form preselects.
 */
import {
  DEMO_PROVIDERS,
  DEMO_PROVIDER_IDS,
  demoPreset,
  type DemoPreset,
  type DemoProviderId,
} from "../fixtures/providerFacts";
import type { RowBadge } from "../stories/Drafts/cockpitFixtures";
import { DEMO_NOW } from "./mockCowboyFixtures";

export type SidebarMachineId = "hawk" | "falcon" | "ovh";

export interface SidebarMachine {
  readonly id: SidebarMachineId;
  readonly detail: string;
  readonly online: boolean;
}

export const SIDEBAR_MACHINES: readonly SidebarMachine[] = [
  { id: "hawk", detail: "NixOS dev server · 64 cores", online: true },
  { id: "falcon", detail: "MacBook Pro · Xcode", online: true },
  { id: "ovh", detail: "OVH runtime-only · last seen 14m ago", online: false },
];

export interface SidebarProject {
  readonly id: string;
  /** Short `owner/name` label, production's project row title. */
  readonly label: string;
  readonly path: string;
  readonly machines: readonly SidebarMachineId[];
}

export const SIDEBAR_PROJECTS: readonly SidebarProject[] = [
  {
    id: "proj-cardea",
    label: "columbus/cardea",
    path: "/srv/storage/fast0/projects/columbus/cardea",
    machines: ["hawk", "falcon"],
  },
  {
    id: "proj-columbus",
    label: "projects/columbus",
    path: "/srv/storage/fast0/projects/columbus",
    machines: ["hawk"],
  },
  {
    id: "proj-cowboy",
    label: "worktrees/cowboy",
    path: "/srv/storage/fast0/agent/worktrees/cowboy/storybook-11",
    machines: ["hawk"],
  },
  {
    id: "proj-garden",
    label: "src/garden",
    path: "/Users/demo/src/garden",
    machines: ["falcon"],
  },
  {
    id: "proj-cowboy-ios",
    label: "src/cowboy-ios",
    path: "/Users/demo/src/cowboy-ios",
    machines: ["falcon"],
  },
  {
    id: "proj-stormbird",
    label: "workspaces/stormbird",
    path: "/opt/workspaces/stormbird",
    machines: ["ovh", "hawk"],
  },
  {
    id: "proj-marketplace",
    label: "suger/marketplace-service",
    path: "/srv/storage/fast0/workspaces/suger/projects/marketplace-service",
    machines: ["hawk"],
  },
];

export interface SidebarAccount {
  readonly id: string;
  readonly provider: DemoProviderId;
  /** The account's own name (Lark, Pika, Husky, Finch, Kite). */
  readonly name: string;
  /** Plan text after the name (`Max 20x`). */
  readonly plan: string;
  readonly browserEnabled: boolean;
}

/** One account per Provider, named exactly as the quota strip and settings do. */
export const SIDEBAR_ACCOUNTS: readonly SidebarAccount[] = DEMO_PROVIDER_IDS.map((provider) => {
  const info = DEMO_PROVIDERS[provider];
  const [name = info.accountLabel, plan = ""] = info.accountLabel.split(" · ");
  return {
    id: info.account,
    provider,
    name,
    plan,
    browserEnabled: provider !== "deepseek-harness",
  };
});

export function providerName(provider: DemoProviderId): string {
  return DEMO_PROVIDERS[provider].manifest.display.name;
}

export function providerPresets(provider: DemoProviderId): readonly DemoPreset[] {
  return DEMO_PROVIDERS[provider].manifest.configuration.presets;
}

export function defaultPresetId(provider: DemoProviderId): string {
  return (
    providerPresets(provider).find((p) => p.is_default)?.id ?? demoPreset(provider).id
  );
}

/** Production's folder default keys (`FOLDER_DEFAULT_FIELDS`) plus `account`. */
export interface SidebarFolderDefaults {
  readonly project?: string | undefined;
  readonly machine?: SidebarMachineId | undefined;
  readonly provider?: DemoProviderId | undefined;
  readonly preset?: string | undefined;
  readonly account?: string | undefined;
  readonly language_servers?: "on" | "off" | undefined;
}

export type SidebarFolderDefaultKey = keyof SidebarFolderDefaults;

/** Every key resolved to a value (folder chain, then global). */
export type SidebarResolvedDefaults = {
  [K in SidebarFolderDefaultKey]-?: NonNullable<SidebarFolderDefaults[K]>;
};

/** Production wording (`FOLDER_DEFAULT_FIELDS`) for each key. */
export const SIDEBAR_FOLDER_DEFAULT_LABELS: Record<SidebarFolderDefaultKey, string> = {
  project: "Project",
  machine: "Files and commands on",
  provider: "Agent",
  account: "Account",
  preset: "Model and reasoning preset",
  language_servers: "Project language servers",
};

/** Global fallbacks when no folder sets a value (production `automatic`). */
export const SIDEBAR_GLOBAL_DEFAULTS: SidebarResolvedDefaults = {
  project: "proj-columbus",
  machine: "hawk",
  provider: "claude-code",
  preset: defaultPresetId("claude-code"),
  account: DEMO_PROVIDERS["claude-code"].account,
  language_servers: "on",
};

/** Seed defaults keyed by folder id (Cardea binds its project; Release v3 overrides the preset). */
export const SIDEBAR_SEED_FOLDER_DEFAULTS: Readonly<Record<string, SidebarFolderDefaults>> = {
  "ws-cardea": {
    project: "proj-cardea",
    machine: "hawk",
    provider: "claude-code",
    preset: "opus-high",
    account: DEMO_PROVIDERS["claude-code"].account,
  },
  "ws-cardea-release": { preset: "opus-max" },
  "ws-garden": {
    project: "proj-garden",
    machine: "falcon",
    provider: "antigravity",
    preset: "gemini-neon-high",
    account: DEMO_PROVIDERS.antigravity.account,
  },
  "ws-garden-type": { provider: "deepseek-harness", preset: "deepseek-flash-max", account: DEMO_PROVIDERS["deepseek-harness"].account },
  "ws-stormbird": {
    project: "proj-stormbird",
    machine: "ovh",
    provider: "codex",
    preset: "sol-6-2-max",
    account: DEMO_PROVIDERS.codex.account,
    language_servers: "off",
  },
};

export interface SidebarSeedFolder {
  readonly id: string;
  readonly name: string;
  readonly parentId: string;
  readonly binding: string;
  /** Titles of existing items the seed files here (first match wins). */
  readonly adoptTitles: readonly string[];
}

/** Nested folders: production folders nest; the v4 projection is flat. */
export const SIDEBAR_SEED_SUBFOLDERS: readonly SidebarSeedFolder[] = [
  {
    id: "ws-cardea-release",
    name: "Release v3",
    parentId: "ws-cardea",
    binding: "inherits columbus/cardea",
    adoptTitles: ["D1 · cardea-prod"],
  },
  {
    id: "ws-garden-type",
    name: "排版 Typography",
    parentId: "ws-garden",
    binding: "inherits src/garden",
    adoptTitles: [],
  },
];

/**
 * Row facts the session projection does not carry yet (L48): an offline
 * machine and a keepalive. Keyed by item title.
 */
export const SIDEBAR_EXTRA_ROW_FACTS: Readonly<Record<string, readonly RowBadge[]>> = {
  "outbox-runner-log-inspection": [
    {
      id: "offline",
      label: "Machine offline",
      tone: "error",
      icon: "offline",
      hint: "ovh has not checked in for 14 minutes — the session resumes when it reconnects",
    },
  ],
  "apns-retry-jitter": [
    {
      id: "keepalive",
      label: "Keepalive",
      tone: "info",
      icon: "live",
      hint: "Kept warm until 18:00 — the runtime is not hibernated while idle",
    },
  ],
};

/** Minutes since each item was last opened on this device (`sessionVisits.ts`). */
export const SIDEBAR_SEED_VISIT_MINUTES: Readonly<Record<string, number>> = {
  "apns-retry-jitter": 4,
  "v3-envelope-spec.md": 22,
  "书架 · typography follow-up": 95,
  "outbox-runner-log-inspection": 180,
  "OVH Chromium · Husky": 60 * 26,
  "ovh-tailnet-notes.md": 60 * 50,
  "book-cover-spec.md": 60 * 75,
};

export const SIDEBAR_DEMO_NOW = DEMO_NOW;

/** Pick labels in key priority, home row first (production `DESKTOP_JUMP_LABELS`). */
export const SIDEBAR_PICK_ALPHABET = "asdfghjklqwertyuiopzxcvbnm";

/** Past 26 targets every label is two letters, so none is a prefix of another. */
export function sidebarPickLabels(count: number): string[] {
  const pool = [...SIDEBAR_PICK_ALPHABET];
  if (count <= pool.length) return pool.slice(0, count);
  const labels: string[] = [];
  for (const first of pool) {
    for (const second of pool) {
      if (labels.length === count) return labels;
      labels.push(first + second);
    }
  }
  return labels;
}

/** `now`, `5m`, `3h`, `2d` (production `desktopRecentAge`). */
export function sidebarRecentAge(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${String(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h`;
  return `${String(Math.floor(hours / 24))}d`;
}
