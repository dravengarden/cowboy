import { Box, Stack } from "@mui/material";
import { lazy, Suspense } from "react";
import { PushPinOutlined, SouthOutlined } from "@mui/icons-material";
import { Notice, StatusGlyph, ChromeAction, Text, uiSize, useUiTokens } from "../../ui";
import { StoreTranscript } from "../../app/AppWorkspacePrimitives";
import { DesktopProjectionToggle } from "../../explore/ProjectionToggle";
import { useDesktopAttention } from "../attention/attentionContext";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { DesktopApprovalDock } from "../DesktopApprovalDock";
import { DesktopReadOnlySystemSession } from "../DesktopShellResilienceHost";
import type { SessionMeta } from "../../protocol";
import type { PaneSlot, PaneSlotId, TilingState } from "../stage/tilingStore";
import { activePaneSurface } from "../stage/tilingStore";
import { useDesktopStage } from "./stageContext";
import { DesktopWorkTabStrip } from "./DesktopWorkTabStrip";
import { PaneHeaderChrome } from "./PaneHeaderChrome";
import { DesktopStageSplitter } from "./DesktopStageSplitter";
import { StageArtifactPane, StageDraftReader } from "./StageArtifactPane";
import { StageTaskPane } from "./StageTaskPane";
import { usePlanSurface, useStageTranscriptController } from "./useStageSurfaces";

const DesktopReviewView = lazy(async () => {
  const module = await import("../review/DesktopReviewView");
  return { default: module.DesktopReviewView };
});

