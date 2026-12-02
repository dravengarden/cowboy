import {
  ChevronRight,
  DeleteOutline,
  EditOutlined,
  ExpandMore,
  MoreVert,
  Send,
  SwapVert,
  Tune,
} from "@mui/icons-material";
import {
  Box,
  Button,
  ButtonBase,
  DialogContentText,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from "@mui/material";
import { Suspense } from "react";
import {
  DesktopPendingHeaderSummary,
  DesktopPendingHeaderTrailing,
} from "../desktop/DesktopPendingListChrome";
import { haptic } from "../haptic";
import { HintTooltip } from "../HintTooltip";
import { Kbd } from "../Kbd";
import { mobileComposerPanelHeaderMinHeight } from "../mobileComposerPrimitives";
import { NetworkButton } from "../NetworkActionFeedback";
import { ENTER_LABEL, MOD_LABEL } from "../platform";
import { QueueDeliverySettings } from "../QueueDeliverySettings";
import { ConfirmSheet } from "../Sheet";
import { ShortcutKeycap } from "../ShortcutKeycap";
import type { QueuedMessage } from "../store/types";
import { desktopSize } from "../surface/desktopSize";
import type { useReliableTouchTap } from "../useReliableTouchTap";
import { bulkActivatableDrafts } from "../wrapUpDelivery";
import { DesktopListJumpKeycap } from "./PendingComposeBar";
import { ROW_ACTIONS_INLINE } from "./pendingRowHelpers";

export interface PendingPanelHeaderProps {
  desktop: boolean;
  kind: "queued" | "draft";
  noun: string;
  count: number;
  items: QueuedMessage[];
  nativeItemCount: number;
  mobileFloatingEdit: boolean;
  visuallyCollapsed: boolean;
  editingId: string | null;
  reordering: boolean;
  queueHeld: boolean;
  desktopActiveEditId?: string | null | undefined;
  desktopEditingHeld?: boolean | undefined;
  toggleTap: ReturnType<typeof useReliableTouchTap<HTMLButtonElement>>;
  panelMenuEl: HTMLElement | null;
  setPanelMenuEl: (el: HTMLElement | null) => void;
  onToggleReordering: () => void;
  onOpenQueueSettings: () => void;
  bulkConfirm: "send-all" | "clear-all" | null;
  setBulkConfirm: (mode: "send-all" | "clear-all" | null) => void;
  onRunBulkConfirm: () => Promise<void>;
}

function PendingPanelActionsMenu({
  desktop,
  kind,
  count,
  items,
  nativeItemCount,
  editingId,
  panelMenuEl,
  setPanelMenuEl,
  onOpenQueueSettings,
  bulkConfirm,
  setBulkConfirm,
  onRunBulkConfirm,
}: Pick<
  PendingPanelHeaderProps,
  | "desktop"
  | "kind"
  | "count"
  | "items"
  | "nativeItemCount"
  | "editingId"
  | "panelMenuEl"
  | "setPanelMenuEl"
  | "onOpenQueueSettings"
  | "bulkConfirm"
  | "setBulkConfirm"
  | "onRunBulkConfirm"
>): React.JSX.Element {
  return (
    <>
      <IconButton
        size="small"
        disabled={editingId !== null}
        aria-label={kind === "draft" ? "Draft actions" : "Queue actions"}
        aria-haspopup={desktop ? "menu" : undefined}
        aria-expanded={desktop ? panelMenuEl !== null : undefined}
        onClick={(event): void => {
          haptic();
          setPanelMenuEl(event.currentTarget);
        }}
        sx={{ flexShrink: 0 }}
      >
        <MoreVert fontSize="small" />
      </IconButton>
      <Menu
        open={panelMenuEl !== null}
        anchorEl={panelMenuEl}
        onClose={(): void => setPanelMenuEl(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        disableScrollLock
      >
        {kind === "queued" && (
          <MenuItem
            onClick={(): void => {
              setPanelMenuEl(null);
              onOpenQueueSettings();
            }}
          >
            <ListItemIcon>
              <Tune fontSize="small" />
            </ListItemIcon>
            <ListItemText>Queue delivery</ListItemText>
          </MenuItem>
        )}
        {kind === "draft" && (
          <MenuItem
            disabled={editingId !== null || bulkActivatableDrafts(items).length === 0}
            onClick={(): void => {
              setPanelMenuEl(null);
              setBulkConfirm("send-all");
            }}
          >
            <ListItemIcon>
              <Send fontSize="small" />
            </ListItemIcon>
            <ListItemText>Send all</ListItemText>
          </MenuItem>
        )}
        <MenuItem
          disabled={editingId !== null || nativeItemCount > 0}
          onClick={(): void => {
            setPanelMenuEl(null);
            setBulkConfirm("clear-all");
          }}
        >
          <ListItemIcon>
            <DeleteOutline fontSize="small" />
          </ListItemIcon>
          <ListItemText>Clear all</ListItemText>
        </MenuItem>
      </Menu>
      <ConfirmSheet
        open={bulkConfirm !== null}
        onClose={(): void => setBulkConfirm(null)}
        title={
          bulkConfirm === "send-all"
            ? "Send all drafts?"
            : kind === "queued"
              ? "Clear all queued messages?"
              : "Move all drafts to Trash?"
        }
        actions={
          <>
            <Button
              color="inherit"
              onClick={(): void => setBulkConfirm(null)}
              sx={{ textTransform: "none" }}
            >
              Cancel
              <Kbd keys="Esc" />
            </Button>
            <NetworkButton
              variant="contained"
              color={bulkConfirm === "send-all" ? "primary" : "error"}
              networkAction={onRunBulkConfirm}
              sx={{ textTransform: "none" }}
            >
              {bulkConfirm === "send-all"
                ? "Send all"
                : kind === "draft"
                  ? "Move to Trash"
                  : "Clear all"}
              <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
            </NetworkButton>
          </>
        }
      >
        <DialogContentText>
          {bulkConfirm === "send-all"
            ? `Send all ${String(count)} drafts to the agent?`
            : kind === "queued"
              ? `Clear all ${String(count)} queued messages?`
              : `Move all ${String(count)} drafts to Trash? They can be restored from Trash.`}
        </DialogContentText>
      </ConfirmSheet>
    </>
  );
}

function PendingPanelPausedBadge(): React.JSX.Element {
  return (
    <Box
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.25,
        ml: 0.75,
        px: 0.625,
        py: 0.125,
        borderRadius: 1,
        bgcolor: "warning.main",
        color: "warning.contrastText",
        flexShrink: 0,
      }}
    >
      <Typography variant="caption" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
        Paused
      </Typography>
    </Box>
  );
}

function PendingPanelDisclosureButton(props: PendingPanelHeaderProps): React.JSX.Element {
  const {
    desktop,
    kind,
    noun,
    count,
    items,
    visuallyCollapsed,
    editingId,
    reordering,
    queueHeld,
    desktopActiveEditId,
    desktopEditingHeld,
    toggleTap,
  } = props;
  return (
    <ButtonBase
      {...toggleTap}
      disableRipple
      data-desktop-item-action="default"
      data-desktop-collapse-toggle={desktop ? kind : undefined}
      aria-label={
        editingId !== null
          ? `Finish editing ${noun.toLowerCase()}`
          : `${visuallyCollapsed ? "Expand" : "Collapse"} ${noun.toLowerCase()}s`
      }
      aria-expanded={!visuallyCollapsed}
      sx={{
        alignSelf: "stretch",
        flex: 1,
        minWidth: 0,
        justifyContent: "flex-start",
        textAlign: "left",
        pl: 0.5,
        touchAction: "manipulation",
        "&:active": { bgcolor: "action.hover" },
        ...(desktop && {
          gap: 0,
          pr: 0.5,
          "&:hover": { bgcolor: "action.hover" },
        }),
      }}
    >
      <Box
        component="span"
        sx={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: desktop ? desktopSize(24) : 28,
          height: desktop ? desktopSize(24) : 28,
          mr: desktop ? 0.25 : 0.5,
          color: "text.secondary",
          flexShrink: 0,
        }}
      >
        {editingId !== null ? (
          <EditOutlined fontSize="small" color="primary" />
        ) : visuallyCollapsed ? (
          <ChevronRight fontSize="small" />
        ) : (
          <ExpandMore fontSize="small" />
        )}
      </Box>
      <Typography variant="caption" sx={{ fontWeight: 600, minWidth: 0 }}>
        {desktop
          ? kind === "draft"
            ? "Drafts"
            : "Queue"
          : `${count} ${noun}${count === 1 ? "" : "s"}`}
      </Typography>
      {desktop && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ ml: 0.75, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}
        >
          {count}
        </Typography>
      )}
      {desktop && (
        <DesktopPendingHeaderSummary
          kind={kind}
          items={items}
          reordering={reordering}
          activeEditId={desktopActiveEditId}
          editingHeld={desktopEditingHeld}
        />
      )}
      {!desktop && editingId !== null && (
        <Typography
          variant="caption"
          color="primary.main"
          sx={{ ml: 0.75, fontWeight: 700, flexShrink: 0 }}
        >
          Editing
        </Typography>
      )}
      {desktop && (
        <Box
          sx={{
            display: "none",
            "@container pendingPanel (min-width: 30rem)": {
              display: "contents",
            },
          }}
        >
          <Suspense
            fallback={
              <ShortcutKeycap
                keyLabel="'"
                variant="context"
                availability="inactive"
                sx={{ ml: 0.75 }}
              />
            }
          >
            <DesktopListJumpKeycap
              region={`prompt.${kind}`}
              keyLabel="'"
              prefix
              sx={{ ml: 0.75 }}
            />
          </Suspense>
        </Box>
      )}
      {queueHeld && <PendingPanelPausedBadge />}
      <Box sx={{ flex: 1, minWidth: 0 }} />
      {desktop && (
        <DesktopPendingHeaderTrailing
          kind={kind}
          visuallyCollapsed={visuallyCollapsed}
          reordering={reordering}
        />
      )}
    </ButtonBase>
  );
}

