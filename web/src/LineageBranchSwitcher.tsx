import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { GitForkIcon } from "./GitForkIcon";
import CloseRounded from "@mui/icons-material/CloseRounded";
import { useCallback, useEffect, useMemo, useState } from "react";
import { releaseMobileComposerFocus } from "./composer/mobileComposerFocus";
import { desktopDialogSlotProps, InstantModalTransition, isImeBlockedEscape } from "./desktop/DesktopModal";
import { desktopSessionActionSx } from "./desktop/DesktopEmbeddedControl";
import { desktopEmbeddedControlIconSx } from "./desktop/DesktopEmbeddedIcon";
import { LeaderKeycap } from "./desktop/commands/DesktopKeycap";
import { useDesktopCommand } from "./desktop/commands/DesktopCommandProvider";
import { DESKTOP_WORKSPACE_KEYS, desktopLeaderSequence } from "./desktop/commands/workspaceShortcuts";
import { Kbd } from "./Kbd";
import { requestPickSession } from "./sessionPickRequest";
import { requestNewFrom } from "./sessionSettingsOpen";
import { SessionHistoryPeek } from "./SessionHistoryPeek";
import { Sheet } from "./Sheet";
import { useStoreSelector } from "./store";
import type { LineageHop } from "./ancestorHistory";
import { useSessionLineage } from "./useSessionLineage";

import {
  BranchListBody,
  buildEntries,
  hopToLink,
  isHopPeekable,
  type SwitcherEntry,
} from "./lineage/LineageTreeViews";
export {
  BranchListBody,
  BranchRow,
  EntryBadge,
  LineageNodeRail,
  type SwitcherEntry,
} from "./lineage/LineageTreeViews";

export function useBranchRelationCount(sessionId: string): number {
  return useStoreSelector((state) => {
    const self = state.sessions.find((entry) => entry.id === sessionId);
    if (!self || self.system) return 0;
    let count = self.forked_from || self.continued_from ? 1 : 0;
    for (const entry of state.sessions) {
      if (entry.forked_from === sessionId || entry.continued_from === sessionId) count += 1;
    }
    return count;
  });
}

function useBranchModalKeys({
  active,
  entries,
  activeIndex,
  setActiveIndex,
  onOpen,
  onPeek,
  onNewFork,
}: {
  active: boolean;
  entries: readonly SwitcherEntry[];
  activeIndex: number;
  setActiveIndex: React.Dispatch<React.SetStateAction<number>>;
  onOpen: (entry: SwitcherEntry) => void;
  onPeek: (hop: LineageHop) => void;
  onNewFork: () => void;
}): void {
  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((i) => Math.min(entries.length - 1, i + 1));
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (event.key === "Enter") {
        const chosen = entries[activeIndex];
        if (chosen) { event.preventDefault(); onOpen(chosen); }
      } else if (event.key === "p") {
        const chosen = entries[activeIndex];
        if (isHopPeekable(chosen?.hop)) { event.preventDefault(); onPeek(chosen.hop); }
      } else if (event.key === "f") {
        event.preventDefault();
        onNewFork();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, activeIndex, entries, onNewFork, onOpen, onPeek, setActiveIndex]);
}