function SessionTile({ session, paneId }: { session: SessionMeta; paneId: PaneSlotId }) {
  const stage = useDesktopStage();
  const reader = useStageTranscriptController(session.id, paneId);
  const focused = paneId === stage.state.focusedPaneId;
  return (
    <>
      {session.system && <DesktopReadOnlySystemSession />}
      <Stack
        direction="row"
        alignItems="center"
        gap={uiSize(5)}
        sx={{
          px: uiSize(6),
          py: uiSize(3),
          borderBottom: 1,
          borderColor: "divider",
          minWidth: 0,
          flexShrink: 0,
          overflowX: "auto",
        }}
      >
        <DesktopProjectionToggle
          projection={reader.projection}
          onChange={reader.setProjection}
          shortcutActive={focused}
        />
        <Text role="caption" tone="muted" sx={{ whiteSpace: "nowrap" }}>
          {reader.following ? "Following" : "Held"}
        </Text>
        <Box sx={{ flex: 1 }} />
        <Box data-cockpit-follow={paneId}>
          <ChromeAction
            icon={reader.following ? <PushPinOutlined /> : <SouthOutlined />}
            label={reader.following ? "Stay here" : "Latest"}
            shortcut="F"
            inScope={focused}
            onClick={reader.toggleFollow}
          />
        </Box>
      </Stack>
      <Box
        data-desktop-region="conversation.transcript"
        data-desktop-navigation="scroll"
        data-desktop-focus-default
        tabIndex={-1}
        sx={{
          display: "flex",
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <StoreTranscript
          desktopNavigation
          sessionId={session.id}
          status={session.status}
          provider={session.provider}
          cwd={session.cwd}
          topInset="0px"
          bottomInset="0px"
        />
      </Box>
      <DesktopApprovalDock sessionId={session.id} paneId={paneId} />
    </>
  );
}

function PlanTile({ sessionId }: { sessionId: string }) {
  const plan = usePlanSurface(sessionId);
  return (
    <Box
      data-desktop-region="cockpit.plan"
      data-desktop-focus-default
      data-cockpit-reader-scroll
      tabIndex={-1}
      sx={{ flex: 1, overflow: "auto", p: uiSize(12) }}
    >
      <Text role="section">Plan</Text>
      {!plan ? (
        <Text as="p" tone="muted">
          The agent has not published a plan.
        </Text>
      ) : (
        plan.entries.map((entry, i) => (
          <Stack
            key={`${i}:${entry.content}`}
            direction="row"
            alignItems="flex-start"
            gap={uiSize(7)}
            sx={{ py: uiSize(6) }}
          >
            <StatusGlyph
              status={
                entry.status === "completed"
                  ? "done"
                  : entry.status === "in_progress"
                    ? "running"
                    : "waiting"
              }
              label={entry.status ?? "Pending"}
            />
            <Text>{entry.content}</Text>
          </Stack>
        ))
      )}
    </Box>
  );
}

function TileContent({ pane }: { pane: PaneSlot }) {
  const stage = useDesktopStage();
  const surface = activePaneSurface(pane);
  const session = surface?.sessionId ? stage.sessions.get(surface.sessionId) : undefined;
  if (!surface)
    return (
      <Stack
        data-desktop-region="cockpit.empty-pane"
        data-desktop-focus-default
        tabIndex={-1}
        alignItems="center"
        justifyContent="center"
        gap={uiSize(8)}
        sx={{ flex: 1, minHeight: 0 }}
      >
        <Text tone="muted">Choose a session, agent or document.</Text>
        <ChromeAction
          icon={<Box component="span">+</Box>}
          shortcut="␣WN"
          label="New work tab"
          onClick={() => stage.setNewTabPane(pane.id)}
        />
      </Stack>
    );
  if (surface.kind === "draft") return <StageDraftReader id={surface.itemId} />;
  if (!session) return <Notice tone="warning">This session is no longer available.</Notice>;
  switch (surface.kind) {
    case "session":
      return <SessionTile session={session} paneId={pane.id} />;
    case "review":
      // The current Review controller still binds to the top-level worktree.
      // Never render that ambient reader under another session's tab.
      return session.id === stage.root?.id ? (
        <Suspense fallback={null}>
          <DesktopReviewView active />
        </Suspense>
      ) : (
        <Notice tone="neutral">Open this session as a top-level tab for Code Review.</Notice>
      );
    case "plan":
      return <PlanTile sessionId={session.id} />;
    case "artifact":
    case "doc":
      return (
        <StageArtifactPane
          sessionId={session.id}
          root={surface.itemId === "workspace" ? "" : surface.itemId}
        />
      );
    case "tasks":
    case "call":
      return <StageTaskPane parent={session.id} taskKey={surface.itemId} paneId={pane.id} />;
    default:
      return <Notice tone="neutral">This surface is not available in this session.</Notice>;
  }
}

export function gridGeometry(
  state: Pick<TilingState, "preset" | "columnRatio" | "rowRatio" | "zoomedPaneId">,
) {
  const columns = state.zoomedPaneId === null && ["1x2", "1+2", "2x2"].includes(state.preset);
  const rows = state.zoomedPaneId === null && ["2x1", "1+2", "2x2"].includes(state.preset);
  const tracks = (ratio: number) => `minmax(0, ${ratio}fr) 1px minmax(0, ${1 - ratio}fr)`;
  const areaFor = (pane: PaneSlotId): { gridColumn: string; gridRow: string } => {
    if (state.zoomedPaneId !== null || state.preset === "1")
      return { gridColumn: "1", gridRow: "1" };
    if (state.preset === "1x2") return { gridColumn: pane === 1 ? "1" : "3", gridRow: "1" };
    if (state.preset === "2x1") return { gridColumn: "1", gridRow: pane === 1 ? "1" : "3" };
    if (state.preset === "1+2")
      return {
        gridColumn: pane === 1 ? "1" : "3",
        gridRow: pane === 1 ? "1 / -1" : pane === 2 ? "1" : "3",
      };
    return { gridColumn: pane === 1 || pane === 3 ? "1" : "3", gridRow: pane <= 2 ? "1" : "3" };
  };
  return {
    columns,
    rows,
    areaFor,
    gridTemplateColumns: columns ? tracks(state.columnRatio) : "minmax(0, 1fr)",
    gridTemplateRows: rows ? tracks(state.rowRatio) : "minmax(0, 1fr)",
    rowSplitterColumn: state.preset === "1+2" ? "3" : "1 / -1",
  };
}

export function DesktopTilingWorkStage() {
  const stage = useDesktopStage();
  const attention = useDesktopAttention();
  const workspace = useDesktopWorkspace();
  const activate = (id: PaneSlotId) => {
    if (id !== stage.tiling.get().focusedPaneId) attention?.cancelAutoReturn();
    stage.focusPane(id);
  };
  const tokens = useUiTokens();
  const grid = gridGeometry(stage.state);
  return (
    <Box
      data-cockpit-grid
      data-cockpit-layout={stage.state.preset}
      data-cockpit-zoom={stage.state.zoomedPaneId ?? undefined}
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "grid",
        gridTemplateColumns: grid.gridTemplateColumns,
        gridTemplateRows: grid.gridTemplateRows,
        bgcolor: tokens.surface.canvas,
      }}
    >
      {stage.visiblePanes.map((pane) => (
        <Box
          component="section"
          key={pane.id}
          aria-label={`Work pane ${pane.id}`}
          data-desktop-pane="conversation"
          data-desktop-stage-pane={pane.id}
          data-cockpit-focused={
            stage.state.focusedPaneId === pane.id && workspace.focusedPane === "conversation"
              ? "true"
              : undefined
          }
          tabIndex={-1}
          // A pane is selected before an action or text-field click; just
          // focusing a pane is observation, not a worker-open operation.
          onPointerDownCapture={() => activate(pane.id)}
          onFocusCapture={() => activate(pane.id)}
          sx={{
            ...grid.areaFor(pane.id),
            position: "relative",
            display: "flex",
            flexDirection: "column",
            minWidth: 0,
            minHeight: 0,
            overflow: "hidden",
            containerType: "inline-size",
            outline: "none",
          }}
        >
          <PaneHeaderChrome pane={pane} />
          {!stage.root?.system && <DesktopWorkTabStrip pane={pane} />}
          <TileContent key={JSON.stringify(activePaneSurface(pane))} pane={pane} />
        </Box>
      ))}
      {grid.columns && (
        <DesktopStageSplitter id="columns" sx={{ gridColumn: "2", gridRow: "1 / -1" }} />
      )}
      {grid.rows && (
        <DesktopStageSplitter id="rows" sx={{ gridColumn: grid.rowSplitterColumn, gridRow: "2" }} />
      )}
    </Box>
  );
}
