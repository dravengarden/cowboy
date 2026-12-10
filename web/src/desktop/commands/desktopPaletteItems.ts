import type { DelegatedChildReviews, SessionPinnedDoc } from "../../api/pinnedDocsApi";
import { pinnedDocKey } from "../../pinnedDocs/model";
import type { ReviewPick } from "../../pinnedDocs/usePinnedDocSwitcher";
import { isManagedChild } from "../../managedCalls";
import type { DraftMetadata } from "../../documents/model";
import type { ConfigOption, SessionMeta } from "../../protocol";
import {
  effectiveSessionFolder,
  projectFolderIndex,
  type SessionFoldersValue,
} from "../../sessionFolders";
import { sessionProjectLabel } from "../../sessionProject";
import type { FuzzyPickerItem } from "../../ui/workbench/FuzzyPicker";
import type { DesktopVisit } from "../sessionVisits";
import type { DesktopCommand } from "./desktopCommandHelpers";
import {
  desktopCommandShortcut,
  desktopLeaderLabel,
  DESKTOP_WORKSPACE_PREFIX,
} from "./workspaceShortcuts";
import {
  paletteFolderPath,
  paletteSessionIdentity,
  paletteSessionOptions,
  paletteSessionState,
  type PaletteSessionOptions,
} from "./desktopPaletteMetadata";

export type PaletteDocumentSource =
  | { readonly type: "pinned"; readonly id: string; readonly revision: string }
  | { readonly type: "draft"; readonly id: string; readonly revision: number }
  | { readonly type: "spec"; readonly sessionId: string; readonly path?: string | undefined };

export type DesktopPaletteItem = FuzzyPickerItem & {
  readonly available: boolean;
  readonly recent?: boolean | undefined;
  readonly activityAt?: number | undefined;
  readonly session?: SessionMeta | undefined;
  readonly sessionOptions?: PaletteSessionOptions | undefined;
  readonly document?: PaletteDocumentSource | undefined;
  readonly unavailableReason?: string | undefined;
} & (
    | { readonly kind: "workspace"; readonly key: string }
    | { readonly kind: "review"; readonly pick: ReviewPick; readonly priority: number }
    | { readonly kind: "command"; readonly command: DesktopCommand }
  );

type PaletteSessionInputs = {
  readonly recent: ReadonlyMap<string, number>;
  readonly folders: SessionFoldersValue | undefined;
  readonly projectFolders: ReadonlyMap<string, string> | undefined;
  readonly options: ReadonlyMap<string, readonly ConfigOption[]> | undefined;
  readonly activityAt: ((id: string) => number | undefined) | undefined;
};

function sessionItem(session: SessionMeta, input: PaletteSessionInputs): DesktopPaletteItem {
  const config = paletteSessionOptions(session, input.options?.get(session.id));
  const workspace = sessionProjectLabel(session) ?? session.workspace_source_path ?? session.cwd;
  const folder = input.folders
    ? paletteFolderPath(
        input.folders,
        effectiveSessionFolder(session, input.folders, input.projectFolders),
      )
    : workspace;
  const visit = input.recent.get(session.id);
  const activityAt = Math.max(
    visit ?? 0,
    session.created_at_ms ?? 0,
    session.usage?.observed_at_ms ?? 0,
    input.activityAt?.(session.id) ?? 0,
  );
  const state = paletteSessionState(session);
  const identity = paletteSessionIdentity(session, config);
  return {
    kind: "workspace",
    available: true,
    key: session.id,
    id: `session:${session.id}`,
    scope: "sessions",
    title: session.title,
    subtitle: workspace,
    category: "Session",
    session,
    sessionOptions: config,
    recent: visit !== undefined,
    activityAt,
    lastUsedAt: visit ?? activityAt,
    running: session.status === "busy" || session.status === "starting",
    previewMeta: identity,
    searchFields: [
      { name: "folder", label: "Folder", text: folder, weight: 1 },
      { name: "worktree", label: "Worktree", text: session.cwd, weight: 0.8 },
      { name: "id", label: "Session ID", text: session.id, weight: 0.6 },
    ],
    facets: {
      provider: [
        session.provider,
        ...identity.filter((meta) => meta.label === "Provider").map((meta) => meta.value),
      ],
      machine: [
        session.machine_id ?? "local",
        ...identity.filter((meta) => meta.label === "Machine").map((meta) => meta.value),
      ],
      kind: "session",
      account: session.provider_account_id ?? "default",
      folder: [folder, workspace],
      status: [
        session.status,
        state,
        ...(session.status === "busy" ? ["running"] : []),
        ...(state === "Needs you" ? ["needs-you"] : []),
        ...(state === "Live" ? ["idle"] : []),
        ...(session.attention?.approvals ? ["approval"] : []),
        ...(session.status === "crashed" ? ["failed"] : []),
      ],
    },
  };
}