export function MobileBranchListSection({
  sessionId,
  open,
  onClose,
  onSwitchSession,
}: {
  sessionId: string;
  open: boolean;
  onClose: () => void;
  onSwitchSession?: ((id: string) => void) | undefined;
}): React.JSX.Element {
  const session = useStoreSelector((state) => state.sessions.find((entry) => entry.id === sessionId));
  const sessions = useStoreSelector((state) => state.sessions);
  const { lineage, loadingLineage } = useSessionLineage(sessionId, open);
  const [activeIndex, setActiveIndex] = useState(0);
  const [peekHop, setPeekHop] = useState<LineageHop | null>(null);
  const entries = useMemo(
    () => buildEntries(sessionId, session?.title ?? sessionId, session?.provider ?? "", lineage?.hops ?? [], lineage?.branches ?? []),
    [lineage, session?.provider, session?.title, sessionId],
  );
  const openEntry = useCallback((entry: SwitcherEntry): void => {
    if (entry.section === "current") { onClose(); return; }
    if (entry.openable) {
      if (onSwitchSession) {
        onSwitchSession(entry.sessionId);
      } else {
        onClose();
        requestPickSession(entry.sessionId, sessions.find((s) => s.id === entry.sessionId));
      }
      return;
    }
    if (isHopPeekable(entry.hop)) setPeekHop(entry.hop);
  }, [onClose, onSwitchSession, sessions]);
  const handleNewFork = useCallback((): void => {
    onClose();
    requestNewFrom(sessionId);
  }, [onClose, sessionId]);
  return (
    <>
      <BranchListBody
        sessionId={sessionId}
        desktop={false}
        entries={entries}
        loading={loadingLineage}
        activeIndex={activeIndex}
        onSelectIndex={setActiveIndex}
        onOpen={openEntry}
        onPeek={setPeekHop}
        onNewFork={handleNewFork}
      />
      {peekHop && (
        <SessionHistoryPeek
          open
          onClose={(): void => setPeekHop(null)}
          link={hopToLink(peekHop)}
          session={sessions.find((s) => s.id === peekHop.session_id)}
          lineage={{ childSessionId: sessionId, hopId: peekHop.session_id, edgeVersion: peekHop.edge_version, beforeSeq: peekHop.before_seq }}
        />
      )}
    </>
  );
}

