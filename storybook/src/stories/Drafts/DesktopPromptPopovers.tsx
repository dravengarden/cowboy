import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CheckRounded,
  CleaningServicesOutlined,
  CompressRounded,
  ErrorOutlineRounded,
  InfoOutlined,
  RemoveCircleOutlineRounded,
  StopCircleOutlined,
} from "@mui/icons-material";
import {
  Action,
  Keycap,
  ModalLayer,
  Overlay,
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
      onDismiss={onClose}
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
 * L65: interrupting or destructive Prompt actions always confirm in the shared
 * confirm modal (`Overlay intent="confirm"`), clicked or keyed. The body says
 * what stops, what is lost and what keeps running. `⌘↵` confirms, pressing
 * the opening chord again confirms (`⌘.` `⌘.`), `Esc` cancels.
 */
export interface PromptInterruptConfirmProps {
  title: string;
  subtitle?: string | undefined;
  icon: React.ReactNode;
  tone: "danger" | "warning";
  summary?: string | undefined;
  stops?: readonly string[] | undefined;
  lost?: readonly string[] | undefined;
  keeps?: readonly string[] | undefined;
  /** L56: actions that rebuild the prompt cache carry its facts. */
  cache?: CacheImpactState | undefined;
  confirmLabel: string;
  /** The chord that opened the confirm; pressing it again confirms. */
  repeat?: { keys: string; match: (e: KeyboardEvent) => boolean } | undefined;
  /** Optional safer alternative (e.g. fork instead of reload), `⇧↵`. */
  alternative?: { label: string; run: () => void } | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}

const isMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;

/** Repeat-chord matchers for the Prompt's interrupting actions. */
export const REPEAT_CHORD = {
  stop: { keys: "⌘.", match: (e: KeyboardEvent) => isMod(e) && !e.shiftKey && e.key === "." },
  compact: {
    keys: "⌘⇧.",
    match: (e: KeyboardEvent) => isMod(e) && e.shiftKey && (e.key === "." || e.key === ">"),
  },
  clear: { keys: "⌘⇧L", match: (e: KeyboardEvent) => isMod(e) && e.shiftKey && e.key.toLowerCase() === "l" },
  remove: { keys: "X", match: (e: KeyboardEvent) => !isMod(e) && e.key.toLowerCase() === "x" },
  discard: { keys: "ZQ", match: (e: KeyboardEvent) => !isMod(e) && e.key === "Q" },
  reload: { keys: "␣TL", match: () => false },
} as const;

/**
 * Confirm keys, captured on `window` so the confirm owns them before the
 * Prompt or the cockpit: `⌘↵` confirms, the repeat chord confirms, `⇧↵` runs
 * the alternative, `Esc` cancels.
 */
export function useConfirmKeys(handlers: {
  onConfirm: () => void;
  onCancel: () => void;
  repeat?: { match: (e: KeyboardEvent) => boolean } | undefined;
  alternative?: (() => void) | undefined;
}): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const cur = latest.current;
      let run: (() => void) | undefined;
      if (e.key === "Escape") run = cur.onCancel;
      else if (e.key === "Enter" && isMod(e)) run = cur.onConfirm;
      else if (e.key === "Enter" && e.shiftKey && cur.alternative) run = cur.alternative;
      else if (cur.repeat?.match(e)) run = cur.onConfirm;
      if (!run) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      run();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}

/**
 * L8: confirms are centred on the window, not the pane that opened them. The
 * shell is exactly the window, so a fixed layer hosts the shared `ModalLayer`.
 */
export function PromptConfirmLayer({
  onDismiss,
  children,
}: {
  onDismiss: () => void;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Box data-ui-confirm-layer="" sx={{ position: "fixed", inset: 0, zIndex: 50 }}>
      <ModalLayer zIndex={50} onDismiss={onDismiss}>
        {children}
      </ModalLayer>
    </Box>
  );
}

