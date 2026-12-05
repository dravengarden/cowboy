import React, { useRef, useState } from "react";
import { Box, ButtonBase, Menu, MenuItem } from "@mui/material";
import {
  CloseOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  KeyboardArrowDownOutlined,
  OpenInNewOutlined,
  SwapHorizOutlined,
} from "@mui/icons-material";
import type { ConversationEmptyKind } from "@cowboy/web/components";
import {
  Action,
  Decision,
  Notice,
  PaneHeader,
  PaneSplitter,
  Stack,
  StatusBadge,
  SurfaceHost,
  TabStrip,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  type DocAnnotation,
  type TabStripItem,
} from "@cowboy/web/ui";
import {
  isWritableSurface,
  type DesktopSurfaceId,
  type PromptTarget,
  type WorkStageLayout,
} from "./cockpitFixtures";
import { DesktopSurfaceContent } from "./DesktopSurfaceContent";
import type { InspectorPayload } from "./DesktopToolInspectorModal";
import { DND_T2_TAB } from "./DesktopWorkspaceSidebar";
import type { TranscriptProviderId } from "./transcriptRichFixtures";
import type { CockpitTranscriptCase } from "../../runtime/cockpitWireFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { projectApprovals } from "./desktopCockpitData";

export interface WorkPaneSlot {
  readonly id: "pane-1" | "pane-2" | "pane-3" | "pane-4";
  readonly slotNumber: 1 | 2 | 3 | 4;
  readonly surface: DesktopSurfaceId;
}

export function visiblePaneCountForLayout(layout: WorkStageLayout): 1 | 2 | 3 | 4 {
  if (layout === "1") return 1;
  if (layout === "1x2" || layout === "2x1") return 2;
  if (layout === "1+2") return 3;
  return 4;
}

export interface DesktopTilingWorkStageProps {
  layout: WorkStageLayout;
  panes: readonly WorkPaneSlot[];
  focusedPaneId: string;
  zoomedSlotId: WorkPaneSlot["id"] | null;
  colRatio: number;
  rowRatio: number;
  activeSplitter: string | null;
  onDeltaColRatio: (deltaRatio: number) => void;
  onDeltaRowRatio: (deltaRatio: number) => void;
  onResetColRatio: () => void;
  onResetRowRatio: () => void;
  promptTarget: PromptTarget;
  promptPinned: boolean;
  detachedIds: readonly PromptTarget[];
  t2Items: readonly TabStripItem[];
  transcriptCase: CockpitTranscriptCase;
  providerId: TranscriptProviderId;
  emptyKind: ConversationEmptyKind;
  annotations: readonly DocAnnotation[];
  sentLog: readonly { target: PromptTarget; text: string }[];
  runningByTarget?: Readonly<Record<PromptTarget, boolean>> | undefined;
  browserCaptured: boolean;
  zenMode: boolean;
  showApproval: boolean;
  approvalSeq: number;
  toast: string | null;
  undoHandler: (() => void) | null;
  onFocusPane: (paneId: WorkPaneSlot["id"]) => void;
  onSelectPaneSurface: (paneId: WorkPaneSlot["id"], surface: DesktopSurfaceId) => void;
  onCloseTab: (id: string) => void;
  onAddSurface: () => void;
  onToggleZoomPane: (paneId: WorkPaneSlot["id"]) => void;
  onClosePane: (paneId: WorkPaneSlot["id"]) => void;
  onSwapWithMaster: (paneId: WorkPaneSlot["id"]) => void;
  onDropTabOnPane: (paneId: WorkPaneSlot["id"], tabId: DesktopSurfaceId, edge: "center" | "right" | "bottom") => void;
  onDetachSession: (id: PromptTarget) => void;
  onAddAnnotation: (ann: DocAnnotation) => void;
  onResolveAnnotation: (id: string) => void;
  onRemoveAnnotation: (id: string) => void;
  onToggleCapture: () => void;
  onToggleZen: () => void;
  onInspect?: ((payload: InspectorPayload) => void) | undefined;
  onOpenReplyDoc: () => void;
  onOpenRunConfig: () => void;
  onStageCitation: (c: string) => void;
  onDismissApproval: (optionId: "allow_once" | "reject_once") => void;
  onDismissToast: () => void;
  onNotify: (msg: string) => void;
}

