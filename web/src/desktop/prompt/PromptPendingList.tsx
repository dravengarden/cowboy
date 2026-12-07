import { Box, ButtonBase } from "@mui/material";
import { useState } from "react";
import { QueueDeliverySettings } from "../../QueueDeliverySettings";
import { PromptModalRoot } from "./PromptConfirmModal";
import { usePromptConfirmKeys } from "./usePromptConfirmKeys";
import {
  DeleteOutline,
  DescriptionOutlined,
  DriveFileMoveOutlined,
  EditOutlined,
  Pause,
  PlayArrow,
  Schedule,
  Send,
  Undo,
  Replay,
  LockOutlined,
  LockOpenOutlined,
  DragIndicator,
  Add,
  SettingsOutlined,
} from "@mui/icons-material";
import type { QueuedMessage } from "../../store/types";
import { DeliveryPicker } from "../../DeliveryPicker";
import { MessagePreview } from "../../MessagePreview";
import { QueuedAttachmentChips } from "../../QueuedAttachmentChips";
import { fireLabel } from "../../scheduleTime";
import { isOwnerAuthoredRow } from "../../wrapUpDelivery";
import {
  Keycap,
  KeyScope,
  Notice,
  Overlay,
  StatusGlyph,
  Text,
  UI_RADIUS,
  uiSize,
  useUiTokens,
} from "../../ui";
import { DesktopHoldUnconfirmedNotice } from "../shell/ResilienceSurfaces";
import { firstLinePreview } from "../promptBuffer";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { desktopScrollbarSx } from "../desktopScrollbar";
import { PromptConfirmModal } from "./PromptConfirmModal";
import { REPEAT_REMOVE } from "./usePromptConfirmKeys";
import {
  editablePendingRow,
  type PendingListProps,
  usePendingListController,
} from "./usePendingListController";
import { PromptChip } from "./PromptChip";

type Controller = ReturnType<typeof usePendingListController>;
function RowAction({
  id,
  title,
  keys,
  icon,
  onClick,
  disabled = false,
}: {
  id: string;
  title: string;
  keys: string;
  icon: React.ReactNode;
  onClick: (el: HTMLElement) => void;
  disabled?: boolean | undefined;
}) {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      data-desktop-item-action={id}
      aria-label={title}
      title={title}
      disabled={disabled}
      onPointerDown={(event) => {
        if (event.button === 0) event.preventDefault();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onClick(event.currentTarget);
      }}
      sx={{
        gap: uiSize(3),
        flexShrink: 0,
        minWidth: uiSize(28),
        minHeight: uiSize(28),
        px: uiSize(3),
        color: tokens.text.secondary,
        borderRadius: `${UI_RADIUS.control}px`,
        "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
        "& svg": { fontSize: uiSize(13.5) },
        "& [data-row-action-key]": { display: "none" },
        "[data-desktop-item]:focus-within & [data-row-action-key]": { display: "inline-flex" },
      }}
    >
      {icon}
      <Box component="span" data-row-action-key>
        <Keycap keys={keys} size="xs" />
      </Box>
    </ButtonBase>
  );
}

