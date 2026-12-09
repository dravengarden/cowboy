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
    | { readonly kind: "command"; readonly command: DesktopCommand }
  );

export function desktopPaletteItems({
  commands,
  sessions,
  drafts,
  visits,
  parents,
}: {
  commands: readonly DesktopCommand[];
  sessions: readonly SessionMeta[];
  drafts: readonly DraftMetadata[];
  visits: readonly DesktopVisit[];
  parents?: ReadonlyMap<string, string>;
}): DesktopPaletteItem[] {
  const recent = new Map(visits.map((visit) => [visit.key, visit.at]));
  const items: DesktopPaletteItem[] = [];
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