export function PromptInterruptConfirm({
  title,
  subtitle,
  icon,
  tone,
  summary,
  stops = [],
  lost = [],
  keeps = [],
  cache,
  confirmLabel,
  repeat,
  alternative,
  onConfirm,
  onCancel,
}: PromptInterruptConfirmProps): React.JSX.Element {
  const tokens = useUiTokens();
  useConfirmKeys({ onConfirm, onCancel, repeat, alternative: alternative?.run });
  const sections: { id: string; label: string; items: readonly string[]; glyph: React.ReactNode; tone: "error" | "secondary" }[] = [
    { id: "stops", label: "Stops", items: stops, glyph: <StopCircleOutlined />, tone: "error" },
    { id: "lost", label: "Lost", items: lost, glyph: <RemoveCircleOutlineRounded />, tone: "error" },
    { id: "keeps", label: "Keeps running / kept", items: keeps, glyph: <CheckRounded />, tone: "secondary" },
  ];
  return (
    <PromptConfirmLayer onDismiss={onCancel}>
    <Overlay
      intent="confirm"
      surface="desktop"
      size="compact"
      title={title}
      subtitle={subtitle}
      onClose={onCancel}
      shortcuts={[
        { keys: "⌘↵", label: confirmLabel },
        ...(repeat && repeat.keys !== "␣TL" ? [{ keys: repeat.keys, label: "Again to confirm" }] : []),
        ...(alternative ? [{ keys: "⇧↵", label: alternative.label }] : []),
        { keys: "Esc", label: "Cancel" },
      ]}
      footer={
        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6), flexWrap: "wrap" }}>
          <Action variant="secondary" shortcut="Esc" onClick={onCancel}>
            Cancel
          </Action>
          {alternative ? (
            <Action variant="secondary" shortcut="⇧↵" onClick={alternative.run}>
              {alternative.label}
            </Action>
          ) : null}
          <Action variant={tone === "danger" ? "danger" : "primary"} shortcut="⌘↵" onClick={onConfirm}>
            {confirmLabel}
          </Action>
        </Box>
      }
    >
      <Box data-ui-interrupt-confirm="" sx={{ display: "flex", flexDirection: "column", gap: uiSize(10), minWidth: 0 }}>
        {summary ? (
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(8) }}>
            <Box
              sx={{
                display: "inline-flex",
                alignItems: "center",
                height: `calc(${UI_TYPE.base} * 1.48)`,
                color: tone === "danger" ? tokens.tones.error.fg : tokens.tones.warning.fg,
                "& svg": { fontSize: uiSize(15) },
              }}
            >
              {icon}
            </Box>
            <Text role="body" tone="secondary">
              {summary}
            </Text>
          </Box>
        ) : null}
        {cache ? (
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
        ) : null}
        {sections
          .filter((sec) => sec.items.length > 0)
          .map((sec) => (
            <Box key={sec.id} data-ui-confirm-section={sec.id} sx={{ display: "flex", flexDirection: "column", gap: uiSize(4) }}>
              <Text role="overline" tone="muted">
                {sec.label}
              </Text>
              {sec.items.map((item) => (
                <Box key={item} sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(6) }}>
                  <Box
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      height: `calc(${UI_TYPE.md} * 1.38)`,
                      color: sec.id === "keeps" ? tokens.tones.success.fg : tokens.tones.error.fg,
                      "& svg": { fontSize: uiSize(12.5) },
                    }}
                  >
                    {sec.glyph}
                  </Box>
                  <Text role="caption" tone={sec.id === "keeps" ? "secondary" : "primary"}>
                    {item}
                  </Text>
                </Box>
              ))}
            </Box>
          ))}
      </Box>
    </Overlay>
    </PromptConfirmLayer>
  );
}

/**
 * Compact / Clear in the shared interrupt confirm, with their consequences and
 * prompt-cache facts (L56). Wording follows `agentCommands.ts` (Compact is an
 * agent turn; Clear is a Cowboy reset that cannot be undone).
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
  const k = (n: number) => `${String(Math.round(n / 1000))}k`;
  if (action === "clear") {
    return (
      <PromptInterruptConfirm
        title={`Clear ${targetLabel}?`}
        subtitle="Cowboy reset · cannot be undone"
        icon={<CleaningServicesOutlined />}
        tone="danger"
        summary="Clear this conversation and use a fresh context for your next message. Your settings and workspace are kept."
        stops={isRunning ? ["The running turn (stopped first)"] : []}
        lost={[`${k(contextTokens)} tokens of conversation context — ${targetLabel} answers from a fresh context`, "The warm prompt cache"]}
        keeps={["Run configuration and worktree", `Queue (${String(queued)}) and Drafts (${String(drafts)})`, "Background agents and forks"]}
        cache={cache}
        confirmLabel="Clear"
        repeat={REPEAT_CHORD.clear}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );
  }
  return (
    <PromptInterruptConfirm
      title={`Compact ${targetLabel}?`}
      subtitle={`Sends ${command ?? "/compact"} as an agent turn`}
      icon={<CompressRounded />}
      tone="warning"
      summary={`Summarise the conversation so far: ${String(contextPct)}% (${k(contextTokens)} / ${k(contextSize)}) condenses to about ${String(Math.max(8, Math.round(contextPct * 0.36)))}%.`}
      lost={["Verbatim history in the model's context (replaced by the summary)", "The warm prompt cache"]}
      keeps={[
        isRunning ? "The running turn — compact runs after it, ahead of the Queue" : "The transcript keeps the full history above the summary",
        `Queue (${String(queued)}) and Drafts (${String(drafts)})`,
      ]}
      cache={cache}
      confirmLabel="Compact"
      repeat={REPEAT_CHORD.compact}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