function PendingRowActions({
  row,
  props,
  ctrl,
}: {
  row: QueuedMessage;
  props: PendingListProps;
  ctrl: Controller;
}) {
  const queued = props.kind === "queued";
  const editing = row.id === props.activeEditId;
  const editable = editablePendingRow(row);
  if (row.currentTurn || row.status !== undefined)
    return (
      <>
        {row.status === "failed" && (
          <RowAction
            id="retry"
            title={row.currentTurn ? "Check delivery receipt" : "Retry delivery"}
            keys="Y"
            icon={<Replay />}
            onClick={() => ctrl.retry(row)}
          />
        )}
        {row.status === "failed" && !row.currentTurn && queued && (
          <RowAction
            id="return"
            title="Return to drafts"
            keys="R"
            icon={<Undo />}
            onClick={() => ctrl.returnToDrafts(row)}
          />
        )}
        <RowAction
          id="remove"
          title={row.currentTurn ? "Dismiss local delivery receipt" : "Discard pending message"}
          keys="X"
          icon={<DeleteOutline />}
          disabled={row.status === "committing" || (row.currentTurn && row.status !== "failed")}
          onClick={() => ctrl.remove(row)}
        />
      </>
    );
  return (
    <>
      <RowAction
        id="edit"
        title="Edit message"
        keys="L"
        icon={<EditOutlined />}
        disabled={!editable}
        onClick={() => ctrl.edit(row, "normal")}
      />
      {(!queued || !props.nextAgentContext || props.items.length === 1) && (
        <RowAction
          id="default"
          title={
            queued
              ? props.nextAgentContext
                ? "Use in Composer"
                : "Send queued message"
              : "Enqueue draft"
          }
          keys="E"
          icon={<Send />}
          disabled={!editable || editing}
          onClick={(el) => ctrl.primary(row, el)}
        />
      )}
      {queued ? (
        <>
          <RowAction
            id="hold"
            title={
              ctrl.manual.manual.current === row.id
                ? "Release automatic drain"
                : "Hold automatic drain while reviewing this message"
            }
            keys="P"
            icon={ctrl.manual.manual.current === row.id ? <LockOpenOutlined /> : <LockOutlined />}
            disabled={
              props.activeEditId !== null ||
              (!!ctrl.manual.held && ctrl.manual.manual.current !== row.id)
            }
            onClick={() => ctrl.manual.toggle(row)}
          />
          <RowAction
            id="return"
            title="Return to Drafts"
            keys="R"
            icon={<Undo />}
            disabled={editing}
            onClick={() => ctrl.returnToDrafts(row)}
          />
        </>
      ) : (
        <>
          <RowAction
            id="schedule"
            title={row.schedule ? "Reschedule draft" : "Schedule draft"}
            keys="T"
            icon={<Schedule />}
            disabled={editing}
            onClick={() => props.onScheduleDraft(row.id)}
          />
          {props.onMoveDraft && (
            <RowAction
              id="move"
              title="Move to another session"
              keys="M"
              icon={<DriveFileMoveOutlined />}
              disabled={editing}
              onClick={() => props.onMoveDraft?.(row.id)}
            />
          )}
          {!row.schedule && (
            <RowAction
              id="document"
              title="Move to independent Draft"
              keys="D"
              icon={<DescriptionOutlined />}
              disabled={editing}
              onClick={() => ctrl.promote(row)}
            />
          )}
        </>
      )}
      <RowAction
        id="remove"
        title={queued ? "Remove message" : "Move draft to Trash"}
        keys="X"
        icon={<DeleteOutline />}
        disabled={editing}
        onClick={() => ctrl.remove(row)}
      />
    </>
  );
}

