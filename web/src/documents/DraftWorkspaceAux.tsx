import { ChevronRight, ExpandMore } from "@mui/icons-material";
import {
  Box,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Typography,
} from "@mui/material";
import type React from "react";
import { useMemo, useState } from "react";
import { setActiveSessionId } from "../controlPlane";
import { useDesktopCommand } from "../desktop/commands/DesktopCommandProvider";
import { buildSessionTree, displayedSessionOrder } from "../sessionTree";
import { useWorkspaceDraftFolders, useWorkspaceDraftSessions } from "./useWorkspaceDraftStore";
import type { DraftFlush } from "./DraftEditor";
import { DRAFT_DRAG_TYPE } from "./model";
import { leaveDrafts } from "./navigation";
import { copyDraftToSession } from "./transfer";

export function DraftCommands(
  { create, close }: { create: () => void; close: () => void },
): null {
  useDesktopCommand(
    useMemo(
      () => ({
        id: "draft.new",
        title: "New draft document",
        group: "Drafts",
        run: create,
      }),
      [create],
    ),
  );
  useDesktopCommand(
    useMemo(
      () => ({
        id: "draft.sessions",
        title: "Open Sessions",
        group: "Drafts",
        run: close,
      }),
      [close],
    ),
  );
  return null;
}



export function SessionDropTargets(
  { beforeLeave, disabled, onError }: {
    beforeLeave: React.MutableRefObject<DraftFlush>;
    disabled: boolean;
    onError: (message: string) => void;
  },
): React.JSX.Element {
  const sessions = useWorkspaceDraftSessions();
  const folders = useWorkspaceDraftFolders();
  const [expanded, setExpanded] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const tree = useMemo(
    () => buildSessionTree(displayedSessionOrder(sessions), folders, new Set()),
    [sessions, folders],
  );
  return (
    <Box sx={{ maxHeight: "35%", overflowY: "auto", flexShrink: 0 }}>
      <ListItemButton
        onClick={() => setExpanded((value) => !value)}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes(DRAFT_DRAG_TYPE)) {
            event.preventDefault();
            setExpanded(true);
          }
        }}
      >
        <ListItemIcon>
          {expanded ? <ExpandMore /> : <ChevronRight />}
        </ListItemIcon>
        <ListItemText
          primary="Sessions"
          secondary="Drop a draft to copy · never sends"
        />
      </ListItemButton>
      {expanded && (
        <List dense sx={{ py: 0 }}>
          {tree.rows.map((row) =>
            row.kind === "session"
              ? (
                <ListItemButton
                  key={row.session.id}
                  disabled={disabled || pending}
                  onClick={() => {
                    void beforeLeave.current().then(() => {
                      setActiveSessionId(row.session.id);
                      leaveDrafts();
                    }).catch((error: Error) => onError(error.message));
                  }}
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes(DRAFT_DRAG_TYPE)) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "copy";
                      setDragged(row.session.id);
                    }
                  }}
                  onDragLeave={() => setDragged(null)}
                  onDrop={(event) => {
                    event.preventDefault();
                    const source = event.dataTransfer.getData(DRAFT_DRAG_TYPE);
                    setDragged(null);
                    if (!source || pending) return;
                    setPending(true);
                    void beforeLeave.current().then(() =>
                      copyDraftToSession(
                        source,
                        row.session.id,
                        row.session.title,
                      )
                    )
                      .catch((error: Error) => onError(error.message)).finally(
                        () => setPending(false),
                      );
                  }}
                  sx={{
                    pl: 2 + row.depth * 1.5,
                    bgcolor: dragged === row.session.id
                      ? "action.selected"
                      : undefined,
                  }}
                >
                  <ListItemText
                    primary={row.session.title || "Untitled Session"}
                    slotProps={{ primary: { noWrap: true } }}
                  />
                </ListItemButton>
              )
              : row.kind === "folder"
              ? (
                <Typography
                  key={row.folder.id}
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", pl: 2 + row.depth * 1.5 }}
                >
                  {row.folder.name}
                </Typography>
              )
              : null
          )}
          {sessions.length === 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
              Create a Session when you're ready to use a draft.
            </Typography>
          )}
        </List>
      )}
    </Box>
  );
}

