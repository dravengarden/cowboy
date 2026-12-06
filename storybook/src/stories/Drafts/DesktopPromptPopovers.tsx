import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CheckRounded,
  CleaningServicesOutlined,
  CompressRounded,
  ErrorOutlineRounded,
  InfoOutlined,
} from "@mui/icons-material";
import {
  Keycap,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import { CacheImpactMark, type CacheImpactState } from "@cowboy/web/ui";
import type { Delivery } from "@cowboy/web/protocol";
import {
  cacheFactsLine,
  SCHEDULE_PRESETS,
  parseScheduleInput,
  utcClock,
} from "./desktopPromptFixtures";
import { PopoverHeader, PopoverLegend, PromptPopover } from "./DesktopPromptControls";

// ---------------------------------------------------------------------------
// Schedule (␣H)
// ---------------------------------------------------------------------------

export interface SchedulePopoverProps {
  /** What gets scheduled: the new prompt or a named draft. */
  subject: string;
  targetLabel: string;
  initialFireAt?: number | undefined;
  onConfirm: (fireAtMs: number, delivery: Delivery) => void;
  onClose: () => void;
}

/**
 * Schedule a prompt as a draft that fires into the queue. `1`–`4` pick a
 * preset, `J/K` move, `I` or `/` types a time (`14:30`, `+2h`), `F` flips
 * queue first / last, `Enter` schedules, `Esc` leaves the field, then closes.
 */
export function SchedulePopover({
  subject,
  targetLabel,
  initialFireAt,
  onConfirm,
  onClose,
}: SchedulePopoverProps): React.JSX.Element {
  const tokens = useUiTokens();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const [cursor, setCursor] = useState(1);
  const [custom, setCustom] = useState("");
  const [delivery, setDelivery] = useState<Delivery>("back");
  const customAt = parseScheduleInput(custom);
  const usingCustom = cursor === SCHEDULE_PRESETS.length;
  const fireAt = usingCustom ? customAt : SCHEDULE_PRESETS[cursor]?.fireAtMs ?? null;

  useEffect(() => shellRef.current?.focus(), []);

  const confirm = () => {
    if (fireAt !== null) onConfirm(fireAt, delivery);
  };

  return (
    <PromptPopover
      anchor={{ left: 8, bottom: 6 }}
      width={340}
      popoverRef={shellRef}
      label="Schedule"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const k = e.key;
        const inField = e.target === fieldRef.current;
        let handled = true;
        if (inField) {
          if (k === "Escape") shellRef.current?.focus();
          else if (k === "Enter") confirm();
          else handled = false;
        } else if (k === "Escape") onClose();
        else if (k === "Enter" || ((e.metaKey || e.ctrlKey) && k === "Enter")) confirm();
        else if (k === "j" || k === "ArrowDown") setCursor((c) => Math.min(SCHEDULE_PRESETS.length, c + 1));
        else if (k === "k" || k === "ArrowUp") setCursor((c) => Math.max(0, c - 1));
        else if (k >= "1" && k <= String(SCHEDULE_PRESETS.length)) setCursor(Number(k) - 1);
        else if (k === "i" || k === "I" || k === "/") {
          setCursor(SCHEDULE_PRESETS.length);
          fieldRef.current?.focus();
        } else if (k === "f" || k === "F") setDelivery((d) => (d === "back" ? "front" : "back"));
        else handled = false;
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <PopoverHeader title={`Schedule → ${targetLabel} · UTC`} chord="␣H" onClose={onClose} subject="Schedule" />
      <Box sx={{ px: uiSize(10), pt: uiSize(8) }}>
        <Text role="micro" tone="muted" as="div" truncate>
          {subject}
        </Text>
        {initialFireAt ? (
          <Text role="micro" tone="warning" as="div">{`Currently fires ${utcClock(initialFireAt)} — the timer is protected while you edit`}</Text>
        ) : null}
      </Box>
      <Box role="listbox" aria-label="When" sx={{ p: uiSize(4), display: "flex", flexDirection: "column", gap: "1px" }}>
        {SCHEDULE_PRESETS.map((preset, idx) => (
          <ChoiceRow
            key={preset.key}
            selected={cursor === idx}
            keys={preset.key}
            title={preset.label}
            reading={utcClock(preset.fireAtMs).replace(" UTC", "")}
            onClick={() => setCursor(idx)}
          />
        ))}
        <Box
          onClick={() => {
            setCursor(SCHEDULE_PRESETS.length);
            fieldRef.current?.focus();
          }}
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(8),
            minHeight: uiSize(32),
            px: uiSize(8),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor: usingCustom ? tokens.surface.selected : "transparent",
            boxShadow: usingCustom ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
          }}
        >
          <Box
            component="input"
            ref={fieldRef}
            value={custom}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCustom(e.target.value)}
            onFocus={() => setCursor(SCHEDULE_PRESETS.length)}
            placeholder="14:30 · +2h · +45m"
            aria-label="Custom time"
            sx={{
              flex: 1,
              minWidth: 0,
              height: uiSize(22),
              px: uiSize(6),
              border: `1px solid ${tokens.border.subtle}`,
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.surface.panel,
              color: tokens.text.primary,
              fontFamily: UI_FONT_FAMILY.mono,
              fontSize: UI_TYPE.md,
              outline: "none",
            }}
          />
          <Text role="mono" tone={custom && customAt === null ? "error" : "muted"} sx={{ fontSize: UI_TYPE.sm }}>
            {custom ? (customAt === null ? "?" : utcClock(customAt)) : ""}
          </Text>
          <Keycap keys="I" size="xs" state={usingCustom ? "active" : "available"} />
        </Box>
      </Box>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(6),
          px: uiSize(10),
          py: uiSize(6),
          borderTop: `1px solid ${tokens.border.subtle}`,
          flexWrap: "wrap",
        }}
      >
        <Text role="micro" tone="muted" sx={{ flex: 1, minWidth: uiSize(140) }}>
          {delivery === "back"
            ? "Fires as queue last — after everything waiting"
            : "Fires as queue first — before other queued prompts"}
        </Text>
        <ButtonBase
          onClick={() => setDelivery((d) => (d === "back" ? "front" : "back"))}
          aria-label="Toggle queue first / last (F)"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(22),
            px: uiSize(6),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            border: `1px solid ${tokens.border.subtle}`,
            fontSize: UI_TYPE.sm,
            color: tokens.text.secondary,
          }}
        >
          {delivery === "back" ? "Last" : "First"}
          <Keycap keys="F" size="xs" />
        </ButtonBase>
        <ButtonBase
          disabled={fireAt === null}
          onClick={confirm}
          aria-label="Schedule (Enter)"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(22),
            px: uiSize(7),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            bgcolor: tokens.accent.main,
            color: tokens.accent.contrastText,
            fontSize: UI_TYPE.sm,
            fontWeight: 650,
            opacity: fireAt === null ? 0.5 : 1,
          }}
        >
          {fireAt !== null ? `Schedule ${utcClock(fireAt).replace(" UTC", "")}` : "Schedule"}
          <Keycap keys="↵" size="xs" surface="onSolid" />
        </ButtonBase>
      </Box>
      <PopoverLegend
        hints={[
          ["1–4", "Preset"],
          ["J K", "Move"],
          ["I", "Type a time"],
          ["F", "First / last"],
          ["↵", "Schedule"],
        ]}
      />
    </PromptPopover>
  );
}

