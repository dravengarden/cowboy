import type { SessionPinnedDoc } from "../../api/pinnedDocsApi";
import { pinnedDocKey } from "../../pinnedDocs/model";
import type { ReviewPick } from "../../pinnedDocs/usePinnedDocSwitcher";
import { isManagedChild } from "../../managedCalls";
import type { DraftMetadata } from "../../documents/model";
import type { SessionMeta } from "../../protocol";
import { sessionProjectLabel } from "../../sessionProject";
import type { FuzzyPickerItem } from "../../ui/workbench/FuzzyPicker";
import type { DesktopVisit } from "../sessionVisits";
import type { DesktopCommand } from "./desktopCommandHelpers";
import { desktopCommandShortcut, desktopLeaderLabel, DESKTOP_WORKSPACE_PREFIX } from "./workspaceShortcuts";

export type DesktopPaletteItem = FuzzyPickerItem & { readonly available: boolean } & (
    | { readonly kind: "workspace"; readonly key: string }
    | { readonly kind: "review"; readonly pick: ReviewPick; readonly priority: number }
    | { readonly kind: "command"; readonly command: DesktopCommand }
  );

export function desktopPaletteItems({
  commands,
  sessions,
  drafts,
  visits,
  sidebarDocs = [],
  activeDocs = [],
  preferredDocId,
  activeSpec,
  parents,
}: {
  commands: readonly DesktopCommand[];
  sessions: readonly SessionMeta[];
  drafts: readonly DraftMetadata[];
  visits: readonly DesktopVisit[];
  sidebarDocs?: readonly SessionPinnedDoc[];
  activeDocs?: readonly SessionPinnedDoc[];
  preferredDocId?: string | undefined;
  activeSpec?: { sessionId: string; changeId: string; path?: string; title: string } | undefined;
  parents?: ReadonlyMap<string, string>;
}): DesktopPaletteItem[] {
  const recent = new Map(visits.map((visit) => [visit.key, visit.at]));
  const items: DesktopPaletteItem[] = [];
  if (activeSpec) items.push({
    kind: "review", pick: activeSpec, priority: 2, available: true, id: `spec-review:${activeSpec.sessionId}:${activeSpec.changeId}`,
    scope: "docs", title: activeSpec.title, category: "Active spec", subtitle: activeSpec.path ?? activeSpec.changeId, lastUsedAt: 0,
  });
  for (const doc of activeDocs) {
    if (!doc.session_id || doc.status !== "active" || doc.trashed_at_ms != null) continue;
    items.push({
      kind: "review", pick: { sessionId: doc.session_id, docId: doc.id }, priority: doc.id === preferredDocId ? 2 : 1,
      available: true, id: `review:${doc.id}`, title: doc.title, scope: "docs", category: "Pinned review",
      subtitle: doc.workspace_path ?? doc.revision_label, lastUsedAt: doc.updated_at_ms,
    });
  }
  for (const doc of sidebarDocs) {
    const key = pinnedDocKey(doc.id);
    items.push({ kind: "workspace", key, id: key, available: true, scope: "docs", title: doc.title,
      category: "Pinned document", subtitle: "Open standalone", lastUsedAt: recent.get(key) ?? doc.updated_at_ms });
  }
  for (const session of sessions) {
    if (session.trashed_at_ms !== undefined || session.closing || parents?.has(session.id) || isManagedChild(session)) continue;
    items.push({
      kind: "workspace",
      available: true,
      key: session.id,
      id: `session:${session.id}`,
      scope: "sessions",
      title: session.title,
      subtitle: sessionProjectLabel(session) ?? session.cwd,
      lastUsedAt: recent.get(session.id) ?? 0,
      category: "Session",
      running: session.status === "busy",
      previewMeta: [
        { label: "Provider", value: session.provider },
        { label: "Machine", value: session.machine_id ?? "" },
        { label: "Workspace", value: session.cwd },
      ],
      ...(session.attention?.approvals ? { badge: "Approval", badgeTone: "warning" as const } : {}),
      facets: { status: session.status },
    });
  }
  for (const draft of drafts) {
    if (draft.deleted || draft.kind !== "document") continue;
    const key = `draft:${draft.id}`;
    items.push({
      kind: "workspace",
      available: true,
      key,
      id: key,
      scope: "docs",
      title: draft.title || "Untitled draft",
      category: "Draft",
      lastUsedAt: recent.get(key) ?? draft.updated_at_ms,
    });
  }
  for (const command of commands) {
    if (command.id === "commandPalette.open") continue;
    const sequence = command.sequence;
    const shortcut =
      sequence?.[0] === DESKTOP_WORKSPACE_PREFIX && sequence.length > 1
        ? desktopLeaderLabel(sequence.slice(1).join(""))
        : desktopCommandShortcut(command);
    items.push({
      kind: "command",
      available: command.when?.() !== false,
      id: `command:${command.id}`,
      command,
      scope: command.group === "Settings" ? "settings" : "commands",
      title: command.title,
      subtitle: command.description ?? command.group,
      category: command.group,
      lastUsedAt: 0,
      keywords: [command.id],
      ...(shortcut ? { shortcut } : {}),
    });
  }
  return items;
}

export function comparePalettePriority(a: DesktopPaletteItem, b: DesktopPaletteItem): number {
  return Number(b.available) - Number(a.available) ||
    (b.kind === "review" ? b.priority : 0) - (a.kind === "review" ? a.priority : 0);
}