export function BranchSwitcherModal({
  sessionId,
  open,
  desktop,
  onClose,
}: {
  sessionId: string;
  open: boolean;
  desktop: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const session = useStoreSelector((state) => state.sessions.find((entry) => entry.id === sessionId));
  const sessions = useStoreSelector((state) => state.sessions);
  const { lineage, loadingLineage } = useSessionLineage(sessionId, open);
  const [activeIndex, setActiveIndex] = useState(0);
  const [peekHop, setPeekHop] = useState<LineageHop | null>(null);

  const entries = useMemo(
    () =>
      buildEntries(
        sessionId,
        session?.title ?? sessionId,
        session?.provider ?? "",
        lineage?.hops ?? [],
        lineage?.branches ?? [],
      ),
    [lineage, session?.provider, session?.title, sessionId],
  );

  useEffect(() => {
    if (!open) return;
    const cur = entries.findIndex((entry) => entry.section === "current");
    setActiveIndex(cur >= 0 ? cur : 0);
  }, [entries.length, open]);

  const openEntry = useCallback(
    (entry: SwitcherEntry): void => {
      if (entry.section === "current") { onClose(); return; }
      if (entry.openable) {
        onClose();
        requestPickSession(entry.sessionId, sessions.find((s) => s.id === entry.sessionId));
        return;
      }
      if (isHopPeekable(entry.hop)) setPeekHop(entry.hop);
    },
    [onClose, sessions],
  );

  const handleNewFork = useCallback((): void => {
    onClose();
    requestNewFrom(sessionId);
  }, [onClose, sessionId]);

  useBranchModalKeys({
    active: open && desktop && peekHop === null,
    entries,
    activeIndex,
    setActiveIndex,
    onOpen: openEntry,
    onPeek: setPeekHop,
    onNewFork: handleNewFork,
  });

  const body = (
    <BranchListBody
      sessionId={sessionId}
      desktop={desktop}
      entries={entries}
      loading={loadingLineage}
      activeIndex={activeIndex}
      onSelectIndex={setActiveIndex}
      onOpen={openEntry}
      onPeek={setPeekHop}
      onNewFork={handleNewFork}
    />
  );

  return (
    <>
      {desktop ? (
        <Dialog
          open={open}
          onClose={(e, r): void => {
            if (!isImeBlockedEscape(e, r)) onClose();
          }}
          maxWidth="xs"
          fullWidth
          disableScrollLock
          slots={{ transition: InstantModalTransition }}
          slotProps={desktopDialogSlotProps({ onClose })}
        >
          <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", py: 1.5 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <GitForkIcon fontSize="small" color="primary" />
              <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                Branches & lineage
              </Typography>
            </Stack>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Kbd keys="j/k" />
              <Kbd keys="Enter" />
              <IconButton size="small" aria-label="Close" onClick={onClose}>
                <CloseRounded fontSize="small" />
              </IconButton>
            </Stack>
          </DialogTitle>
          <DialogContent sx={{ pt: 0.5, pb: 2 }}>{body}</DialogContent>
        </Dialog>
      ) : (
        <Sheet open={open} onClose={onClose} title="Branches & lineage" forceSheet mobileDismiss="footer" portal>
          <Box sx={{ pt: 0.5, pb: 0.5 }}>{body}</Box>
        </Sheet>
      )}
      {peekHop && (
        <SessionHistoryPeek
          open
          onClose={(): void => setPeekHop(null)}
          link={hopToLink(peekHop)}
          session={sessions.find((s) => s.id === peekHop.session_id)}
          lineage={{ childSessionId: sessionId, hopId: peekHop.session_id, edgeVersion: peekHop.edge_version, beforeSeq: peekHop.before_seq }}
        />
      )}
    </>
  );
}

/** Desktop top-bar branch trigger + `␣SB` command palette registration.
 *  Hidden on ordinary unbranched sessions so the toolbar stays uncluttered. */
export function DesktopBranchSwitcherTrigger({
  sessionId,
}: {
  sessionId: string;
}): React.JSX.Element | null {
  const relationCount = useBranchRelationCount(sessionId);
  const [open, setOpen] = useState(false);

  useDesktopCommand(
    useMemo(
      () => ({
        id: "session.branches",
        title: "Switch Branch or Lineage",
        description: "Jump between ancestor conversations and sibling forks",
        group: "Session",
        sequence: desktopLeaderSequence(DESKTOP_WORKSPACE_KEYS.sessionsBranches),
        surface: "session" as const,
        when: () => Boolean(sessionId),
        run: () => setOpen(true),
      }),
      [sessionId],
    ),
  );

  if (relationCount === 0) {
    return (
      <BranchSwitcherModal
        sessionId={sessionId}
        open={open}
        desktop
        onClose={(): void => setOpen(false)}
      />
    );
  }

  return (
    <>
      <Tooltip title="Switch branch or inspect conversation lineage (␣SB)">
        <span>
          <Button
            data-desktop-item="topbar-branches"
            data-desktop-topbar-action="branches"
            data-desktop-branch-switcher
            size="small"
            color="inherit"
            variant="outlined"
            startIcon={<GitForkIcon sx={{ ...desktopEmbeddedControlIconSx(), color: "primary.main" }} />}
            onClick={(): void => setOpen(true)}
            sx={desktopSessionActionSx({ open, minWidth: 96 })}
          >
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Typography component="span" variant="caption" sx={{ fontWeight: 600, lineHeight: 1 }}>
                Branches
              </Typography>
              <LeaderKeycap leaderKey={DESKTOP_WORKSPACE_KEYS.sessionsBranches} />
            </Stack>
          </Button>
        </span>
      </Tooltip>
      <BranchSwitcherModal
        sessionId={sessionId}
        open={open}
        desktop
        onClose={(): void => setOpen(false)}
      />
    </>
  );
}

/** Mobile bottom-workbench branch trigger (docs/ux-principles.md: operate
 *  below, >= 44px touch target). Opens a portaled bottom Sheet with footer
 *  dismiss while preserving draft/scroll. */
export function MobileBranchSwitcherButton({
  sessionId,
}: {
  sessionId: string;
}): React.JSX.Element | null {
  const relationCount = useBranchRelationCount(sessionId);
  const [open, setOpen] = useState(false);
  if (relationCount === 0) return null;
  return (
    <>
      <Tooltip title="Branches & lineage">
        <IconButton
          aria-label="branches and lineage"
          data-mobile-branch-switcher
          onPointerDown={(event): void => {
            if (event.pointerType === "touch") releaseMobileComposerFocus();
          }}
          onClick={(event): void => {
            releaseMobileComposerFocus();
            setOpen(true);
            event.currentTarget.blur();
          }}
          sx={{ flexShrink: 0, minWidth: 44, minHeight: 44, color: "primary.main" }}
        >
          <GitForkIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <BranchSwitcherModal
        sessionId={sessionId}
        open={open}
        desktop={false}
        onClose={(): void => setOpen(false)}
      />
    </>
  );
}
