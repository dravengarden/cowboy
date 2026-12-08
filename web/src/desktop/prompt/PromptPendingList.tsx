import { Box, ButtonBase } from "@mui/material";
import { useState } from "react";
import { QueueDeliverySettings } from "../../QueueDeliverySettings";
import { PromptModalRoot } from "./PromptConfirmModal";
import { usePromptConfirmKeys } from "./usePromptConfirmKeys";
import {
  ArrowDownward,
  ArrowUpward,
  DeleteOutline,
  EditOutlined,
  Pause,
  PlayArrow,
  Send,
  Undo,
  Replay,
  LockOutlined,
  LockOpenOutlined,
  DragIndicator,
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
  uiFocusControlChromeSx,
  uiFocusItemSx,
  uiSize,
  useUiTokens,
} from "../../ui";
import { DesktopHoldUnconfirmedNotice } from "../shell/ResilienceSurfaces";
import { firstLinePreview } from "../promptBuffer";
import { desktopShortcutCaps } from "../commands/DesktopKeycap";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { desktopScrollbarSx } from "../desktopScrollbar";
import { PromptConfirmModal } from "./PromptConfirmModal";
import { REPEAT_REMOVE } from "./usePromptConfirmKeys";
import {
  editablePendingRow,
  queueRowBadges,
  reorderedPending,
  type QueueRowBadge,
  type PendingListProps,
  usePendingListController,
} from "./usePendingListController";
import { guardToolbarClick, PromptChip } from "./PromptChip";

