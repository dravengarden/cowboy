import { Button, Stack } from "@mui/material";
import { ConfirmSheet } from "../Sheet";
import { FolderPickerShell, InAppRoot } from "../SessionFolderUi";
import { useSidebarPinnedDocActions } from "./sidebarActions";

export function SidebarPinnedDocActions({ onPick }: { onPick: (id: string) => void }) {
  const actions = useSidebarPinnedDocActions(onPick);
  const { doc, moving, close, busy } = actions;
  if (!doc) return null;
  if (moving)
    return (
      <FolderPickerShell
        title={`Move "${doc.title}" to`}
        rootLabel="Top level"
        value={actions.folders}
        current={doc.sidebar_folder_id || null}
        onClose={close}
        onPick={(folder) =>
          actions.mutate({ promoted_to_sidebar: true, sidebar_folder_id: folder ?? "" })
        }
      />
    );
  return (
    <InAppRoot>
      <ConfirmSheet
        open
        title={doc.title}
        onClose={close}
        actions={<Button onClick={close}>Close</Button>}
      >
        <Stack alignItems="stretch" gap={1}>
          <Button onClick={actions.open}>Open review</Button>
          <Button disabled={busy} onClick={() => actions.setMoving(true)}>
            Move to folder…
          </Button>
          <Button color="error" disabled={busy} onClick={() => actions.mutate({ trashed: true })}>
            Move to Trash
          </Button>
        </Stack>
      </ConfirmSheet>
    </InAppRoot>
  );
}