function PendingRow({
  row,
  props,
  ctrl,
  index,
}: {
  row: QueuedMessage;
  props: PendingListProps;
  ctrl: Controller;
  index?: number;
}) {
  const tokens = useUiTokens();
  const held = ctrl.manual.held === row.id || ctrl.manual.manual.current === row.id;
  const editing = props.activeEditId === row.id;
  const failed = row.status === "failed";
  const status = failed
    ? "failed"
    : row.status === "sending" || row.status === "committing"
      ? "running"
      : held
        ? "interrupted"
        : "waiting";
  return (
    <Box
      data-desktop-item={row.id}
      data-desktop-current={editing ? "true" : undefined}
      data-desktop-preferred={
        props.kind === "queued" && (props.preferredId ? row.id === props.preferredId : index === 0)
          ? "true"
          : undefined
      }
      ref={row.currentTurn ? undefined : ctrl.sortable.registerItem(row.id)}
      style={ctrl.sortable.itemStyle(row.id)}
      tabIndex={0}
      onClick={(event) => {
        if ((event.target as Element).closest("button, [data-pending-content-action], a")) return;
        event.currentTarget.focus({ preventScroll: true });
      }}
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: uiSize(3),
        p: uiSize(5),
        minWidth: 0,
        width: "100%",
        boxSizing: "border-box",
        overflow: "hidden",
        minHeight: uiSize(32),
        borderRadius: `${UI_RADIUS.control}px`,
        outline: "none",
        bgcolor: editing ? tokens.accent.softBg : undefined,
        "&:focus, &:focus-within": {
          bgcolor: editing ? tokens.accent.softBg : tokens.surface.hover,
          boxShadow: `inset 0 0 0 1px ${tokens.border.focusItem}`,
        },
        "&:hover": { bgcolor: editing ? tokens.accent.softBg : tokens.surface.hover },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", minWidth: 0, gap: uiSize(5) }}>
        {ctrl.reordering && editablePendingRow(row) && (
          <Box {...ctrl.sortable.handleProps(row.id)} sx={{ display: "flex", cursor: "grab" }}>
            <DragIndicator sx={{ fontSize: uiSize(14) }} />
          </Box>
        )}
        <StatusGlyph
          status={status}
          label={
            row.currentTurn
              ? `Current turn · ${row.status ?? "pending"}`
              : held
                ? "Automatic drain held"
                : (row.status ??
                  (row.schedule ? "Scheduled" : props.kind === "queued" ? "Queued" : "Draft"))
          }
        />
        {index !== undefined && props.kind === "queued" && (
          <Text role="micro" tone="muted">
            {index + 1}
          </Text>
        )}
        <Box
          title={row.text}
          sx={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            cursor: editablePendingRow(row) ? "text" : "default",
          }}
          onDoubleClick={() => ctrl.edit(row, "insert")}
        >
          <Text role="body" as="div" truncate sx={{ display: "block", maxWidth: "100%" }}>
            {firstLinePreview(row.text)}
          </Text>
          {row.schedule && (
            <Text role="micro" tone="secondary">
              {fireLabel(row.schedule.fire_at_ms)} ·{" "}
              {row.schedule.delivery === "front" ? "Front" : "Back"}
            </Text>
          )}
        </Box>
      </Box>
      <Box
        sx={{
          display: "none",
          flexDirection: "column",
          gap: uiSize(2),
          "[data-desktop-item]:focus-within &, [data-desktop-item]:hover &": { display: "flex" },
        }}
      >
        <Box
          sx={{
            maxHeight: "8rem",
            minWidth: 0,
            width: "100%",
            overflowX: "hidden",
            overflowY: "auto",
            ...desktopScrollbarSx,
          }}
        >
          {row.text.trim() && <MessagePreview text={row.text} attachments={row.attachments} />}
          {row.attachments.length > 0 && <QueuedAttachmentChips attachments={row.attachments} />}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(2), flexWrap: "wrap" }}>
          <PendingRowActions row={row} props={props} ctrl={ctrl} />
        </Box>
      </Box>
      {held && ctrl.manual.holdStatus === "unconfirmed" && (
        <Notice tone="warning" compact>
          Auto-drain hold unconfirmed. Local edits are kept until the queue reconnects.
        </Notice>
      )}
      {failed && props.kind === "queued" && !row.currentTurn && (
        <DesktopHoldUnconfirmedNotice {...ctrl.holdNotice(row)} />
      )}
      {row.failure && !(props.kind === "queued" && !row.currentTurn) && (
        <Text role="caption" tone="error">
          {row.failure}
        </Text>
      )}
    </Box>
  );
}

function QueuePolicyDialog({ sessionId, close }: { sessionId: string; close: () => void }) {
  const keys = usePromptConfirmKeys({ onConfirm: () => {}, onCancel: close, form: true });
  return (
    <PromptModalRoot nodeRef={keys} onDismiss={close}>
      <Overlay intent="form" size="compact" title="Queue delivery" onClose={close}>
        <QueueDeliverySettings sessionId={sessionId} />
      </Overlay>
    </PromptModalRoot>
  );
}

