import type { ProviderCatalogEntry } from "@cowboy/provider-ui";
import { managementEntryFixture } from "../providerManagement.fixture";
import type { SessionMeta } from "../protocol";
import type { SessionFoldersValue } from "../sessionFolders";
import type { DraftMetadata } from "../documents/model";

/** Visible, distinct synthetic Provider assets; no product account or runtime. */
export function sidebarProviderFixtures(): ProviderCatalogEntry[] {
  return ["codex", "claude-code", "gemini"].map((provider, index) => {
    const entry = managementEntryFixture(provider);
    entry.publisher = entry.manifest.publisher;
    entry.manifest.display.name = ["Codex", "Claude Code", "Gemini"][index]!;
    entry.manifest.ui.assets = entry.manifest.ui.assets.map((asset) =>
      asset.id === "icon"
        ? {
            ...asset,
            accessible_label: `${provider} fixture icon`,
            content: {
              kind: "vector_path",
              view_box: "0 0 24 24",
              path: [
                "M12 2L22 12L12 22L2 12Z",
                "M12 1L16 8L23 12L16 16L12 23L8 16L1 12L8 8Z",
                "M3 3H21V21H3Z",
              ][index]!,
              fill: ["#64748b", "#c97c50", "#6682ed"][index]!,
            },
          }
        : asset,
    );
    return entry;
  });
}

export const quietSidebarSession: SessionMeta = {
  id: "sidebar-quiet",
  title: "Release notes",
  provider: "gemini",
  cwd: "/fixture",
  machine_id: "hawk",
  status: "running",
  origin: "web",
};

export function sidebarFixtureData() {
  const base: SessionMeta = { ...quietSidebarSession, provider: "codex" };
  const parent: SessionMeta = {
    ...base,
    id: "sidebar-parent",
    title: "cardea-v3-cut",
    status: "busy",
    attention: { approvals: 1, questions: 0 },
    paused: true,
  };
  const sessions: SessionMeta[] = [
    {
      ...base,
      id: "sidebar-offline",
      title: "Offline investigation",
      provider: "claude-code",
      status: "exited",
    },
    quietSidebarSession,
    {
      ...base,
      id: "sidebar-update",
      title: "Update package and run checks later",
      provider: "claude-code",
      status: "exited",
      provider_update_available: { version: "2.0.0", digest: "new" },
      next_schedule_ms: 1_999_999_999_000,
    },
    {
      ...base,
      id: "sidebar-fork",
      title: "Release fork",
      provider: "claude-code",
      status: "running",
      forked_from: parent.id,
    },
    {
      ...base,
      id: "sidebar-worker",
      title: "Audit parity",
      status: "busy",
      parent_session_id: parent.id,
      parent_relation: "delegation",
      delegation_task_id: "t1",
    },
    parent,
  ];
  const folders: SessionFoldersValue = {
    folders: [
      { id: "sidebar-cardea", name: "Cardea", parent: null, position: 0, project: "cardea" },
      {
        id: "sidebar-release",
        name: "Release v3",
        parent: "sidebar-cardea",
        position: 0,
        project: null,
      },
    ],
    placement: {
      "sidebar-parent": "sidebar-cardea",
      "sidebar-fork": "sidebar-cardea",
      "sidebar-worker": "sidebar-cardea",
      "sidebar-update": "sidebar-release",
    },
  };
  const draft: DraftMetadata = {
    id: "sidebar-draft",
    title: "Release handoff",
    kind: "document",
    parent_id: "sidebar-cardea",
    revision: 1,
    body_revision: 1,
    metadata_revision: 1,
    updated_at_ms: 1,
    deleted: false,
  };
  return { sessions, folders, draft };
}
