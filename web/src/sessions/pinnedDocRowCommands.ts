import { pinnedDocKey } from "../pinnedDocs/model";
import { knownPinnedDoc, updatePinnedDoc } from "../pinnedDocs/library";
import { requestPinnedDocActions } from "../pinnedDocs/sidebarActions";
import { documentNotice } from "../documents/DocumentNotifications";
import type { SessionListCommandContext, SessionRowCommand } from "./useSessionListCommands";

export function executePinnedDocRow(
  ctx: SessionListCommandContext,
  command: SessionRowCommand,
  id: string,
) {
  const doc = knownPinnedDoc(id);
  if (!doc) return;
  if (command === "open") {
    ctx.setPinned(false);
    ctx.onPick(pinnedDocKey(id));
  } else if (command === "left" && doc.sidebar_folder_id)
    ctx.focusRow(`folder:${doc.sidebar_folder_id}`);
  else if (command === "move" && ctx.desktop) ctx.startMovePick(pinnedDocKey(id));
  else if (command === "move" || command === "settings") requestPinnedDocActions(id);
  else if (command === "trash")
    void updatePinnedDoc(id, { trashed: true }).catch((error: Error) =>
      documentNotice(error.message),
    );
  else if (command === "newFolder")
    ctx.setNamePrompt({ mode: "create", parent: doc.sidebar_folder_id || null });
  else if (command === "newSession") ctx.onNewInFolder?.(doc.sidebar_folder_id || null);
}
