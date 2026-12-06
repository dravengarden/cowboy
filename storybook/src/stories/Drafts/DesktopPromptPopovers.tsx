import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { isBareModifierKey, layerAbove, usePendingG } from "./desktopFormRows";
import { imeOwnsKey, isBrowserChord } from "./desktopKeyOwnership";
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
  CacheImpactConfirm,
  KeyClaim,
  KeyScope,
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
import { CacheImpactMark, type CacheImpactChange, type CacheImpactState } from "@cowboy/web/ui";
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
 * preset, `J/K` move, `gg`/`G` first / last, `I` or `/` types a time
 * (`14:30`, `+2h`), `F` flips queue first / last, `Enter` schedules, `Esc`
 * leaves the field (the field claims `Esc` while it has focus), then closes.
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
  const [fieldFocused, setFieldFocused] = useState(false);
  const pendingG = usePendingG();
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
        if (isBareModifierKey(k)) return;
        const inField = e.target === fieldRef.current;
        const prevG = pendingG.take();
        let handled = true;
        if (inField) {
          if (k === "Escape") shellRef.current?.focus();
          else if (k === "Enter" && !e.repeat) confirm();
          else handled = false;
        } else if (prevG && !e.metaKey && !e.ctrlKey && !e.altKey) {
          if (k === "g") setCursor(0);
        } else if (k === "Escape") onClose();
        else if (k === "Enter") {
          if (!e.repeat) confirm();
        } else if (k === "G") setCursor(SCHEDULE_PRESETS.length);
        else if (k === "g" && !e.metaKey && !e.ctrlKey && !e.altKey) pendingG.arm();
        else if (e.metaKey || e.ctrlKey || e.altKey) handled = false;
        // K-09: `H` / `←` steps back out of the popover, like `Esc`.
        else if (k === "h" || k === "ArrowLeft") onClose();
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
      {/* L70: preset / F caps are bare keys; they go inactive while the time field types. */}
      <KeyScope focused={!fieldFocused}>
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
        <KeyClaim keys={["Esc"]} active={fieldFocused}>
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
            onFocus={() => {
              setCursor(SCHEDULE_PRESETS.length);
              setFieldFocused(true);
            }}
            onBlur={() => setFieldFocused(false)}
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
          <Keycap keys="I" size="xs" state={fieldFocused ? "inactive" : usingCustom ? "active" : "available"} />
        </Box>
        </KeyClaim>
      </Box>
      </KeyScope>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(6),
          px: uiSize(10),
          py: uiSize(6),
          borderTop: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <Text role="micro" tone="muted" truncate sx={{ flex: 1, minWidth: 0 }}>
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
          <Keycap keys="F" size="xs" state={fieldFocused ? "inactive" : "available"} />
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
      <Box sx={{ width: uiSize(13.5), display: "inline-flex", color: tokens.accent.fg }}>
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
  repeat?: RepeatChord | undefined;
  /** Optional safer alternative (e.g. fork instead of reload), `⇧↵`. */
  alternative?: { label: string; run: () => void } | undefined;
  onConfirm: () => void;
  onCancel: () => void;
}

const isMod = (e: KeyboardEvent) => e.metaKey || e.ctrlKey;

/**
 * The chord that opened an interrupt confirm; pressing it again confirms
 * (L65). A one-stroke chord uses `match`; a two-stroke Vim sequence (`ZQ`)
 * uses `sequence`, so a lone `Q` (or `⇧Q`) never confirms.
 */
export interface RepeatChord {
  keys: string;
  match?: ((e: KeyboardEvent) => boolean) | undefined;
  sequence?: readonly [string, string] | undefined;
}

/** Repeat-chord matchers for the Prompt's interrupting actions. */
export const REPEAT_CHORD = {
  stop: { keys: "⌘.", match: (e: KeyboardEvent) => isMod(e) && !e.shiftKey && !e.altKey && e.key === "." },
  compact: {
    keys: "⌘⇧.",
    match: (e: KeyboardEvent) => isMod(e) && e.shiftKey && (e.key === "." || e.key === ">"),
  },
  clear: { keys: "⌘⇧L", match: (e: KeyboardEvent) => isMod(e) && e.shiftKey && e.key.toLowerCase() === "l" },
  remove: { keys: "X", match: (e: KeyboardEvent) => !isMod(e) && !e.altKey && e.key.toLowerCase() === "x" },
  discard: { keys: "ZQ", sequence: ["Z", "Q"] },
  reload: { keys: "␣TL" },
} as const satisfies Record<string, RepeatChord>;

/**
 * Confirm keys, captured on `window` so the confirm owns them before the
 * Prompt or the cockpit: `⌘↵` confirms, the repeat chord confirms, `⇧↵` runs
 * the alternative, `Esc` cancels. Plain `Enter` never confirms (FOCUS.md
 * "a confirmation must never also accept plain Enter"), OS key repeat never
 * confirms (holding `⌘.` or `X` must not run the action), and every other key
 * is consumed while the confirm is open so nothing leaks to the panes behind
 * it — only `Tab` (focus inside the modal) and browser chords pass.
 */