function pinnedDocumentFields(doc: SessionPinnedDoc, folders?: SessionFoldersValue) {
  const folder = paletteFolderPath(folders, doc.sidebar_folder_id);
  const path = doc.workspace_path ?? folder;
  return {
    scope: "docs",
    subtitle: doc.workspace_path?.split("/").slice(0, -1).join("/") || folder,
    document: { type: "pinned" as const, id: doc.id, revision: doc.snapshot_sha },
    activityAt: doc.updated_at_ms,
    previewMeta: [
      { label: "Path", value: path },
      ...(doc.branch ? [{ label: "Branch", value: doc.branch }] : []),
    ],
    previewBody: doc.summary ?? undefined,
    facets: { folder: [folder, path], kind: ["doc", "pinned document", doc.source_kind] },
  };
}

function commandItem(
  command: DesktopCommand,
  settingValues: Readonly<Record<string, string>>,
): DesktopPaletteItem {
  const available = command.when?.() !== false;
  const reason = !available
    ? typeof command.disabledReason === "function"
      ? command.disabledReason()
      : command.disabledReason
    : undefined;
  const unavailableReason = available ? undefined : reason?.trim() || "Unavailable";
  const sequence = command.sequence;
  const shortcut =
    sequence?.[0] === DESKTOP_WORKSPACE_PREFIX && sequence.length > 1
      ? desktopLeaderLabel(sequence.slice(1).join(""))
      : desktopCommandShortcut(command);
  const settingValue = settingValues[command.id];
  return {
    kind: "command",
    available,
    unavailableReason,
    id: `command:${command.id}`,
    command,
    scope: command.group === "Settings" ? "settings" : "commands",
    title: command.title,
    subtitle: command.description ?? command.group,
    category: command.group,
    lastUsedAt: 0,
    keywords: [command.id],
    shortcut,
    previewMeta: [
      { label: "Group", value: command.group },
      ...(shortcut ? [{ label: "Shortcut", value: shortcut }] : []),
      ...(settingValue ? [{ label: "Current value", value: settingValue }] : []),
      { label: "Availability", value: unavailableReason ?? "Available" },
    ],
    previewBody: command.description,
    facets: {
      status: available ? "available" : "unavailable",
      kind: [command.group === "Settings" ? "setting" : "command", command.group],
    },
  };
}

