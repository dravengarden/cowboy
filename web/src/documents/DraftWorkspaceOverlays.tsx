import { Menu, MenuItem } from "@mui/material";
import type { MutableRefObject } from "react";
import { flushSync } from "react-dom";
import {
  FolderNameShell,
  FolderPickerShell,
} from "../SessionFolderUi";
import { DraftDestinationPicker } from "../DraftDestinationPicker";
import { recordUndo } from "../undoActions";
import type { DraftFlush } from "./DraftEditor";
import { DraftTrashConfirmation } from "./DraftTrashConfirmation";
import { copyDraftToSession } from "./transfer";
import type { DraftChange, DraftMetadata, draftFolderTree } from "./model";
import { draftRepository } from "./store";

export type DraftEntryMenu = { entry: DraftMetadata; anchor: HTMLElement };
export type DraftNamingDialog = { kind: "folder" | "rename"; entry?: DraftMetadata };

function DraftEntryContextMenu({
  menu,
  setMenu,
  setNaming,
  setMoving,
  setDeleting,
  setDestination,
  attempt,
  change,
}: {
  menu: DraftEntryMenu | null;
  setMenu: (next: DraftEntryMenu | null) => void;
  setNaming: (next: DraftNamingDialog | null) => void;
  setMoving: (next: DraftMetadata | null) => void;
  setDeleting: (next: DraftMetadata | null) => void;
  setDestination: (next: string | null) => void;
  attempt: (action: () => Promise<void>) => void;
  change: (entry: DraftMetadata, op: DraftChange) => Promise<void>;
}): React.JSX.Element {
  return (
    <Menu
      anchorEl={menu?.anchor}
      open={menu !== null}
      onClose={() => setMenu(null)}
    >
      {menu?.entry.deleted
        ? (
          <MenuItem
            onClick={() => {
              const entry = menu.entry;
              setMenu(null);
              attempt(() => change(entry, { type: "restore" }));
            }}
          >
            Restore
          </MenuItem>
        )
        : (
          <>
            <MenuItem
              onClick={() => {
                const entry = menu!.entry;
                flushSync(() => {
                  setMenu(null);
                  setNaming({ kind: "rename", entry });
                });
              }}
            >
              Rename…
            </MenuItem>
            <MenuItem
              onClick={() => {
                setMoving(menu!.entry);
                setMenu(null);
              }}
            >
              Move…
            </MenuItem>
            {menu?.entry.kind === "document" && (
              <MenuItem
                onClick={() => {
                  setDestination(menu.entry.id);
                  setMenu(null);
                }}
              >
                Copy to Session…
              </MenuItem>
            )}
            <MenuItem
              onClick={() => {
                setDeleting(menu!.entry);
                setMenu(null);
              }}
            >
              Move to Trash
            </MenuItem>
          </>
        )}
    </Menu>
  );
}

export function DraftWorkspaceOverlays({
  id,
  folder,
  tree,
  busy,
  menu,
  naming,
  moving,
  deleting,
  destination,
  beforeLeave,
  setMenu,
  setNaming,
  setMoving,
  setDeleting,
  setDestination,
  attempt,
  change,
  move,
  navigate,
}: {
  id: string | null;
  folder: string | null;
  tree: ReturnType<typeof draftFolderTree>;
  busy: boolean;
  menu: DraftEntryMenu | null;
  naming: DraftNamingDialog | null;
  moving: DraftMetadata | null;
  deleting: DraftMetadata | null;
  destination: string | null;
  beforeLeave: MutableRefObject<DraftFlush>;
  setMenu: (next: DraftEntryMenu | null) => void;
  setNaming: (next: DraftNamingDialog | null) => void;
  setMoving: (next: DraftMetadata | null) => void;
  setDeleting: (next: DraftMetadata | null) => void;
  setDestination: (next: string | null) => void;
  attempt: (action: () => Promise<void>) => void;
  change: (entry: DraftMetadata, op: DraftChange) => Promise<void>;
  move: (draftId: string, parent: string | null) => void | Promise<void>;
  navigate: (next: string | null) => Promise<void>;
}): React.JSX.Element {
  return (
    <>
      <DraftEntryContextMenu
        menu={menu}
        setMenu={setMenu}
        setNaming={setNaming}
        setMoving={setMoving}
        setDeleting={setDeleting}
        setDestination={setDestination}
        attempt={attempt}
        change={change}
      />
      {naming && (
        <FolderNameShell
          title={naming.kind === "folder" ? "New draft folder" : "Rename draft"}
          initial={naming.entry?.title ?? ""}
          confirmLabel={naming.kind === "folder" ? "Create" : "Rename"}
          onClose={() => setNaming(null)}
          onConfirm={(name) =>
            attempt(async () => {
              if (naming.entry) {
                await change(naming.entry, { type: "rename", title: name });
              } else await draftRepository().create(name, folder, "folder");
              setNaming(null);
            })}
        />
      )}
      {moving && (
        <FolderPickerShell
          rootLabel="Drafts · top level"
          title={`Move ${moving.title}`}
          value={tree}
          current={moving.parent_id}
          exclude={moving.kind === "folder" ? moving.id : null}
          onClose={() => setMoving(null)}
          onPick={(parent) => void move(moving.id, parent)}
        />
      )}
      {deleting && (
        <DraftTrashConfirmation
          busy={busy}
          title={deleting.title}
          onClose={() => setDeleting(null)}
          onConfirm={() =>
            attempt(async () => {
              const entry = deleting;
              await change(entry, { type: "trash" });
              setDeleting(null);
              if (id === entry.id) await navigate(null);
              recordUndo(`"${entry.title || "Draft"}" moved to Trash`, [
                { kind: "restore_draft", id: entry.id },
              ]);
            })}
        >
          {deleting.kind === "folder"
            ? "Move any contents out of this folder first."
            : "You can restore this draft from Trash."}
        </DraftTrashConfirmation>
      )}
      {destination && (
        <DraftDestinationPicker
          title="Add draft to Session"
          sourceId=""
          onClose={() => setDestination(null)}
          onPick={(session) =>
            attempt(async () => {
              if (destination === id) await beforeLeave.current();
              await copyDraftToSession(destination, session.id, session.title);
              setDestination(null);
            })}
        />
      )}
    </>
  );
}
