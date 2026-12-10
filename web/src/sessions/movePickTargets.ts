import { desktopPickLabels } from "../desktop/commands/sessionJump";
import type { DraftMetadata } from "../documents/model";
import { folderAncestors, sessionFolderById, type SessionFoldersValue } from "../sessionFolders";
import type { SessionTree, SessionTreeRow } from "../sessionTree";
import type { MovePickSubject } from "./SessionListChrome";

export function movePickCurrentFolder(
  subject: MovePickSubject,
  folders: SessionFoldersValue,
  drafts: readonly DraftMetadata[],
  tree: SessionTree,
): string | null | undefined {
  if (subject.kind === "folder") return sessionFolderById(folders, subject.id)?.parent ?? null;
  if (subject.kind === "pinned_doc") return subject.currentFolder;
  if (subject.kind === "draft")
    return drafts.find((entry) => entry.id === subject.id)?.parent_id ?? null;
  return tree.folderOf.get(subject.id) ?? null;
}

export function computeMoveTargets({
  movePicking,
  movePick,
  sessionFolders,
  drafts,
  tree,
  listRows,
}: {
  movePicking: boolean;
  movePick: MovePickSubject | null;
  sessionFolders: SessionFoldersValue;
  drafts: readonly DraftMetadata[];
  tree: SessionTree;
  listRows: readonly SessionTreeRow[];
}): readonly { folder: string | null; label: string }[] {
  if (!movePicking || !movePick) return [];
  const excluded = new Set<string>();
  const current = movePickCurrentFolder(movePick, sessionFolders, drafts, tree);
  if (movePick.kind === "folder") {
    excluded.add(movePick.id);
    for (const candidate of sessionFolders.folders) {
      if (folderAncestors(sessionFolders, candidate.id).includes(movePick.id))
        excluded.add(candidate.id);
    }
  }
  const folders = [
    null,
    ...listRows.flatMap((row) => (row.kind === "folder" ? [row.folder.id] : [])),
  ].filter((folder) => folder !== current && !(folder !== null && excluded.has(folder)));
  const labels = desktopPickLabels(folders.length);
  return labels.map((label, index) => ({ folder: folders[index]!, label }));
}

// Only a complete destination label commits a move. Invalid keys retain the
// pending pair; Backspace clears it without leaving the focus layer.
export function movePickKeyIntent(
  targets: readonly { folder: string | null; label: string }[],
  prefix: string,
  key: string,
): { kind: "choose"; folder: string | null } | { kind: "pending"; prefix: string } {
  if (key === "Backspace") return { kind: "pending", prefix: "" };
  const typed = prefix + key.toLowerCase();
  const hit = targets.find((target) => target.label === typed);
  if (hit) return { kind: "choose", folder: hit.folder };
  return {
    kind: "pending",
    prefix: targets.some((target) => target.label.startsWith(typed)) ? typed : prefix,
  };
}