function ChoiceRow({
  selected,
  keys,
  title,
  reading,
  onClick,
}: {
  selected: boolean;
  keys: string;
  title: string;
  reading: string;
  onClick: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      role="option"
      aria-selected={selected}
      onClick={onClick}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        minHeight: uiSize(32),
        px: uiSize(8),
        textAlign: "left",
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: selected ? tokens.surface.selected : "transparent",
        boxShadow: selected ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
      }}
    >
      <Box sx={{ width: uiSize(13.5), display: "inline-flex", color: tokens.accent.main }}>
        {selected ? <CheckRounded sx={{ fontSize: uiSize(13.5) }} /> : null}
      </Box>
      <Text role="caption" sx={{ flex: 1, minWidth: 0, fontSize: UI_TYPE.md }} truncate>
        {title}
      </Text>
      <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.sm }}>
        {reading}
      </Text>
      <Keycap keys={keys} size="xs" state={selected ? "active" : "available"} />
    </ButtonBase>
  );
}

// ---------------------------------------------------------------------------
// Compact / Clear confirmation
// ---------------------------------------------------------------------------

export interface SessionActionConfirmProps {
  action: "compact" | "clear";
  targetLabel: string;
  /** Resolved provider command for compact (`/compact`, `/summarize`). */
  command?: string | undefined;
  contextPct: number;
  contextTokens: number;
  contextSize: number;
  queued: number;
  drafts: number;
  isRunning: boolean;
  /** L56: both actions rebuild the prompt cache; the confirm carries its facts. */
  cache: CacheImpactState;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The two session actions confirm in place, above the delivery row, with
 * their consequences and prompt-cache facts (L56) spelled out. `⌘↵` confirms,
 * `Esc` closes (the one `CloseAction`, L57).
 * Wording follows `agentCommands.ts` (Compact is an agent turn; Clear is a
 * Cowboy reset that cannot be undone).
 */
export function SessionActionConfirm({
  action,
  targetLabel,
  command,
  contextPct,
  contextTokens,
  contextSize,
  queued,
  drafts,
  isRunning,
  cache,
  onConfirm,
  onCancel,
}: SessionActionConfirmProps): React.JSX.Element {
  const tokens = useUiTokens();
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => ref.current?.focus(), []);
  const k = (n: number) => `${String(Math.round(n / 1000))}k`;
  const clear = action === "clear";
  const consequences: { tone: "info" | "error"; text: string }[] = clear
    ? [
        { tone: "info", text: `Drops ${k(contextTokens)} tokens of conversation; ${targetLabel} answers from a fresh context` },
        { tone: "info", text: `Kept: run configuration, worktree, Queue (${String(queued)}) and Drafts (${String(drafts)})` },
        ...(isRunning ? [{ tone: "info" as const, text: "Stops the running turn first" }] : []),
        { tone: "error", text: "This can't be undone" },
      ]
    : [
        {
          tone: "info",
          text: `Sends ${command ?? "/compact"} — ${String(contextPct)}% (${k(contextTokens)} / ${k(contextSize)}) condenses to a summary, est. ~${String(Math.max(8, Math.round(contextPct * 0.36)))}%`,
        },
        {
          tone: "info",
          text: isRunning
            ? "Runs as the next turn, after the running turn (ahead of the Queue)"
            : "Runs now as a turn; the transcript keeps the full history above the summary",
        },
      ];
  return (
    <PromptPopover
      anchor={{ left: 8, bottom: 6 }}
      width={360}
      popoverRef={ref}
      tone={clear ? "error" : "warning"}
      label={clear ? "Clear conversation" : "Compact conversation"}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") onCancel();
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onConfirm();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <PopoverHeader
        title={
          <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6) }}>
            {clear ? (
              <CleaningServicesOutlined sx={{ fontSize: uiSize(13.5), color: tokens.tones.error.fg }} />
            ) : (
              <CompressRounded sx={{ fontSize: uiSize(13.5), color: tokens.tones.warning.fg }} />
            )}
            {clear ? `Clear ${targetLabel}?` : `Compact ${targetLabel}?`}
          </Box>
        }
        onClose={onCancel}
        subject={clear ? "Clear confirmation" : "Compact confirmation"}
      />
      <Box sx={{ px: uiSize(10), py: uiSize(8), display: "flex", flexDirection: "column", gap: uiSize(6) }}>
        <Text role="caption" tone="secondary" as="div">
          {clear
            ? "Clear this conversation and use a fresh context for your next message. Your settings and workspace are kept."
            : "Summarise the conversation so far into a shorter context. The agent keeps working, with the condensed history in place of the full transcript."}
        </Text>
        <Box
          data-ui-cache-facts=""
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            px: uiSize(8),
            py: uiSize(5),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor: cache.state === "cold" ? tokens.surface.subtle : tokens.tones.warning.bg,
            border: `1px solid ${cache.state === "cold" ? tokens.border.subtle : tokens.tones.warning.border}`,
          }}
        >
          <CacheImpactMark label="Rebuilds the prompt cache" />
          <Text role="micro" tone="secondary" sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
            {cache.state === "cold" ? cacheFactsLine(cache) : `Next turn re-sends without cache · ${cacheFactsLine(cache)}`}
          </Text>
        </Box>
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: uiSize(4),
            p: uiSize(8),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            bgcolor: tokens.surface.subtle,
            border: `1px solid ${tokens.border.subtle}`,
          }}
        >
          {consequences.map((c) => (
            <Box key={c.text} sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(6) }}>
              <Box sx={{ display: "inline-flex", alignItems: "center", height: `calc(${UI_TYPE.sm} * 1.5)` }}>
                {c.tone === "error" ? (
                  <ErrorOutlineRounded sx={{ fontSize: uiSize(11.5), color: tokens.tones.error.fg }} />
                ) : (
                  <InfoOutlined sx={{ fontSize: uiSize(11.5), color: tokens.text.muted }} />
                )}
              </Box>
              <Text role="micro" tone={c.tone === "error" ? "error" : "secondary"} weight={c.tone === "error" ? 650 : undefined}>
                {c.text}
              </Text>
            </Box>
          ))}
        </Box>
        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6), flexWrap: "wrap" }}>
          <ButtonBase
            onClick={onConfirm}
            data-ui-confirm={action}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(4),
              height: uiSize(24),
              px: uiSize(7),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              bgcolor: clear ? tokens.tones.error.solid : tokens.accent.main,
              color: clear ? tokens.tones.error.solidText : tokens.accent.contrastText,
              fontSize: UI_TYPE.sm,
              fontWeight: 650,
            }}
          >
            {clear ? "Clear" : "Compact"}
            <Keycap keys="⌘↵" size="xs" surface="onSolid" />
          </ButtonBase>
        </Box>
      </Box>
    </PromptPopover>
  );
}
