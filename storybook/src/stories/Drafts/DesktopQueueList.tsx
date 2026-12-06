import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AttachFileOutlined,
  AlternateEmailOutlined,
  DeleteOutlineOutlined,
  EditOutlined,
  ErrorOutlineRounded,
  HourglassEmptyRounded,
  LockOutlined,
  PauseCircleOutlineRounded,
  PauseRounded,
  PlayArrowRounded,
  PlaylistAddRounded,
  RefreshRounded,
  ScheduleOutlined,
  SendRounded,
  SwapVertRounded,
  UndoOutlined,
  CallMergeRounded,
} from "@mui/icons-material";
import {
  FirstLineGlyph,
  Keycap,
  KeyScope,
  LoadingMark,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiHitSlop,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import type { PendingPromptItem } from "./cockpitFixtures";
import {
  SKILL_HEAD_REVISION,
  utcClock,
  type QueueRowState,
  type QueueRowStatus,
} from "./desktopPromptFixtures";

// ---------------------------------------------------------------------------
// Glyphs
// ---------------------------------------------------------------------------

const STATUS_WORD: Record<QueueRowStatus | "scheduled", string> = {
  queued: "Queued",
  held: "Held — auto-drain skips it",
  editing: "Editing — auto-drain held for this row",
  sending: "Sending",
  failed: "Failed",
  scheduled: "Scheduled",
};

export function QueueStatusGlyph({
  status,
}: {
  status: QueueRowStatus | "scheduled";
}): React.JSX.Element {
  const tokens = useUiTokens();
  const sx = { fontSize: uiSize(13.5) };
  const glyph =
    status === "sending" ? (
      <LoadingMark tone="accent" size={11.5} label="Sending" />
    ) : status === "failed" ? (
      <ErrorOutlineRounded sx={{ ...sx, color: tokens.tones.error.fg }} />
    ) : status === "held" ? (
      <PauseCircleOutlineRounded sx={{ ...sx, color: tokens.text.secondary }} />
    ) : status === "editing" ? (
      <EditOutlined sx={{ ...sx, color: tokens.accent.fg }} />
    ) : status === "scheduled" ? (
      <ScheduleOutlined sx={{ ...sx, color: tokens.tones.info.fg }} />
    ) : (
      <HourglassEmptyRounded sx={{ ...sx, color: tokens.text.muted }} />
    );
  return (
    <Box
      component="span"
      role="img"
      aria-label={STATUS_WORD[status]}
      title={STATUS_WORD[status]}
      sx={{ display: "inline-flex", alignItems: "center" }}
    >
      {glyph}
    </Box>
  );
}

/** Facts on a row: locked skill revision, attachments, references. */
function RowFacts({ state }: { state: QueueRowState }): React.JSX.Element | null {
  const tokens = useUiTokens();
  const head = state.skill ? SKILL_HEAD_REVISION[state.skill.name] : undefined;
  const stale = head !== undefined && state.skill !== undefined && head !== state.skill.revision;
  if (!state.skill && !state.attachments?.length && !state.references?.length) return null;
  const pill = {
    display: "inline-flex",
    alignItems: "center",
    gap: uiSize(3),
    height: uiSize(16),
    px: uiSize(4),
    borderRadius: `${String(UI_RADIUS.inset)}px`,
    border: `1px solid ${tokens.border.subtle}`,
    fontFamily: UI_FONT_FAMILY.mono,
    fontSize: UI_TYPE.xs,
    color: tokens.text.secondary,
    whiteSpace: "nowrap",
    "& svg": { fontSize: uiSize(10.5) },
  } as const;
  return (
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(4), mt: uiSize(3) }}>
      {state.skill ? (
        <Box
          component="span"
          title={
            stale
              ? `Locked to ${state.skill.revision} when queued; ${head ?? ""} is published. Edit the row to re-pick.`
              : `Skill revision locked when queued`
          }
          sx={{
            ...pill,
            borderColor: stale ? tokens.tones.warning.border : tokens.accent.softBorder,
            color: stale ? tokens.tones.warning.fg : tokens.accent.fg,
          }}
        >
          <LockOutlined />
          {`/${state.skill.name} ${state.skill.revision}`}
          {stale ? ` · ${head ?? ""} new` : null}
        </Box>
      ) : null}
      {state.attachments?.length ? (
        <Box component="span" title={state.attachments.map((a) => a.name).join(", ")} sx={pill}>
          <AttachFileOutlined />
          {String(state.attachments.length)}
        </Box>
      ) : null}
      {state.references?.map((path) => (
        <Box component="span" key={path} title={path} sx={pill}>
          <AlternateEmailOutlined />
          {path.split("/").at(-1)}
        </Box>
      ))}
    </Box>
  );
}