/**
 * Native Tiling Work Stage (`1` / `1×2` / `2×1` / `1+2` / `2×2`):
 * - Retires the narrow bolted-on Split drawer; every pane `[1]..[4]` is an equal
 *   first-class `SurfaceHost` with slot badge, `FocusFrame`, `← TARGET` indicator,
 *   per-pane surface switching, `Detach` for Attached Forks/Workers, and `␣WZ` Zoom.
 */
export function DesktopTilingWorkStage({
  layout,
  panes,
  focusedPaneId,
  zoomedSlotId,
  colRatio,
  rowRatio,
  activeSplitter,
  onDeltaColRatio,
  onDeltaRowRatio,
  onResetColRatio,
  onResetRowRatio,
  promptTarget,
  promptPinned,
  detachedIds,
  t2Items,
  transcriptCase,
  providerId,
  emptyKind,
  annotations,
  sentLog,
  runningByTarget,
  browserCaptured,
  zenMode,
  showApproval,
  approvalSeq,
  toast,
  undoHandler,
  onFocusPane,
  onSelectPaneSurface,
  onCloseTab,
  onAddSurface,
  onToggleZoomPane,
  onClosePane,
  onSwapWithMaster,
  onDropTabOnPane,
  onDetachSession,
  onAddAnnotation,
  onResolveAnnotation,
  onRemoveAnnotation,
  onToggleCapture,
  onToggleZen,
  onInspect,
  onOpenReplyDoc,
  onOpenRunConfig,
  onStageCitation,
  onDismissApproval,
  onDismissToast,
  onNotify,
}: DesktopTilingWorkStageProps): React.JSX.Element {
  const tokens = useUiTokens();
  const { metas, snapshot, rootId } = useDesktopCockpitData();
  const approval = projectApprovals(snapshot, rootId)[0];
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [dropState, setDropState] = useState<{ paneId: string; edge: "center" | "right" | "bottom" } | null>(null);
  const [surfaceMenu, setSurfaceMenu] = useState<{ paneId: WorkPaneSlot["id"]; anchor: HTMLElement } | null>(null);

  const activeCount = visiblePaneCountForLayout(layout);
  const visiblePanes = zoomedSlotId
    ? panes.filter((p) => p.id === zoomedSlotId)
    : panes.slice(0, activeCount);
  const isMultiPane = visiblePanes.length > 1;
  const colPct = Math.round(colRatio * 100);
  const rowPct = Math.round(rowRatio * 100);

  const handleColDeltaPx = (deltaPx: number) => {
    const w = stageRef.current?.clientWidth ?? 800;
    onDeltaColRatio(deltaPx / Math.max(240, w));
  };

  const handleRowDeltaPx = (deltaPx: number) => {
    const h = stageRef.current?.clientHeight ?? 600;
    onDeltaRowRatio(deltaPx / Math.max(240, h));
  };

  const renderPane = (pane: WorkPaneSlot | undefined, idx: number, flexWeight: number): React.JSX.Element | null => {
    if (!pane) return null;
    const isFocused = focusedPaneId === pane.id;
    const isPromptTarget = pane.surface === promptTarget;
    const writableMeta = isWritableSurface(pane.surface) ? metas[pane.surface] : null;
    const canDetach =
      writableMeta &&
      writableMeta.relation !== "root" &&
      !detachedIds.includes(writableMeta.id);
    const currentTabMeta = t2Items.find((t) => t.id === pane.surface);
    const paneDrop = dropState?.paneId === pane.id ? dropState.edge : null;

    return (
      <Box
        key={pane.id}
        data-ui-work-pane={pane.id}
        data-ui-pane-slot={String(pane.slotNumber)}
        data-ui-pane-surface={pane.surface}
        data-ui-pane-target={isPromptTarget ? "true" : undefined}
        sx={{
          flex: `${String(flexWeight)} 1 0px`,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          // Target accent hairline at top edge of the pane receiving Prompt output
          boxShadow: isPromptTarget && isMultiPane
            ? `inset 0 2px 0 ${tokens.accent.main}`
            : "none",
        }}
      >
            <SurfaceHost
              instanceId={pane.id}
              focused={isFocused}
              onActivate={() => onFocusPane(pane.id)}
              header={
                <PaneHeader
                  focused={isFocused}
                  title={
                    isMultiPane ? (
                      <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0, flex: 1, overflow: "hidden" }}>
                        {/* Slot Number Badge (g1..g4) */}
                        <Box
                          component="span"
                          data-ui-slot-badge={String(pane.slotNumber)}
                          sx={{
                            height: "18px",
                            minWidth: "18px",
                            px: "4px",
                            borderRadius: `${String(UI_RADIUS.tail)}px`,
                            bgcolor: isPromptTarget ? tokens.accent.main : tokens.surface.elevated,
                            color: isPromptTarget ? tokens.accent.contrastText : tokens.text.secondary,
                            border: `1px solid ${isPromptTarget ? tokens.accent.main : tokens.border.subtle}`,
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontFamily: UI_FONT_FAMILY.mono,
                            fontSize: "0.62rem",
                            fontWeight: 740,
                            flexShrink: 0,
                          }}
                        >
                          {String(pane.slotNumber)}
                        </Box>

                        {/* Compact Switchable Surface Picker Button (draggable for Track 4 / Detach) */}
                        <ButtonBase
                          draggable
                          data-ui-pane-surface-btn={pane.id}
                          onDragStart={(e) => {
                            e.dataTransfer.setData(DND_T2_TAB, pane.surface);
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onFocusPane(pane.id);
                            setSurfaceMenu({ paneId: pane.id, anchor: e.currentTarget });
                          }}
                          sx={{
                            height: "24px",
                            px: "6px",
                            gap: "5px",
                            borderRadius: `${String(UI_RADIUS.inset)}px`,
                            color: tokens.text.primary,
                            fontSize: "0.75rem",
                            fontWeight: 640,
                            minWidth: 0,
                            maxWidth: "100%",
                            overflow: "hidden",
                            "&:hover": { bgcolor: tokens.surface.hover },
                          }}
                        >
                          {currentTabMeta?.icon ? (
                            <Box component="span" sx={{ display: "inline-flex", color: tokens.accent.main, flexShrink: 0 }}>
                              {currentTabMeta.icon}
                            </Box>
                          ) : null}
                          <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {currentTabMeta?.label ?? pane.surface}
                          </Box>
                          <KeyboardArrowDownOutlined sx={{ fontSize: "0.88rem", color: tokens.text.muted, flexShrink: 0 }} />
                        </ButtonBase>

                        {writableMeta && writableMeta.relation !== "root" ? (
                          <StatusBadge
                            label={detachedIds.includes(writableMeta.id) ? "Standalone" : writableMeta.relationTag}
                            tone={detachedIds.includes(writableMeta.id) ? "success" : writableMeta.tone}
                            size="xs"
                          />
                        ) : null}

                        {isPromptTarget ? (
                          <StatusBadge
                            label={promptPinned ? "← TARGET · PIN" : "← TARGET"}
                            tone="accent"
                            size="xs"
                          />
                        ) : null}
                      </Stack>
                    ) : (
                      <TabStrip
                        level="t2"
                        items={t2Items}
                        activeId={pane.surface}
                        onSelect={(id) => onSelectPaneSurface(pane.id, id as DesktopSurfaceId)}
                        onTabDragStart={(id, e) => {
                          e.dataTransfer.setData(DND_T2_TAB, id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onClose={onCloseTab}
                        onAdd={onAddSurface}
                      />
                    )
                  }
                  actions={
                    <Stack direction="row" gap="xxs" align="center" sx={{ flexShrink: 0 }}>
                      {canDetach ? (
                        <ButtonBase
                          data-ui-detach-btn={writableMeta.id}
                          aria-label={`Detach ${writableMeta.shortLabel} to standalone Session`}
                          title="Detach from current Session into top-level Workspace Session (or drag tab to Sidebar)"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDetachSession(writableMeta.id);
                          }}
                          sx={{
                            height: "22px",
                            px: "6px",
                            gap: "3px",
                            borderRadius: `${String(UI_RADIUS.inset)}px`,
                            border: `1px solid ${tokens.border.subtle}`,
                            bgcolor: tokens.surface.panel,
                            color: tokens.text.secondary,
                            fontSize: "0.66rem",
                            fontWeight: 600,
                            "&:hover": { borderColor: tokens.accent.softBorder, color: tokens.accent.main },
                          }}
                        >
                          <OpenInNewOutlined sx={{ fontSize: "0.78rem" }} />
                          <span>Detach</span>
                        </ButtonBase>
                      ) : null}
                      {isMultiPane && idx > 0 ? (
                        <ButtonBase
                          aria-label={`Swap Pane ${String(pane.slotNumber)} with Pane 1 (␣WM)`}
                          title="Swap with Pane 1 (␣WM)"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSwapWithMaster(pane.id);
                          }}
                          sx={{
                            width: "22px",
                            height: "22px",
                            borderRadius: `${String(UI_RADIUS.inset)}px`,
                            color: tokens.text.muted,
                            "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                          }}
                        >
                          <SwapHorizOutlined sx={{ fontSize: "0.86rem" }} />
                        </ButtonBase>
                      ) : null}
                      <Action
                        variant="ghost"
                        shortcut={!isMultiPane || zoomedSlotId ? "␣WZ" : undefined}
                        icon={zoomedSlotId === pane.id ? <FullscreenExitOutlined sx={{ fontSize: "0.86rem" }} /> : <FullscreenOutlined sx={{ fontSize: "0.86rem" }} />}
                        iconOnly={isMultiPane && !zoomedSlotId}
                        ariaLabel={zoomedSlotId === pane.id ? "Unzoom pane (␣WZ)" : "Zoom pane (␣WZ)"}
                        onClick={() => onToggleZoomPane(pane.id)}
                      >
                        {zoomedSlotId === pane.id ? "Unzoom" : "Zoom"}
                      </Action>
                      {isMultiPane ? (
                        <ButtonBase
                          data-ui-close-pane={pane.id}
                          aria-label={`Close Pane ${String(pane.slotNumber)} (␣WX — keeps session running)`}
                          title="Close tile (␣WX · keeps session alive)"
                          onClick={(e) => {
                            e.stopPropagation();
                            onClosePane(pane.id);
                          }}
                          sx={{
                            width: "22px",
                            height: "22px",
                            borderRadius: `${String(UI_RADIUS.inset)}px`,
                            color: tokens.text.muted,
                            "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
                          }}
                        >
                          <CloseOutlined sx={{ fontSize: "0.84rem" }} />
                        </ButtonBase>
                      ) : null}
                    </Stack>
                  }
                />
              }
            >
              <Box
                data-ui-work-stage-drop={pane.id}
                onDragOver={(e) => {
                  if (!Array.from(e.dataTransfer.types).includes(DND_T2_TAB)) return;
                  e.preventDefault();
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
                  const ry = (e.clientY - rect.top) / Math.max(1, rect.height);
                  const edge: "center" | "right" | "bottom" =
                    !isMultiPane && rx > 0.65
                      ? "right"
                      : !isMultiPane && ry > 0.72
                        ? "bottom"
                        : "center";
                  setDropState({ paneId: pane.id, edge });
                }}
                onDragLeave={(e) => {
                  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) {
                    setDropState((prev) => (prev?.paneId === pane.id ? null : prev));
                  }
                }}
                onDrop={(e) => {
                  const tabId = e.dataTransfer.getData(DND_T2_TAB) as DesktopSurfaceId;
                  const edge = dropState?.paneId === pane.id ? dropState.edge : !isMultiPane ? "right" : "center";
                  setDropState(null);
                  if (!tabId) return;
                  e.preventDefault();
                  onDropTabOnPane(pane.id, tabId, edge);
                }}
                sx={{ position: "relative", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflowY: "auto" }}
              >
                {paneDrop ? (
                  <Box
                    data-ui-split-dropzone={paneDrop}
                    sx={{
                      position: "absolute",
                      top: paneDrop === "bottom" ? "54%" : "8px",
                      bottom: "8px",
                      left: paneDrop === "right" ? "58%" : "8px",
                      right: "8px",
                      zIndex: 25,
                      borderRadius: `${String(UI_RADIUS.panel)}px`,
                      bgcolor: tokens.accent.focusFill,
                      border: `2px dashed ${tokens.accent.main}`,
                      display: "grid",
                      placeItems: "center",
                      pointerEvents: "none",
                    }}
                  >
                    <StatusBadge
                      label={
                        paneDrop === "right"
                          ? "Drop to Split 1×2 (␣WV)"
                          : paneDrop === "bottom"
                            ? "Drop to Split 2×1 (␣WS)"
                            : `Drop into Pane [${String(pane.slotNumber)}]`
                      }
                      tone="accent"
                    />
                  </Box>
                ) : null}

                {/* Render global approval / toast inside Pane 1 (or focused pane) cleanly */}
                {idx === 0 && showApproval && approval ? (
                  <Box sx={{ p: "10px", pb: 0 }}>
                    <Decision
                      requestId={approval.requestId}
                      sourceLabel={metas.conv.label + " · " + metas.conv.host}
                      summary={approval.title}
                      onDeny={() => onDismissApproval("reject_once")}
                      onAllowOnce={() => onDismissApproval("allow_once")}
                    />
                  </Box>
                ) : null}

                {idx === 0 && toast ? (
                  <Box sx={{ px: "12px", pt: "8px" }}>
                    <Notice
                      tone="info"
                      compact
                      action={
                        <Stack direction="row" gap="xs">
                          {undoHandler ? (
                            <Action variant="subtle" shortcut="⌘Z" onClick={() => undoHandler()}>
                              Undo
                            </Action>
                          ) : null}
                          <Action variant="ghost" shortcut="Esc" onClick={onDismissToast}>
                            Dismiss
                          </Action>
                        </Stack>
                      }
                    >
                      {toast}
                    </Notice>
                  </Box>
                ) : null}

                <DesktopSurfaceContent
                  activeT2={pane.surface}
                  promptTarget={promptTarget}
                  transcriptCase={transcriptCase}
                  providerId={providerId}
                  emptyKind={emptyKind}
                  annotations={annotations}
                  onAddAnnotation={onAddAnnotation}
                  onResolveAnnotation={onResolveAnnotation}
                  onRemoveAnnotation={onRemoveAnnotation}
                  sentLog={sentLog}
                  runningByTarget={runningByTarget}
                  browserCaptured={browserCaptured}
                  onToggleCapture={onToggleCapture}
                  zenMode={zenMode}
                  onToggleZen={onToggleZen}
                  onSelectT2={(next) => onSelectPaneSurface(pane.id, next)}
                  onInspect={onInspect}
                  onOpenReplyDoc={onOpenReplyDoc}
                  onOpenRunConfig={onOpenRunConfig}
                  onStageCitation={onStageCitation}
                  onNotify={onNotify}
                />
              </Box>
            </SurfaceHost>
      </Box>
    );
  };

  const renderWorkColSplitter = (id: string) => (
    <PaneSplitter
      id={id}
      orientation="vertical"
      label="Resize Work Columns"
      active={activeSplitter === "work-col" && id === "work-col"}
      valueLabel={`${String(colPct)}% / ${String(100 - colPct)}%`}
      onDelta={handleColDeltaPx}
      onReset={onResetColRatio}
    />
  );

  const renderWorkRowSplitter = () => (
    <PaneSplitter
      id="work-row"
      orientation="horizontal"
      label="Resize Work Rows"
      active={activeSplitter === "work-row"}
      valueLabel={`${String(rowPct)}% / ${String(100 - rowPct)}%`}
      onDelta={handleRowDeltaPx}
      onReset={onResetRowRatio}
    />
  );

  return (
    <Box
      ref={stageRef}
      data-ui-tiling-stage={zoomedSlotId ? "zoomed" : layout}
      data-ui-pane-count={String(visiblePanes.length)}
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: !zoomedSlotId && (layout === "2x1" || layout === "2x2") ? "column" : "row",
        bgcolor: tokens.surface.canvas,
        overflow: "hidden",
      }}
    >
      {zoomedSlotId || layout === "1" ? (
        renderPane(visiblePanes[0], 0, 1)
      ) : layout === "1x2" ? (
        <>
          {renderPane(visiblePanes[0], 0, colRatio)}
          {renderWorkColSplitter("work-col")}
          {renderPane(visiblePanes[1], 1, 1 - colRatio)}
        </>
      ) : layout === "2x1" ? (
        <>
          {renderPane(visiblePanes[0], 0, rowRatio)}
          {renderWorkRowSplitter()}
          {renderPane(visiblePanes[1], 1, 1 - rowRatio)}
        </>
      ) : layout === "1+2" ? (
        <>
          {renderPane(visiblePanes[0], 0, colRatio)}
          {renderWorkColSplitter("work-col")}
          <Box sx={{ flex: `${String(1 - colRatio)} 1 0px`, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {renderPane(visiblePanes[1], 1, rowRatio)}
            {renderWorkRowSplitter()}
            {renderPane(visiblePanes[2], 2, 1 - rowRatio)}
          </Box>
        </>
      ) : (
        <>
          <Box sx={{ flex: `${String(rowRatio)} 1 0px`, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "row" }}>
            {renderPane(visiblePanes[0], 0, colRatio)}
            {renderWorkColSplitter("work-col")}
            {renderPane(visiblePanes[1], 1, 1 - colRatio)}
          </Box>
          {renderWorkRowSplitter()}
          <Box sx={{ flex: `${String(1 - rowRatio)} 1 0px`, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "row" }}>
            {renderPane(visiblePanes[2], 2, colRatio)}
            {renderWorkColSplitter("work-col-bottom")}
            {renderPane(visiblePanes[3], 3, 1 - colRatio)}
          </Box>
        </>
      )}

      {/* Per-pane Surface Switcher Menu for multi-pane headers */}
      <Menu
        open={Boolean(surfaceMenu)}
        anchorEl={surfaceMenu?.anchor ?? null}
        onClose={() => setSurfaceMenu(null)}
        slotProps={{
          paper: {
            sx: {
              minWidth: "210px",
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${String(UI_RADIUS.control)}px`,
              backgroundImage: "none",
            },
          },
        }}
      >
        {t2Items.map((item) => (
          <MenuItem
            key={item.id}
            dense
            onClick={() => {
              if (surfaceMenu) {
                onSelectPaneSurface(surfaceMenu.paneId, item.id as DesktopSurfaceId);
              }
              setSurfaceMenu(null);
            }}
            sx={{ gap: "8px", fontSize: "0.78rem" }}
          >
            {item.icon ? <Box component="span" sx={{ display: "inline-flex", color: tokens.accent.main }}>{item.icon}</Box> : null}
            <Text role="caption" sx={{ flex: 1 }}>{item.label}</Text>
            {item.badge ? <StatusBadge label={item.badge} tone={item.badgeTone} size="xs" /> : null}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}