export function PendingPanelHeader(props: PendingPanelHeaderProps): React.JSX.Element {
  const {
    desktop,
    count,
    mobileFloatingEdit,
    visuallyCollapsed,
    editingId,
    reordering,
    onToggleReordering,
  } = props;

  return (
    <Stack
      data-mobile-pending-header={!desktop ? "true" : undefined}
      direction="row"
      alignItems="center"
      // Desktop is a compact utility rail; Mobile keeps native touch height.
      sx={{
        display: mobileFloatingEdit ? "none" : "flex",
        pr: desktop ? 0.5 : 0.75,
        py: 0,
        minHeight: desktop ? desktopSize(32) : mobileComposerPanelHeaderMinHeight,
        ...(desktop && {
          "& > .MuiIconButton-root": {
            width: desktopSize(32),
            height: desktopSize(32),
          },
        }),
      }}
    >
      {/* Match PlanDock: the whole summary area is one disclosure button. */}
      <PendingPanelDisclosureButton {...props} />
      {count >= 2 && (!desktop || !visuallyCollapsed) && (
        <HintTooltip title={reordering ? "Done" : "Reorder"}>
          <Box
            component="span"
            sx={{
              display: "inline-flex",
              flexShrink: 0,
              [ROW_ACTIONS_INLINE]: { display: "none" },
            }}
          >
            <IconButton
              size="small"
              disabled={editingId !== null}
              aria-label={reordering ? "done reordering" : "reorder"}
              color={reordering ? "primary" : "default"}
              onClick={onToggleReordering}
            >
              <SwapVert fontSize="small" />
            </IconButton>
          </Box>
        </HintTooltip>
      )}
      <PendingPanelActionsMenu
        desktop={props.desktop}
        kind={props.kind}
        count={props.count}
        items={props.items}
        nativeItemCount={props.nativeItemCount}
        editingId={props.editingId}
        panelMenuEl={props.panelMenuEl}
        setPanelMenuEl={props.setPanelMenuEl}
        onOpenQueueSettings={props.onOpenQueueSettings}
        bulkConfirm={props.bulkConfirm}
        setBulkConfirm={props.setBulkConfirm}
        onRunBulkConfirm={props.onRunBulkConfirm}
      />
    </Stack>
  );
}