type Controller = ReturnType<typeof usePendingListController>;
function RowAction({
  id,
  title,
  keys,
  icon,
  text,
  onClick,
  disabled = false,
}: {
  id: string;
  title: string;
  keys: string;
  icon: React.ReactNode;
  text?: string;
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
        guardToolbarClick(event);
        if (event.defaultPrevented) return;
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
        ...uiFocusControlChromeSx(true),
        "& svg": { fontSize: uiSize(13.5) },
        "& [data-row-action-key]": { display: "none" },
        "[data-desktop-item]:focus-within & [data-row-action-key]": { display: "inline-flex" },
      }}
    >
      {icon}
      {text && (
        <Text role="micro" tone="secondary">
          {text}
        </Text>
      )}
      <Box component="span" data-row-action-key>
        <Keycap keys={keys} size="xs" state={disabled ? "inactive" : "available"} />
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
  const heldElsewhere = ctrl.manual.held === row.id && ctrl.manual.manual.current !== row.id;
  const unavailable = editing || heldElsewhere;
  if (row.currentTurn || row.status !== undefined)
    return (
      <>
        {row.status === "failed" && !row.schedule && (
          <RowAction
            id="retry"
            title={row.currentTurn ? "Check delivery receipt" : "Retry delivery"}
            keys="Y"
            icon={<Replay />}
            onClick={() => ctrl.retry(row)}
          />
        )}
        {row.status === "failed" && !row.currentTurn && queued && !row.schedule && (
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
      {editable && (
        <RowAction
          id="edit"
          title="Edit message"
          keys="E"
          icon={<EditOutlined />}
          disabled={heldElsewhere}
          onClick={() => ctrl.edit(row, "normal")}
        />
      )}
      {editable && (!queued || !props.nextAgentContext || props.items.length === 1) && (
        <RowAction
          id="default"
          title={
            queued && props.nextAgentContext
              ? "Use in Composer"
              : queued
                ? "Steer / Deliver…"
                : "Deliver draft…"
          }
          keys="S"
          icon={<Send />}
          text={queued && props.nextAgentContext ? "Use in Composer" : "Deliver…"}
          disabled={unavailable}
          onClick={(el) => ctrl.primary(row, el)}
        />
      )}
      {editable && (
        <>
          <RowAction
            id="up"
            title="Move up"
            keys={desktopShortcutCaps("Shift+K").join(" ")}
            icon={<ArrowUpward />}
            disabled={unavailable || !reorderedPending(props.items, row.id, -1)}
            onClick={() => ctrl.move(row, -1)}
          />
          <RowAction
            id="down"
            title="Move down"
            keys={desktopShortcutCaps("Shift+J").join(" ")}
            icon={<ArrowDownward />}
            disabled={unavailable || !reorderedPending(props.items, row.id, 1)}
            onClick={() => ctrl.move(row, 1)}
          />
          {!queued && (
            <RowAction
              id="copy"
              title="Load copy in Composer"
              keys="C"
              icon={<Undo />}
              disabled={unavailable}
              onClick={() => ctrl.loadCopy(row)}
            />
          )}
        </>
      )}
      {queued && !row.schedule ? (
        <>
          <RowAction
            id="hold"
            title={
              ctrl.manual.manual.current === row.id
                ? "Release automatic drain"
                : "Hold automatic drain while reviewing this message"
            }
            keys="B"
            icon={ctrl.manual.manual.current === row.id ? <LockOpenOutlined /> : <LockOutlined />}
            disabled={
              !editable ||
              props.activeEditId !== null ||
              (!!ctrl.manual.held && ctrl.manual.manual.current !== row.id)
            }
            onClick={() => ctrl.manual.toggle(row)}
          />
          <RowAction
            id="return"
            title="Back to Draft"
            keys="D"
            icon={<Undo />}
            text="Back to Draft"
            disabled={!editable || unavailable}
            onClick={() => ctrl.returnToDrafts(row)}
          />
        </>
      ) : null}
      <RowAction
        id="remove"
        title={queued ? "Remove message" : "Move draft to Trash"}
        keys="X"
        icon={<DeleteOutline />}
        disabled={unavailable}
        onClick={() => ctrl.remove(row)}
      />
    </>
  );
}

function PendingBadge({ label, tone, dot = false }: QueueRowBadge & { dot?: boolean }) {
  const tokens = useUiTokens();
  const colors =
    tone === "warning"
      ? tokens.tones.warning
      : tone === "accent"
        ? { bg: tokens.accent.softBg, fg: tokens.accent.fg, border: tokens.accent.softBorder }
        : { bg: tokens.surface.subtle, fg: tokens.text.muted, border: tokens.border.subtle };
  return (
    <Box
      component="span"
      data-queue-badge={label}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        border: `1px solid ${colors.border}`,
        borderRadius: `${UI_RADIUS.inset}px`,
        bgcolor: colors.bg,
        color: colors.fg,
        px: uiSize(4),
        py: uiSize(1),
        fontSize: uiSize(10),
        lineHeight: 1.2,
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      {dot && (
        <Box
          component="span"
          aria-hidden
          sx={{
            width: uiSize(5),
            height: uiSize(5),
            borderRadius: "50%",
            bgcolor: tokens.tones.success.fg,
          }}
        />
      )}
      {label}
    </Box>
  );
}

function PendingRowExpanded({
  row,
  props,
  ctrl,
}: {
  row: QueuedMessage;
  props: PendingListProps;
  ctrl: Controller;
}) {
  return (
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
  const editing = props.activeEditId === row.id;
  const held = editing || ctrl.manual.held === row.id || ctrl.manual.manual.current === row.id;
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
        ...uiFocusItemSx(true, false),
        bgcolor: editing ? tokens.accent.softBg : undefined,
        "&:focus, &:focus-within": {
          bgcolor: tokens.accent.softBg,
          ...uiFocusItemSx(true),
        },
        "&:hover:not(:focus-within)": {
          bgcolor: editing ? tokens.accent.softBg : tokens.surface.hover,
        },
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
      {props.kind === "queued" && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            minWidth: 0,
            flexWrap: "wrap",
            gap: uiSize(3),
          }}
        >
          {queueRowBadges(row, index === undefined ? undefined : index + (props.queueHeadOffset ?? 0), props.paused, held).map((badge) => (
            <PendingBadge key={badge.label} {...badge} />
          ))}
        </Box>
      )}
      <PendingRowExpanded row={row} props={props} ctrl={ctrl} />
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
  if (props.kind === "draft")
    return `${props.items.length} draft${props.items.length === 1 ? "" : "s"}`;
  const rows = props.items.filter((row) => !row.currentTurn);
  const held = rows.filter(
    (row) => row.id === ctrl.manual.held || row.id === ctrl.manual.manual.current,
  ).length;
  const failed = rows.filter((row) => row.status === "failed").length;
  const phase = !props.paused && props.status === "busy" ? "After this turn" : "";
  return [
    phase,
    `${rows.length} queued`,
    held ? `${held} held` : "",
    failed ? `${failed} failed` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function QueueDrainStrip({ props, ctrl }: { props: PendingListProps; ctrl: Controller }) {
  const tokens = useUiTokens();
  return (
    <Box
      data-queue-drain-strip
      sx={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        minWidth: 0,
        gap: uiSize(4),
        flexShrink: 0,
        px: uiSize(6),
        py: uiSize(4),
        borderBottom: `1px solid ${tokens.border.subtle}`,
      }}
    >
      <PendingBadge
        label={ctrl.drain.label}
        tone={props.paused ? "warning" : "neutral"}
        dot={!props.paused}
      />
      <PromptChip
        spec={{
          id: "queue-pause",
          label: props.paused ? "Resume drain" : "Pause drain",
          icon: props.paused ? <PlayArrow /> : <Pause />,
          text: props.paused ? "Resume drain" : "Pause drain",
          shortcut: "P",
          ghost: true,
          active: props.paused,
          disabled: !ctrl.connected,
          onClick: ctrl.togglePause,
        }}
      />
      {ctrl.drain.stepRow && (
        <PromptChip
          spec={{
            id: "queue-step",
            label: "Send #1 now · keep drain paused",
            icon: <Send />,
            text: "Step 1",
            path: "TS",
            disabled: !ctrl.connected || ctrl.stepPending || !!props.nextAgentContext,
            onClick: ctrl.stepOne,
          }}
        />
      )}
    </Box>
  );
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
            confirmation.row?.currentTurn
              ? "Dismiss local delivery receipt?"
              : queued
                ? "Remove queued message(s)?"
                : "Move draft(s) to Trash?"
          }
          label={confirmation.row?.currentTurn ? "Dismiss" : queued ? "Remove" : "Move to Trash"}
          danger
          repeat={confirmation.row ? REPEAT_REMOVE : undefined}
          summary={
            confirmation.row?.currentTurn
              ? "An unknown delivery may still complete. Dismissing its receipt does not cancel the agent or release its hold."
              : confirmation.row
                ? firstLinePreview(confirmation.row.text)
                : undefined
          }
          keeps={["The running turn and unrelated messages."]}
          lost={["The selected messages will no longer be available in this list."]}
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
          queueCount={
            queued
              ? Math.max(
                  0,
                  (props.queueHeadOffset ?? 0) + props.items
                    .filter((row) => !row.currentTurn)
                    .findIndex((row) => row.id === delivery.row.id),
                )
              : (props.queueCount ?? 0)
          }
          queued={queued}
          stagedDraft={!queued}
          desktopLifecycle
          idleReady={ctrl.connected && props.status !== "starting" && props.contextReady}
          editingRowId={ctrl.ownHold?.id ?? null}
          editingToken={ctrl.ownHold?.token ?? null}
          steerReady={props.canSteer}
          wrapUpReady={props.wrapUpAvailable}
          disallowSteer={!props.canSteer}
          ownerAuthored={isOwnerAuthoredRow(delivery.row)}
          contextReady={props.contextReady}
          onClose={ctrl.closeDelivery}
          onNextTurn={() => ctrl.chooseDelivery("back")}
          onQueueFront={() => ctrl.chooseDelivery("front")}
          onSteer={(target, checkpoint) => ctrl.chooseDelivery("steer", target, checkpoint)}
          onWrapUp={(target) => ctrl.chooseDelivery("wrap_up", target)}
          onSendAndPause={() => ctrl.chooseDelivery("pause")}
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
        flex: 1,
        flexDirection: "column",
        minHeight: 0,
        overflow: "hidden",
      }}
    >
      <KeyScope focused={workspace.focusedRegion === region && props.open}>
        {props.kind === "queued" && <QueueDrainStrip props={props} ctrl={ctrl} />}
        <Box
          ref={ctrl.listRef}
          data-desktop-pending-list
          data-desktop-aux-list
          sx={{
            overflowX: "hidden",
            overflowY: "auto",
            px: uiSize(6),
            pb: uiSize(4),
            flex: 1,
            minHeight: 0,
            ...desktopScrollbarSx,
          }}
        >
          <PendingListHeader props={props} ctrl={ctrl} />
          {!props.items.length && (
            <Text role="caption" tone="muted">
              {props.kind === "draft"
                ? "No drafts yet · press ⌘S in Composer to save"
                : props.queueHeadOffset
                  ? "No other queued messages. The next prompt is in Conversation."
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