export function desktopPaletteItems({
  commands,
  sessions,
  drafts,
  visits,
  sidebarDocs = [],
  activeDocs = [],
  delegatedChildren = [],
  preferredDocId,
  activeSpec,
  parents,
  folders,
  options,
  activityAt,
  settingValues = {},
}: {
  commands: readonly DesktopCommand[];
  sessions: readonly SessionMeta[];
  drafts: readonly DraftMetadata[];
  visits: readonly DesktopVisit[];
  sidebarDocs?: readonly SessionPinnedDoc[];
  activeDocs?: readonly SessionPinnedDoc[];
  delegatedChildren?: readonly DelegatedChildReviews[];
  preferredDocId?: string | undefined;
  activeSpec?: { sessionId: string; changeId: string; path?: string; title: string } | undefined;
  parents?: ReadonlyMap<string, string>;
  folders?: SessionFoldersValue;
  options?: ReadonlyMap<string, readonly ConfigOption[]>;
  activityAt?: (id: string) => number | undefined;
  settingValues?: Readonly<Record<string, string>>;
}): DesktopPaletteItem[] {
  const recent = new Map(visits.map((visit) => [visit.key, visit.at]));
  const items: DesktopPaletteItem[] = [];
  if (activeSpec)
    items.push({
      kind: "review",
      pick: activeSpec,
      priority: 2,
      available: true,
      id: `spec-review:${activeSpec.sessionId}:${activeSpec.changeId}`,
      scope: "docs",
      title: activeSpec.title,
      category: "Active spec",
      subtitle: activeSpec.path ?? activeSpec.changeId,
      lastUsedAt: 0,
      document: { type: "spec", sessionId: activeSpec.sessionId, path: activeSpec.path },
      previewMeta: [{ label: "Path", value: activeSpec.path ?? activeSpec.changeId }],
      facets: { kind: ["doc", "spec"] },
    });
  for (const doc of activeDocs) {
    if (!doc.session_id || doc.status !== "active" || doc.trashed_at_ms != null) continue;
    items.push({
      ...pinnedDocumentFields(doc, folders),
      kind: "review",
      pick: { sessionId: doc.session_id, docId: doc.id },
      priority: doc.id === preferredDocId ? 2 : 1,
      available: true,
      id: `review:${doc.id}`,
      title: doc.title,
      category: "Pinned review",
      lastUsedAt: doc.updated_at_ms,
    });
  }
  for (const child of delegatedChildren) {
    const repo = child.workspace_name ?? child.title ?? child.session_id;
    for (const doc of child.docs) {
      if (!doc.session_id || doc.status !== "active" || doc.trashed_at_ms != null) continue;
      items.push({
        ...pinnedDocumentFields(doc, folders),
        kind: "review",
        pick: { sessionId: doc.session_id, docId: doc.id },
        priority: doc.request_feedback ? 1.5 : 1,
        available: true,
        id: `delegated-review:${child.session_id}:${doc.id}`,
        title: doc.title,
        subtitle: `${repo} · ${child.delegation_task_id ?? child.session_id}${doc.request_feedback ? " · Needs review" : ""}`,
        category: "Delegated",
        lastUsedAt: doc.updated_at_ms,
      });
    }
  }
  for (const doc of sidebarDocs) {
    const key = pinnedDocKey(doc.id);
    items.push({
      ...pinnedDocumentFields(doc, folders),
      kind: "workspace",
      key,
      id: key,
      available: true,
      title: doc.title,
      category: "Pinned document",
      recent: recent.has(key),
      lastUsedAt: recent.get(key) ?? doc.updated_at_ms,
    });
  }
  const projectFolders = folders ? projectFolderIndex(folders) : undefined;
  for (const session of sessions) {
    if (
      session.trashed_at_ms !== undefined ||
      session.closing ||
      parents?.has(session.id) ||
      isManagedChild(session)
    )
      continue;
    items.push(sessionItem(session, { recent, folders, projectFolders, options, activityAt }));
  }
  for (const draft of drafts) {
    if (draft.deleted || draft.kind !== "document") continue;
    const key = `draft:${draft.id}`;
    const path = paletteFolderPath(folders, draft.parent_id);
    items.push({
      kind: "workspace",
      available: true,
      key,
      id: key,
      scope: "docs",
      title: draft.title || "Untitled draft",
      category: "Draft",
      subtitle: path,
      recent: recent.has(key),
      activityAt: draft.updated_at_ms,
      lastUsedAt: recent.get(key) ?? draft.updated_at_ms,
      document: { type: "draft", id: draft.id, revision: draft.revision },
      previewMeta: [{ label: "Path", value: `${path}/${draft.title || "Untitled draft"}` }],
      facets: { folder: path, kind: ["doc", "draft"] },
    });
  }
  for (const command of commands) {
    if (command.id !== "commandPalette.open") items.push(commandItem(command, settingValues));
  }
  return items;
}

export function comparePalettePriority(a: DesktopPaletteItem, b: DesktopPaletteItem): number {
  return (
    Number(b.available) - Number(a.available) ||
    (b.kind === "review" ? b.priority : 0) - (a.kind === "review" ? a.priority : 0)
  );
}