export function PendingPanelDialogs({
  sessionId,
  kind,
  queueSettingsOpen,
  onCloseQueueSettings,
  confirmCollapseEdit,
  onCloseConfirmCollapseEdit,
  onSettleEditAndCollapse,
}: {
  sessionId: string;
  kind: "queued" | "draft";
  queueSettingsOpen: boolean;
  onCloseQueueSettings: () => void;
  confirmCollapseEdit: boolean;
  onCloseConfirmCollapseEdit: () => void;
  onSettleEditAndCollapse: (resolution: "save" | "discard") => void;
}): React.JSX.Element {
  return (
    <>
      <ConfirmSheet open={queueSettingsOpen} onClose={onCloseQueueSettings} title="Queue delivery">
        <QueueDeliverySettings sessionId={sessionId} />
      </ConfirmSheet>
      <ConfirmSheet
        open={confirmCollapseEdit}
        onClose={onCloseConfirmCollapseEdit}
        title="Save edits before closing?"
        actions={
          <>
            <Button color="inherit" onClick={onCloseConfirmCollapseEdit}>
              Keep editing
              <Kbd keys="Esc" />
            </Button>
            <Button color="error" onClick={(): void => onSettleEditAndCollapse("discard")}>
              Discard
            </Button>
            <Button variant="contained" onClick={(): void => onSettleEditAndCollapse("save")}>
              Save &amp; collapse
              <Kbd keys={`${MOD_LABEL}${ENTER_LABEL}`} />
            </Button>
          </>
        }
      >
        <DialogContentText>
          This {kind === "queued" ? "queued message" : "draft"} has unsaved changes. Save or discard
          them before collapsing the panel.
        </DialogContentText>
      </ConfirmSheet>
    </>
  );
}