export function useConfirmKeys(handlers: {
  onConfirm: () => void;
  onCancel: () => void;
  repeat?: RepeatChord | undefined;
  alternative?: (() => void) | undefined;
}): React.RefObject<HTMLDivElement | null> {
  const latest = useRef(handlers);
  latest.current = handlers;
  /** The confirm's layer root (`PromptConfirmLayer`), for key ownership. */
  const layerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    /** First stroke of a two-stroke repeat sequence (`Z` of `ZQ`). */
    let pending: string | null = null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || imeOwnsKey(e)) return;
      // L82: a layer stacked above the confirm (opened after it) owns the keys.
      if (layerAbove(layerRef.current, "subtree")) return;
      // R2-07: modifiers alone never reset the `Z`→`Q` sequence.
      if (isBareModifierKey(e.key)) return;
      // R3-06 / L82: browser / OS chords (shared `isBrowserChord`: copy, undo,
      // reload, zoom, ⌘1…9, find, print, DevTools…) pass straight through —
      // checked before anything is stopped or prevented.
      if (isBrowserChord(e)) return;
      const cur = latest.current;
      const seq = cur.repeat?.sequence;
      const prev = pending;
      pending = null;
      let run: (() => void) | undefined;
      if (!e.repeat) {
        if (e.key === "Escape") run = cur.onCancel;
        else if (e.key === "Enter" && isMod(e) && !e.shiftKey && !e.altKey) run = cur.onConfirm;
        else if (e.key === "Enter" && e.shiftKey && !isMod(e) && !e.altKey && cur.alternative)
          run = cur.alternative;
        else if (seq && !isMod(e) && !e.altKey) {
          if (prev === seq[0] && e.key === seq[1]) run = cur.onConfirm;
          else if (e.key === seq[0]) pending = e.key;
        } else if (cur.repeat?.match?.(e)) run = cur.onConfirm;
      }
      if (e.key === "Tab" && !isMod(e) && !e.altKey) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      run?.();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  return layerRef;
}

/**
 * L8: confirms are centred on the window, not the pane that opened them. The
 * shell is exactly the window, so a fixed layer hosts the shared `ModalLayer`.
 * L74: the confirm claims its keys, so `Esc` / `⌘↵` / `⇧↵` caps behind it
 * (the workspace modal, the Prompt) render inactive while it is open.
 */
export function PromptConfirmLayer({
  onDismiss,
  zIndex = 50,
  layerRef,
  children,
}: {
  onDismiss: () => void;
  zIndex?: number | undefined;
  /** From `useConfirmKeys`: the confirm's keys yield to layers stacked above it. */
  layerRef?: React.Ref<HTMLDivElement> | undefined;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <Box ref={layerRef} data-ui-confirm-layer="" sx={{ position: "fixed", inset: 0, zIndex }}>
      <KeyClaim keys={["Esc", "⌘↵", "⇧↵", "↵"]} active>
        <ModalLayer zIndex={zIndex} onDismiss={onDismiss}>
          {children}
        </ModalLayer>
      </KeyClaim>
    </Box>
  );
}

/**
 * The one L56 `CacheImpactConfirm` in its own modal layer with the L65
 * keyboard path (`⌘↵` apply, `⇧↵` fork, `Esc` / backdrop cancel). Keys are
 * captured before any pane or workspace modal behind it.
 */
export function CacheConfirmModal({
  sessionLabel,
  cache,
  changes,
  onApply,
  onFork,
  onCancel,
}: {
  sessionLabel: string;
  cache: CacheImpactState;
  changes: readonly CacheImpactChange[];
  onApply: () => void;
  onFork?: (() => void) | undefined;
  onCancel: () => void;
}): React.JSX.Element {
  const layerRef = useConfirmKeys({ onConfirm: onApply, onCancel, alternative: onFork });
  return (
    <PromptConfirmLayer onDismiss={onCancel} zIndex={60} layerRef={layerRef}>
      <CacheImpactConfirm
        sessionLabel={sessionLabel}
        cache={cache}
        changes={changes}
        onApply={onApply}
        onFork={onFork}
        onCancel={onCancel}
      />
    </PromptConfirmLayer>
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
  const layerRef = useConfirmKeys({ onConfirm, onCancel, repeat, alternative: alternative?.run });
  const sections: { id: string; label: string; items: readonly string[]; glyph: React.ReactNode; tone: "error" | "secondary" }[] = [
    { id: "stops", label: "Stops", items: stops, glyph: <StopCircleOutlined />, tone: "error" },
    { id: "lost", label: "Lost", items: lost, glyph: <RemoveCircleOutlineRounded />, tone: "error" },
    { id: "keeps", label: "Keeps running / kept", items: keeps, glyph: <CheckRounded />, tone: "secondary" },
  ];
  return (
    <PromptConfirmLayer onDismiss={onCancel} layerRef={layerRef}>
    <Overlay
      intent="confirm"
      surface="desktop"
      size="compact"
      title={title}
      subtitle={subtitle}
      onClose={onCancel}
      shortcuts={[
        ...(repeat && repeat.keys !== "␣TL" ? [{ keys: repeat.keys, label: "Again to confirm" }] : []),
      ]}
      footer={
        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6), flexWrap: "wrap" }}>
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
            <CacheImpactMark label={cache.state === "cold" ? "Prompt cache is already cold" : "Rebuilds the prompt cache"} />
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
        lost={[
          `${k(contextTokens)} tokens of conversation context — ${targetLabel} answers from a fresh context`,
          ...(cache.state === "cold" ? [] : ["The warm prompt cache"]),
        ]}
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
      lost={[
        "Verbatim history in the model's context (replaced by the summary)",
        ...(cache.state === "cold" ? [] : ["The warm prompt cache"]),
      ]}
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
