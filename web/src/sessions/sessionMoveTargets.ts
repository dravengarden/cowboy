import type { DraftMetadata } from "../documents/model";
import { folderAncestors, sessionFolderById, type SessionFoldersValue } from "../sessionFolders";
import type { SessionTree, SessionTreeRow } from "../sessionTree";
import { desktopPickLabels } from "../desktop/commands/sessionJump";
import type { MovePickSubject } from "./SessionListChrome";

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
  let current: string | null | undefined;
  if (movePick.kind === "folder") {
    excluded.add(movePick.id);
    for (const candidate of sessionFolders.folders) {
      if (folderAncestors(sessionFolders, candidate.id).includes(movePick.id)) {
        excluded.add(candidate.id);
      }
    }
    current = sessionFolderById(sessionFolders, movePick.id)?.parent ?? null;
  } else if (movePick.kind === "pinned_doc") {
    current = movePick.currentFolder;
  } else if (movePick.kind === "draft") {
    current = drafts.find((entry) => entry.id === movePick.id)?.parent_id ?? null;
  } else {
    current = tree.folderOf.get(movePick.id) ?? null;
  }
  const folders = [
    null,
    ...listRows.flatMap((row) => (row.kind === "folder" ? [row.folder.id] : [])),
  ].filter((folder) => folder !== current && !(folder !== null && excluded.has(folder)));
  const labels = desktopPickLabels(folders.length);
  return folders.map((folder, index) => ({ folder, label: labels[index]! }));
}