function pendingSummary(props: PendingListProps, ctrl: Controller): string {
  if (ctrl.reordering) return "J/K move · Esc done";
  if (props.kind === "draft") return `${props.items.length} drafts`;
  const rows = props.items.filter((row) => !row.currentTurn);
  const held = rows.filter(
    (row) => row.id === ctrl.manual.held || row.id === ctrl.manual.manual.current,
  ).length;
  const failed = rows.filter((row) => row.status === "failed").length;
  const phase = props.paused
    ? "Auto-drain paused"
    : props.status === "busy"
      ? "After this turn"
      : ctrl.connected && rows.length > 0
        ? "Draining"
        : "Queue";
  return [
    phase,
    `${rows.length} queued`,
    held ? `${held} held` : "",
    failed ? `${failed} failed` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function PendingListHeader({ props, ctrl }: { props: PendingListProps; ctrl: Controller }) {
  const [settings, setSettings] = useState(false);
  const queued = props.kind === "queued";
  const summary = pendingSummary(props, ctrl);
  return (
    <Box
      sx={{
        display: "flex",
        gap: uiSize(2),
        alignItems: "center",
        minWidth: 0,
        minHeight: uiSize(28),
        px: uiSize(2),
        "& [data-composer-action]": { flexShrink: 0 },
      }}
    >
      <Box title={summary} sx={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
        <Text role="micro" tone="secondary" as="div" truncate>
          {summary}
        </Text>
      </Box>
      <Box
        sx={{
          display: "flex",
          minWidth: 0,
          gap: uiSize(2),
          overflowX: "auto",
          scrollbarWidth: "none",
        }}
      >
        {!queued && (
          <PromptChip
            spec={{
              id: "new-draft",
              label: "New session draft",
              icon: <Add />,
              shortcut: "N",
              ghost: true,
              onClick: props.onNewDraft,
            }}
          />
        )}
        {queued && (
          <PromptChip
            spec={{
              id: "queue-settings",
              label: "Queue delivery",
              icon: <SettingsOutlined />,
              path: "TD",
              ghost: true,
              onClick: () => setSettings(true),
            }}
          />
        )}
        {settings && (
          <QueuePolicyDialog sessionId={props.sessionId} close={() => setSettings(false)} />
        )}
        {!queued && props.items.length > 1 && (
          <PromptChip
            spec={{
              id: "send-all",
              label: "Send all",
              icon: <Send />,
              path: "TS",
              ghost: true,
              disabled: !!props.activeEditId,
              onClick: ctrl.openSendAll,
            }}
          />
        )}
        {props.items.length > 0 && (
          <PromptChip
            spec={{
              id: "clear-all",
              label: queued ? "Clear queue" : "Trash all",
              icon: <DeleteOutline />,
              path: "TC",
              ghost: true,
              disabled: !!props.activeEditId || (queued && props.items.some((r) => r.currentTurn)),
              onClick: ctrl.openClear,
            }}
          />
        )}
        {ctrl.releaseNativeHold && (
          <PromptChip
            spec={{
              id: "release-hold",
              label: "Release delivery hold",
              icon: <LockOpenOutlined />,
              path: "TH",
              ghost: true,
              onClick: ctrl.releaseNativeHold,
            }}
          />
        )}
      </Box>
      {queued && (
        <PromptChip
          spec={{
            id: "queue-pause",
            label: props.paused ? "Resume queue" : "Pause queue",
            icon: props.paused ? <PlayArrow /> : <Pause />,
            text: props.paused ? "Resume" : "Pause",
            path: "TP",
            ghost: true,
            active: props.paused,
            disabled: !ctrl.connected,
            onClick: ctrl.togglePause,
          }}
        />
      )}
    </Box>
  );
}

function PendingListDialogs({ props, ctrl }: { props: PendingListProps; ctrl: Controller }) {
  const confirmation = ctrl.confirmation;
  const delivery = ctrl.delivery;
  const queued = props.kind === "queued";
  return (
    <>
      {confirmation && (
        <PromptConfirmModal
          title={
            confirmation.action === "sendAll"
              ? "Send all drafts?"
              : confirmation.row?.currentTurn
                ? "Dismiss local delivery receipt?"
                : queued
                  ? "Remove queued message(s)?"
                  : "Move draft(s) to Trash?"
          }
          label={
            confirmation.action === "sendAll"
              ? "Send all"
              : confirmation.row?.currentTurn
                ? "Dismiss"
                : queued
                  ? "Remove"
                  : "Move to Trash"
          }
          danger={confirmation.action !== "sendAll"}
          repeat={confirmation.row ? REPEAT_REMOVE : undefined}
          summary={
            confirmation.row?.currentTurn
              ? "An unknown delivery may still complete. Dismissing its receipt does not cancel the agent or release its hold."
              : confirmation.row
                ? firstLinePreview(confirmation.row.text)
                : undefined
          }
          keeps={["The running turn and unrelated messages."]}
          lost={
            confirmation.action === "sendAll"
              ? undefined
              : ["The selected messages will no longer be available in this list."]
          }
          onConfirm={ctrl.confirm}
          onCancel={ctrl.cancelConfirm}
        />
      )}
      {delivery && (
        <DeliveryPicker
          sessionId={props.sessionId}
          anchor={delivery.anchor}
          busy={props.status === "busy"}
          paused={props.paused}
          queueCount={Math.max(
            0,
            props.items.findIndex((r) => r.id === delivery.row.id),
          )}
          queued
          steerReady={props.canSteer}
          wrapUpReady={props.wrapUpAvailable}
          disallowSteer={!props.canSteer}
          ownerAuthored={isOwnerAuthoredRow(delivery.row)}
          contextReady={props.contextReady}
          onClose={ctrl.closeDelivery}
          onNextTurn={ctrl.closeDelivery}
          onQueueFront={() => ctrl.chooseDelivery("front")}
          onSteer={(target, checkpoint) => ctrl.chooseDelivery("steer", target, checkpoint)}
          onWrapUp={(target) => ctrl.chooseDelivery("wrap_up", target)}
          onSendAndPause={ctrl.closeDelivery}
          onStop={ctrl.stop}
        />
      )}
    </>
  );
}

export function PromptPendingList(props: PendingListProps) {
  const ctrl = usePendingListController(props);
  const workspace = useDesktopWorkspace();
  const region = `prompt.${props.kind}`;
  return (
    <Box
      data-desktop-region={region}
      data-desktop-reorderable="true"
      data-desktop-reordering={ctrl.reordering ? "true" : "false"}
      tabIndex={-1}
      hidden={!props.open}
      sx={{
        display: props.open ? "flex" : "none",
        flexDirection: "column",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      <KeyScope focused={workspace.focusedRegion === region && props.open}>
        <Box
          ref={ctrl.listRef}
          data-desktop-pending-list
          data-desktop-aux-list
          sx={{
            overflowX: "hidden",
            overflowY: "auto",
            px: uiSize(6),
            pb: uiSize(4),
            maxHeight: "min(38vh, 22rem)",
            ...desktopScrollbarSx,
          }}
        >
          <PendingListHeader props={props} ctrl={ctrl} />
          {!props.items.length && (
            <Text role="caption" tone="muted">
              {props.kind === "draft"
                ? "No session drafts. Press N to start a draft."
                : "Queue is empty."}
            </Text>
          )}
          {props.items
            .filter((row) => row.currentTurn)
            .map((row) => (
              <PendingRow key={row.id} row={row} props={props} ctrl={ctrl} />
            ))}
          {ctrl.sortable.order.map((id, index) => {
            const row = props.items.find((item) => item.id === id);
            return row ? (
              <PendingRow key={id} row={row} props={props} ctrl={ctrl} index={index} />
            ) : null;
          })}
        </Box>
        <PendingListDialogs props={props} ctrl={ctrl} />
      </KeyScope>
    </Box>
  );
}
