import { Box } from "@mui/material";
import { mobileComposerPanelFrameSx } from "./mobileComposerPrimitives";
import { PendingPanelDialogs, PendingPanelHeader } from "./pending/PendingPanelHeader";
import { PendingPanelListContent } from "./pending/PendingPanelListContent";
import {
  type PendingPanelProps,
  usePendingPanelController,
} from "./pending/usePendingPanelController";

export { AttachmentPreviews } from "./pending/AttachmentPreviews";
export { OptimisticDraftRow, uploadPulse } from "./pending/OptimisticDraftRow";
export {
  ComposeBar,
  DesktopContextShortcut,
  DesktopListJumpKeycap,
  DesktopRegionShortcut,
  TOOLBAR_ICON_BTN,
} from "./pending/PendingComposeBar";
export { PendingPanelRow, PendingRow, type PendingRowProps } from "./pending/PendingRow";
export {
  desktopPendingRowSx,
  type PendingEditController,
  pendingContentCleared,
  ROW_ACTIONS_INLINE,
} from "./pending/pendingRowHelpers";

// Collapsible header ("N Queued Messages" / "N Drafts"). Bulk Send all /
// Clear all live in the header kebab so the collapsed bar stays one line.
// Drafts sit BELOW the queue and above the composer (see the Composer render).
export function PendingPanel(props: PendingPanelProps): React.JSX.Element {
  const { desktop, kind, sessionId, items, desktopEmptyOpen } = props;
  const c = usePendingPanelController(props);
  const { mobileFloatingEdit } = c;

  return (
    <Box
      data-mobile-pending-panel={!desktop ? kind : undefined}
      data-mobile-floating-edit={mobileFloatingEdit ? "true" : undefined}
      {...(desktop
        ? {
            "data-desktop-region": `prompt.${kind}`,
            "data-desktop-reorderable": "true",
            "data-desktop-focus-default": true,
            "data-desktop-empty-drafts": desktopEmptyOpen && c.count === 0 ? "true" : undefined,
            tabIndex: -1,
          }
        : {})}
      sx={{
        mb: 0,
        ...(desktop
          ? {
              border: 0,
              borderBottom: 1,
              borderColor: "divider",
              borderRadius: 0,
              overflow: "hidden",
              bgcolor: "transparent",
            }
          : {
              ...mobileComposerPanelFrameSx,
              bgcolor: kind === "draft" ? "action.selected" : "action.hover",
            }),
        ...(mobileFloatingEdit && {
          border: 0,
          bgcolor: "transparent",
          boxShadow: "none",
          "& [data-mobile-pending-row]:not([data-mobile-pending-row-editing='true'])": {
            display: "none",
          },
        }),
        ...(desktop && { flexShrink: 0 }),
        containerType: "inline-size",
        containerName: "pendingPanel",
      }}
    >
      <PendingPanelHeader
        desktop={desktop}
        kind={kind}
        noun={c.noun}
        count={c.count}
        items={items}
        nativeItemCount={c.nativeItems.length}
        mobileFloatingEdit={mobileFloatingEdit}
        visuallyCollapsed={c.visuallyCollapsed}
        editingId={c.editingId}
        reordering={c.reordering}
        queueHeld={c.queueHeld}
        desktopActiveEditId={props.desktopActiveEditId}
        desktopEditingHeld={props.desktopEditingHeld}
        toggleTap={c.toggleTap}
        panelMenuEl={c.panelMenuEl}
        setPanelMenuEl={c.setPanelMenuEl}
        onToggleReordering={c.toggleReordering}
        onOpenQueueSettings={(): void => c.setQueueSettingsOpen(true)}
        bulkConfirm={c.bulkConfirm}
        setBulkConfirm={c.setBulkConfirm}
        onRunBulkConfirm={c.runBulkConfirm}
      />
      <PendingPanelListContent
        desktop={desktop}
        keyboardOpen={props.keyboardOpen}
        kind={kind}
        sessionId={sessionId}
        status={props.status}
        nextAgentContext={props.nextAgentContext}
        count={c.count}
        nativeItems={c.nativeItems}
        byId={c.byId}
        sortable={c.sortable}
        scrollRef={c.scrollRef}
        visuallyCollapsed={c.visuallyCollapsed}
        mobileFloatingEdit={mobileFloatingEdit}
        editingId={c.editingId}
        reordering={c.reordering}
        arrivalFlash={c.arrivalFlash}
        desktopActiveEditId={props.desktopActiveEditId}
        desktopPreferredFocusId={props.desktopPreferredFocusId}
        desktopEmptyOpen={desktopEmptyOpen}
        onDesktopNewDraft={props.onDesktopNewDraft}
        onRevealArrivalRow={c.revealArrivalRow}
        rowCommands={c.rowCommands}
        hasResumeKeyboardSurface={Boolean(props.onResumeKeyboardSurface)}
        resumeRowKeyboardSurface={c.resumeRowKeyboardSurface}
        editRow={c.editRow}
        finishRowEdit={c.finishRowEdit}
        registerEditController={c.registerEditController}
        hasMoveDraft={Boolean(props.onMoveDraft)}
        moveRow={c.moveRow}
        hasScheduleDraft={Boolean(props.onScheduleDraft)}
        scheduleRow={c.scheduleRow}
      />
      <PendingPanelDialogs
        sessionId={sessionId}
        kind={kind}
        queueSettingsOpen={c.queueSettingsOpen}
        onCloseQueueSettings={(): void => c.setQueueSettingsOpen(false)}
        confirmCollapseEdit={c.confirmCollapseEdit}
        onCloseConfirmCollapseEdit={(): void => c.setConfirmCollapseEdit(false)}
        onSettleEditAndCollapse={c.settleEditAndCollapse}
      />
    </Box>
  );
}