/** Ghost action with its key, shown on the cursor row only (FOCUS row actions). */
/**
 * Dispatched by the hub for `␣TP`. The Prompt pane (owner of auto-drain)
 * listens, so `␣TP` works whichever companion tab is open (L74).
 */
export const QUEUE_TOGGLE_DRAIN_EVENT = "cowboy:queue-toggle-drain";

function RowAction({
  icon,
  label,
  keys,
  onClick,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  keys: string;
  onClick: () => void;
  tone?: "danger" | "accent" | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      aria-label={`${label} (${keys})`}
      title={`${label} · ${keys}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(3),
        height: uiSize(22),
        px: uiSize(4),
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        color:
          tone === "danger"
            ? tokens.tones.error.fg
            : tone === "accent"
              ? tokens.accent.fg
              : tokens.text.secondary,
        fontSize: UI_TYPE.sm,
        whiteSpace: "nowrap",
        "& svg": { fontSize: uiSize(12.5) },
        "&:hover": { bgcolor: tokens.surface.hover },
        // S-08: drawn 22px, hit area 28px.
        ...uiHitSlop(22, "block"),
      }}
    >
      {/* D-08: keyed chrome is glyph + keycap; the label is the accessible name. */}
      {icon}
      <Keycap keys={keys} size="xs" />
    </ButtonBase>
  );
}

function rowSx(
  tokens: ReturnType<typeof useUiTokens>,
  opts: { cursor: boolean; focused: boolean; editing: boolean; danger: boolean },
) {
  return {
    display: "flex",
    alignItems: "flex-start",
    gap: uiSize(7),
    px: uiSize(7),
    py: uiSize(5),
    minHeight: uiSize(32),
    borderRadius: `${String(UI_RADIUS.control)}px`,
    bgcolor: opts.danger
      ? tokens.tones.error.bg
      : opts.editing
        ? tokens.accent.softBg
        : opts.cursor && opts.focused
          ? tokens.surface.selected
          : "transparent",
    border: `1px solid ${
      opts.danger
        ? tokens.tones.error.border
        : opts.cursor && opts.focused
          ? tokens.border.focusItem
          : "transparent"
    }`,
    cursor: "pointer",
  } as const;
}

// ---------------------------------------------------------------------------
// Queue list
// ---------------------------------------------------------------------------

/**
 * `gg` with Vim `timeoutlen` (1 s): `arm()` on the first `g`; `consume(e)`
 * returns true for the key that follows while armed (the caller jumps on a
 * second `g` and swallows anything else, FOCUS.md continuation rule).
 */
function usePendingG(): { arm: () => void; consume: (e: React.KeyboardEvent) => boolean } {
  const armed = useRef(false);
  const timer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) globalThis.clearTimeout(timer.current);
    },
    [],
  );
  return {
    arm: () => {
      armed.current = true;
      if (timer.current !== null) globalThis.clearTimeout(timer.current);
      timer.current = globalThis.setTimeout(() => {
        armed.current = false;
        timer.current = null;
      }, 1000);
    },
    consume: (e) => {
      if (!armed.current) return false;
      if (e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return false;
      armed.current = false;
      if (timer.current !== null) globalThis.clearTimeout(timer.current);
      timer.current = null;
      return true;
    },
  };
}

export interface DesktopQueueListProps {
  items: readonly PendingPromptItem[];
  scheduled: readonly PendingPromptItem[];
  rowState: (id: string) => QueueRowState;
  editingId: string | null;
  autoDrain: boolean;
  isRunning: boolean;
  targetLabel: string;
  listRef: React.RefObject<HTMLDivElement | null>;
  onToggleAutoDrain: () => void;
  onOpen: (item: PendingPromptItem, mode: "insert" | "normal") => void;
  /** Idle: sends the row now (`⌘↵`). Running: steers it into the turn (`⌘⇧↵`). */
  onSendNow: (item: PendingPromptItem) => void;
  onDeliveryMenu: (item: PendingPromptItem) => void;
  onToggleHold: (item: PendingPromptItem) => void;
  onRetry: (item: PendingPromptItem) => void;
  onReturnToDrafts: (item: PendingPromptItem) => void;
  onRemove: (item: PendingPromptItem) => void;
  onMove: (item: PendingPromptItem, delta: -1 | 1) => void;
  onBack: () => void;
}

/**
 * Queue (`␣Q`): a pure list above the Prompt canvas. `J/K` `gg/G` move;
 * `I` opens the row in the canvas in Insert, `L`/`Enter` in Normal (either
 * holds auto-drain for that row); idle, `⌘↵` sends the row now; while a turn
 * runs `⌘⇧↵` steers it in (L73: Send never steers). `⌥↵` opens delivery;
 * `P` holds/releases, `R` retries a failed row or returns another to Drafts,
 * `Shift-J/K` reorders, `X` removes after a confirm (`X` again confirms);
 * `␣TP` pauses or resumes auto-drain; `Esc`/`H` back to the canvas. A row
 * that is sending takes no actions; a failed row can be retried, edited or
 * removed but not held. Scheduled drafts that fire into this queue are rows
 * too: `I`/`L`/`Enter` open them in the canvas.
 */
export function DesktopQueueList({
  items,
  scheduled,
  rowState,
  editingId,
  autoDrain,
  isRunning,
  targetLabel,
  listRef,
  onToggleAutoDrain,
  onOpen,
  onSendNow,
  onDeliveryMenu,
  onToggleHold,
  onRetry,
  onReturnToDrafts,
  onRemove,
  onMove,
  onBack,
}: DesktopQueueListProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [focused, setFocused] = useState(false);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const pendingG = usePendingG();
  /** Navigable rows: the queue, then the scheduled drafts that fire into it. */
  const rows = [...items, ...scheduled];
  const cursor = rows.find((i) => i.id === cursorId) ?? rows[0];
  const cursorIdx = cursor ? rows.indexOf(cursor) : -1;
  const cursorScheduled = cursor !== undefined && !items.includes(cursor);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-ui-queue-item="${cursor?.id ?? ""}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor?.id, listRef]);

  const held = items.filter((i) => rowState(i.id).status === "held").length;
  const failed = items.filter((i) => rowState(i.id).status === "failed").length;

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    const k = e.key;
    const mod = e.metaKey || e.ctrlKey;
    if (pendingG.consume(e)) {
      if (k === "g") setCursorId(rows[0]?.id ?? null);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const status = cursor && !cursorScheduled ? rowState(cursor.id).status : undefined;
    // A row being sent takes no actions; a scheduled row only opens.
    const live = cursor !== undefined && !cursorScheduled && status !== "sending";
    let handled = true;
    if (mod && k === "Enter") {
      if (e.repeat) {
        // Holding the chord never sends twice.
      } else if (live && cursor && (e.shiftKey ? isRunning : !isRunning)) onSendNow(cursor);
    } else if (e.altKey && k === "Enter" && live && cursor) onDeliveryMenu(cursor);
    else if (mod || e.altKey) handled = false;
    else if (k === "J" && live && cursor) onMove(cursor, 1);
    else if (k === "K" && live && cursor) onMove(cursor, -1);
    else if (k === "j" || k === "ArrowDown")
      setCursorId(rows[Math.min(rows.length - 1, cursorIdx + 1)]?.id ?? null);
    else if (k === "k" || k === "ArrowUp")
      setCursorId(rows[Math.max(0, cursorIdx - 1)]?.id ?? null);
    else if (k === "G") setCursorId(rows.at(-1)?.id ?? null);
    else if (k === "g") pendingG.arm();
    else if ((k === "i" || k === "I") && cursor && (live || cursorScheduled)) onOpen(cursor, "insert");
    else if ((k === "Enter" || k === "l" || k === "L") && cursor && (live || cursorScheduled))
      onOpen(cursor, "normal");
    else if ((k === "p" || k === "P") && live && cursor && status !== "failed") onToggleHold(cursor);
    else if ((k === "r" || k === "R") && live && cursor) {
      if (status === "failed") onRetry(cursor);
      else onReturnToDrafts(cursor);
    } else if ((k === "x" || k === "X") && live && cursor && !e.repeat) {
      // L65: the owner opens the confirm modal; `X` again confirms there.
      onRemove(cursor);
    }
    else if (k === "Escape" || k === "h" || k === "H") onBack();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <Box
      data-ui-queue-list="true"
      data-desktop-region="queue"
      ref={listRef}
      tabIndex={0}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={onKeyDown}
      sx={{
        px: uiSize(6),
        pb: uiSize(6),
        display: "flex",
        flexDirection: "column",
        gap: "1px",
        outline: "none",
        // FOCUS "Prompt workspace sizing": the focused list expands; otherwise
        // it is a short preview so the writing canvas keeps the column.
        maxHeight: focused ? "45vh" : uiSize(150),
        overflowY: "auto",
        "& > *": { flexShrink: 0 },
      }}
    >
      {/* Auto-drain line: the queue-wide state and its key. */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(6),
          minHeight: uiSize(26),
          px: uiSize(4),
        }}
      >
        <Text role="micro" tone={autoDrain ? "muted" : "secondary"} weight={autoDrain ? undefined : 620} truncate sx={{ flex: 1, minWidth: 0 }}>
          {autoDrain
            ? `${isRunning ? "After this turn" : "Draining"} · ${String(items.length)} queued${held ? ` · ${String(held)} held` : ""}${failed ? ` · ${String(failed)} failed` : ""}`
            : `Auto-drain paused · nothing sends`}
        </Text>
        <RowAction
          icon={autoDrain ? <PauseRounded /> : <PlayArrowRounded />}
          label={autoDrain ? "Pause" : "Resume"}
          // Never a bare letter in a pane with a text field (owner): a leader chord.
          keys="␣TP"
          tone={autoDrain ? undefined : "accent"}
          onClick={onToggleAutoDrain}
        />
      </Box>

      {items.length === 0 ? (
        <Box sx={{ px: uiSize(6), py: uiSize(5) }}>
          <Text role="micro" tone="muted">
            {`No queued prompts for ${targetLabel} · ⌥↵ in the editor queues instead of sending`}
          </Text>
        </Box>
      ) : null}

      {items.map((q, idx) => {
        const state = rowState(q.id);
        const status: QueueRowStatus = editingId === q.id ? "editing" : state.status;
        const isCursor = cursor?.id === q.id;
        const showActions = isCursor && focused;
        const firstLive = items.findIndex((i) => rowState(i.id).status === "queued");
        const meta =
          status === "failed"
            ? state.failure ?? "Delivery failed"
            : status === "held"
              ? "Held · auto-drain skips it until released"
              : status === "editing"
                ? "Editing in the canvas · auto-drain held for this row"
                : status === "sending"
                  ? `Sending to ${targetLabel}…`
                  : idx === firstLive && autoDrain
                    ? isRunning
                      ? "Next · after the running turn"
                      : "Next · sending"
                    : "Queued";
        return (
          <Box
            key={q.id}
            data-ui-queue-item={q.id}
            data-desktop-item={q.id}
            onClick={() => {
              setCursorId(q.id);
              listRef.current?.focus();
            }}
            onDoubleClick={() => onOpen(q, "insert")}
            sx={rowSx(tokens, { cursor: isCursor, focused, editing: status === "editing", danger: false })}
          >
            <FirstLineGlyph>
              <QueueStatusGlyph status={status} />
            </FirstLineGlyph>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Text role="caption" as="div" truncate sx={{ fontSize: UI_TYPE.md, lineHeight: 1.45 }}>
                {q.text}
              </Text>
              <Text
                role="micro"
                tone={status === "failed" ? "error" : "muted"}
                as="div"
                truncate={!showActions}
              >
                {meta}
              </Text>
              <RowFacts state={state} />
              {showActions ? (
                <Box
                  data-ui-row-actions=""
                  sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(2), mt: uiSize(4), ml: uiSize(-4) }}
                >
                  {status === "sending" ? null : (
                  <>
                  <RowAction
                    icon={isRunning ? <CallMergeRounded /> : <SendRounded />}
                    label={isRunning ? "Steer" : "Send"}
                    keys={isRunning ? "⌘⇧↵" : "⌘↵"}
                    tone="accent"
                    onClick={() => onSendNow(q)}
                  />
                  <RowAction icon={<SwapVertRounded />} label="Deliver…" keys="⌥↵" onClick={() => onDeliveryMenu(q)} />
                  {status === "failed" ? (
                    <RowAction icon={<RefreshRounded />} label="Retry" keys="R" onClick={() => onRetry(q)} />
                  ) : (
                    <RowAction
                      icon={status === "held" ? <PlayArrowRounded /> : <PauseRounded />}
                      label={status === "held" ? "Release" : "Hold"}
                      keys="P"
                      onClick={() => onToggleHold(q)}
                    />
                  )}
                  {status !== "failed" ? (
                    <RowAction icon={<UndoOutlined />} label="To Drafts" keys="R" onClick={() => onReturnToDrafts(q)} />
                  ) : null}
                  <RowAction icon={<EditOutlined />} label="Edit" keys="I" onClick={() => onOpen(q, "insert")} />
                  <RowAction
                    icon={<DeleteOutlineOutlined />}
                    label="Remove"
                    keys="X"
                    tone="danger"
                    onClick={() => onRemove(q)}
                  />
                  </>
                  )}
                </Box>
              ) : null}
            </Box>
          </Box>
        );
      })}

      {scheduled.length ? (
        <>
          <Box sx={{ px: uiSize(4), pt: uiSize(6), pb: uiSize(2) }}>
            <Text role="overline" tone="muted">
              Fires into this queue
            </Text>
          </Box>
          {scheduled.map((d) => {
            const at = d.wire?.schedule?.fire_at_ms;
            const isCursor = cursor?.id === d.id;
            return (
              <Box
                key={d.id}
                data-ui-queue-item={d.id}
                data-desktop-item={d.id}
                onClick={() => {
                  setCursorId(d.id);
                  listRef.current?.focus();
                }}
                onDoubleClick={() => onOpen(d, "insert")}
                sx={rowSx(tokens, { cursor: isCursor, focused, editing: editingId === d.id, danger: false })}
              >
                <FirstLineGlyph>
                  <QueueStatusGlyph status="scheduled" />
                </FirstLineGlyph>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Text role="caption" as="div" truncate sx={{ fontSize: UI_TYPE.md, lineHeight: 1.45 }}>
                    {d.text}
                  </Text>
                  <Text role="micro" tone="muted" as="div" truncate>
                    {`${at ? utcClock(at) : "Scheduled"} · ${d.wire?.schedule?.delivery === "front" ? "queue first" : "queue last"} · in Drafts`}
                  </Text>
                  {isCursor && focused ? (
                    <Box data-ui-row-actions="" sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(2), mt: uiSize(4), ml: uiSize(-4) }}>
                      <RowAction icon={<EditOutlined />} label="Edit" keys="I" onClick={() => onOpen(d, "insert")} />
                    </Box>
                  ) : null}
                </Box>
              </Box>
            );
          })}
        </>
      ) : null}
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Drafts list
// ---------------------------------------------------------------------------

export interface DesktopDraftListProps {
  items: readonly PendingPromptItem[];
  editingId: string | null;
  listRef: React.RefObject<HTMLDivElement | null>;
  onOpen: (item: PendingPromptItem, mode: "insert" | "normal") => void;
  onEnqueue: (item: PendingPromptItem) => void;
  onSend: (item: PendingPromptItem) => void;
  onSchedule: (item: PendingPromptItem) => void;
  onRemove: (item: PendingPromptItem) => void;
  onNew: () => void;
  onBack: () => void;
}

/**
 * Session Drafts (`␣D`): saved, not queued. `I`/`L` edit in the canvas,
 * `⌘↵` sends (queues while a turn runs, L73), `E` enqueues (bare `Q` is reserved — it can become `⌘Q`), `T` schedules,
 * `X` removes after a confirm (L65; `X` again confirms), `N` starts a new
 * draft; `J/K` `gg/G` move.
 */
export function DesktopDraftList({
  items,
  editingId,
  listRef,
  onOpen,
  onEnqueue,
  onSend,
  onSchedule,
  onRemove,
  onNew,
  onBack,
}: DesktopDraftListProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [focused, setFocused] = useState(false);
  const [cursorId, setCursorId] = useState<string | null>(null);
  const pendingG = usePendingG();
  const cursor = items.find((i) => i.id === cursorId) ?? items[0];
  const cursorIdx = cursor ? items.indexOf(cursor) : -1;

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-ui-draft-item="${cursor?.id ?? ""}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor?.id, listRef]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    const k = e.key;
    const mod = e.metaKey || e.ctrlKey;
    if (pendingG.consume(e)) {
      if (k === "g") setCursorId(items[0]?.id ?? null);
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    let handled = true;
    if (mod && !e.shiftKey && k === "Enter") {
      if (!e.repeat && cursor) onSend(cursor);
    }
    else if (mod || e.altKey) handled = false;
    else if (k === "j" || k === "ArrowDown")
      setCursorId(items[Math.min(items.length - 1, cursorIdx + 1)]?.id ?? null);
    else if (k === "k" || k === "ArrowUp") setCursorId(items[Math.max(0, cursorIdx - 1)]?.id ?? null);
    else if (k === "G") setCursorId(items.at(-1)?.id ?? null);
    else if (k === "g") pendingG.arm();
    else if ((k === "i" || k === "I") && cursor) onOpen(cursor, "insert");
    else if ((k === "Enter" || k === "l" || k === "L") && cursor) onOpen(cursor, "normal");
    else if ((k === "e" || k === "E") && cursor) onEnqueue(cursor);
    else if ((k === "t" || k === "T") && cursor) onSchedule(cursor);
    else if ((k === "x" || k === "X") && cursor && !e.repeat) onRemove(cursor);
    else if (k === "n" || k === "N") onNew();
    else if (k === "Escape" || k === "h" || k === "H") onBack();
    else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <Box
      data-ui-draft-list="true"
      data-desktop-region="drafts"
      ref={listRef}
      tabIndex={0}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={onKeyDown}
      sx={{
        px: uiSize(6),
        pb: uiSize(6),
        display: "flex",
        flexDirection: "column",
        gap: "1px",
        outline: "none",
        // FOCUS "Prompt workspace sizing": the focused list expands; otherwise
        // it is a short preview so the writing canvas keeps the column.
        maxHeight: focused ? "45vh" : uiSize(150),
        overflowY: "auto",
        "& > *": { flexShrink: 0 },
      }}
    >
      {items.length === 0 ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), px: uiSize(6), py: uiSize(5) }}>
          <Text role="micro" tone="muted" sx={{ flex: 1 }}>
            No drafts · ⌘S in the editor saves one
          </Text>
          {/* C-06: `N` is a list key; its cap is live only while the list has focus. */}
          <KeyScope focused={focused}>
            <RowAction icon={<PlaylistAddRounded />} label="New draft" keys="N" onClick={onNew} />
          </KeyScope>
        </Box>
      ) : null}
      {items.map((d) => {
        const isCursor = cursor?.id === d.id;
        const showActions = isCursor && focused;
        const at = d.wire?.schedule?.fire_at_ms;
        return (
          <Box
            key={d.id}
            data-ui-draft-item={d.id}
            data-desktop-item={d.id}
            onClick={() => {
              setCursorId(d.id);
              listRef.current?.focus();
            }}
            onDoubleClick={() => onOpen(d, "insert")}
            sx={rowSx(tokens, { cursor: isCursor, focused, editing: editingId === d.id, danger: false })}
          >
            <FirstLineGlyph>
              {at ? (
                <QueueStatusGlyph status="scheduled" />
              ) : editingId === d.id ? (
                <EditOutlined sx={{ fontSize: uiSize(13.5), color: tokens.accent.fg }} />
              ) : (
                <Box component="span" sx={{ width: uiSize(13.5) }} />
              )}
            </FirstLineGlyph>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Text role="caption" as="div" truncate sx={{ fontSize: UI_TYPE.md, lineHeight: 1.45 }}>
                {d.text}
              </Text>
              <Text role="micro" tone="muted" as="div" truncate>
                {at ? `Fires ${utcClock(at)} · ${d.wire?.schedule?.delivery === "front" ? "queue first" : "queue last"}` : d.meta}
              </Text>
              {showActions ? (
                <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(2), mt: uiSize(4), ml: uiSize(-4) }}>
                  <RowAction icon={<SendRounded />} label="Send" keys="⌘↵" tone="accent" onClick={() => onSend(d)} />
                  <RowAction icon={<PlaylistAddRounded />} label="Queue" keys="E" onClick={() => onEnqueue(d)} />
                  <RowAction icon={<ScheduleOutlined />} label={at ? "Reschedule" : "Schedule"} keys="T" onClick={() => onSchedule(d)} />
                  <RowAction icon={<EditOutlined />} label="Edit" keys="I" onClick={() => onOpen(d, "insert")} />
                  <RowAction icon={<DeleteOutlineOutlined />} label="Remove" keys="X" tone="danger" onClick={() => onRemove(d)} />
                </Box>
              ) : null}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
