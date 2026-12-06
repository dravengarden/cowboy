import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CloseAction,
  Keycap,
  type KeycapState,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";

/**
 * Prompt chrome primitives for the v4 drafts.
 *
 * `PromptChip` is the `ChromeAction` chip plus the L51 law: a control's
 * keyboard slot never disappears. In a tight bar (`tightChipsBelow`) the
 * inline keycap and optional text collapse into a corner keycap badge that
 * carries the chord's last key; the full chord stays in the tooltip and the
 * accessible name, and the leader lights the badge like any slot.
 */

export type PromptChipTone = "neutral" | "primary" | "danger" | "warning";

export interface PromptChipProps {
  label: string;
  icon: React.ReactNode;
  shortcut: string;
  onClick: () => void;
  /** Visible text that survives only while the bar is roomy. */
  text?: string | undefined;
  /** Text that is a reading (e.g. `38%`) and never sheds. */
  reading?: React.ReactNode | undefined;
  tone?: PromptChipTone | undefined;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Override the slot state (leader armed → `active`). */
  keyState?: KeycapState | undefined;
  /** Grouped split-button edge: square the joined side. */
  join?: "left" | "right" | undefined;
  dataId?: string | undefined;
}

/** Last key of a chord, for the corner badge (`␣TF` → `F`, `⌘⇧.` → `.`). */
export function badgeKey(shortcut: string): string {
  const chars = Array.from(shortcut.replace(/\s+/g, ""));
  if (shortcut === "⌘↵" || shortcut === "⌥↵") return shortcut;
  // Vim sequences (`ZZ`, `ZQ`, `[q`) only make sense whole.
  if (!/[␣⌘⌥⇧⌃]/.test(shortcut) && chars.length <= 2) return shortcut;
  return chars.at(-1) ?? shortcut;
}

export function PromptChip({
  label,
  icon,
  shortcut,
  onClick,
  text,
  reading,
  tone = "neutral",
  active = false,
  disabled = false,
  keyState,
  join,
  dataId,
}: PromptChipProps): React.JSX.Element {
  const tokens = useUiTokens();
  const palette =
    tone === "primary"
      ? { bg: tokens.accent.main, border: tokens.accent.main, fg: tokens.accent.contrastText }
      : tone === "danger"
        ? { bg: tokens.tones.error.bg, border: tokens.tones.error.border, fg: tokens.tones.error.fg }
        : tone === "warning"
          ? {
              bg: tokens.tones.warning.bg,
              border: tokens.tones.warning.border,
              fg: tokens.tones.warning.fg,
            }
          : active
            ? { bg: tokens.accent.softBg, border: tokens.accent.softBorder, fg: tokens.accent.main }
            : { bg: tokens.surface.panel, border: tokens.border.subtle, fg: tokens.text.secondary };
  const quiet = tone === "neutral" && !active;
  const state: KeycapState = keyState ?? (active ? "active" : "available");
  const radius = `${String(UI_RADIUS.control)}px`;
  return (
    <ButtonBase
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active || undefined}
      title={`${label} · ${shortcut}`}
      data-ui-prompt-chip={dataId ?? tone}
      data-ui-chrome-action={tone === "warning" ? "neutral" : tone}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      sx={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: uiSize(4),
        height: uiSize(24),
        pl: uiSize(6),
        pr: uiSize(3),
        borderRadius:
          join === "left"
            ? `${radius} 0 0 ${radius}`
            : join === "right"
              ? `0 ${radius} ${radius} 0`
              : radius,
        bgcolor: palette.bg,
        border: `1px solid ${palette.border}`,
        borderLeftColor: join === "right" ? "rgba(255,255,255,0.28)" : palette.border,
        color: palette.fg,
        fontSize: UI_TYPE.sm,
        fontWeight: 620,
        whiteSpace: "nowrap",
        flexShrink: 0,
        opacity: disabled ? 0.45 : 1,
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: quiet ? tokens.surface.hover : palette.bg,
          borderColor: quiet ? tokens.border.strong : palette.border,
          color: quiet ? tokens.text.primary : palette.fg,
          filter: tone === "neutral" ? undefined : "brightness(1.08)",
        },
        "&.Mui-disabled": { pointerEvents: "auto", cursor: "not-allowed" },
      }}
    >
      <Box
        component="span"
        sx={{ display: "inline-flex", fontSize: UI_TYPE.lg, lineHeight: 0 }}
      >
        {icon}
      </Box>
      {reading !== undefined ? (
        <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontSize: UI_TYPE.sm }}>
          {reading}
        </Box>
      ) : null}
      {text ? (
        <Box component="span" data-chip-text="">
          {text}
        </Box>
      ) : null}
      <Box component="span" data-chip-key="inline" sx={{ display: "inline-flex" }}>
        <Keycap
          keys={shortcut}
          size="xs"
          surface={tone === "primary" ? "onSolid" : "default"}
          state={state}
        />
      </Box>
      <CornerKey keys={badgeKey(shortcut)} state={state} onSolid={tone === "primary"} />
    </ButtonBase>
  );
}

/** The L51 corner keycap badge (hidden until its bar is tight). */
export function CornerKey({
  keys,
  state = "available",
  onSolid = false,
}: {
  keys: string;
  state?: KeycapState | undefined;
  onSolid?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const lit = state === "active";
  return (
    <Box
      component="span"
      data-chip-key="corner"
      aria-hidden
      sx={{
        display: "none",
        position: "absolute",
        top: uiSize(-6),
        right: uiSize(-5),
        minWidth: uiSize(12),
        height: uiSize(12),
        px: "2px",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: "3px",
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        fontWeight: 700,
        lineHeight: 1,
        pointerEvents: "none",
        zIndex: 1,
        bgcolor: lit ? tokens.accent.main : onSolid ? tokens.surface.panel : tokens.surface.elevated,
        color: lit ? tokens.accent.contrastText : state === "inactive" ? tokens.text.muted : tokens.text.secondary,
        border: `1px solid ${lit ? tokens.accent.main : tokens.border.strong}`,
        boxShadow: `0 0 0 1px ${tokens.surface.subtle}`,
      }}
    >
      {keys}
    </Box>
  );
}

/**
 * Spread into a bar's `sx`: below `designPx` of its own width (default font
 * scale; thresholds are rem so they track the font scale with the chips),
 * chips drop text and trade the inline keycap for the corner badge.
 */
export function tightChipsBelow(designPx: number): Record<string, unknown> {
  return {
    containerType: "inline-size",
    [`@container (max-width: ${uiSize(designPx)})`]: {
      "& [data-chip-key='inline']": { display: "none" },
      "& [data-chip-key='corner']": { display: "inline-flex" },
      "& [data-chip-text]": { display: "none" },
      "& [data-ui-prompt-chip]": { pr: uiSize(6) },
    },
  };
}

/** Hide `[data-bar-optional="n"]` children below the matching widths. */
export function optionalBelow(steps: readonly number[]): Record<string, unknown> {
  return Object.fromEntries(
    steps.map((px, idx) => [
      `@container (max-width: ${uiSize(px)})`,
      { [`& [data-bar-optional='${String(idx + 1)}']`]: { display: "none" } },
    ]),
  );
}

// ---------------------------------------------------------------------------
// Keyed menu — delivery picker, formatting, overflow
// ---------------------------------------------------------------------------

export interface PromptMenuItem<T extends string = string> {
  readonly id: T;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly icon?: React.ReactNode | undefined;
  /** Mnemonic letter or chord drawn as the row's keycap. */
  readonly key: string;
  readonly disabled?: boolean | undefined;
  readonly disabledReason?: string | undefined;
  readonly tone?: "danger" | undefined;
}

export interface PromptMenuProps<T extends string> {
  title: string;
  /** Chord that opened the menu, shown in the header. */
  chord: string;
  items: readonly PromptMenuItem<T>[];
  onPick: (id: T) => void;
  onClose: () => void;
  /** Bottom-anchored placement inside the nearest positioned ancestor. */
  anchor?: { left?: number | string; right?: number | string; bottom: number | string } | undefined;
  width?: number | undefined;
  note?: React.ReactNode | undefined;
}

/**
 * A choice menu that takes focus: `J/K`/arrows move, the row letter or `Enter`
 * runs, `Esc` closes and returns focus to whoever opened it.
 */
export function PromptMenu<T extends string>({
  title,
  chord,
  items,
  onPick,
  onClose,
  anchor = { right: 8, bottom: 8 },
  width = 300,
  note,
}: PromptMenuProps<T>): React.JSX.Element {
  const tokens = useUiTokens();
  const ref = useRef<HTMLDivElement | null>(null);
  const [cursor, setCursor] = useState(() => Math.max(0, items.findIndex((i) => !i.disabled)));
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const run = (item: PromptMenuItem<T> | undefined) => {
    if (!item || item.disabled) return;
    onPick(item.id);
  };
  return (
    <PromptPopover anchor={anchor} width={width} popoverRef={ref} onKeyDown={(e) => {
      if (e.nativeEvent.isComposing) return;
      const k = e.key;
      let handled = true;
      if (k === "Escape") onClose();
      else if (k === "j" || k === "ArrowDown") setCursor((c) => Math.min(items.length - 1, c + 1));
      else if (k === "k" || k === "ArrowUp") setCursor((c) => Math.max(0, c - 1));
      else if (k === "Enter") run(items[cursor]);
      else {
        const hit = items.find((i) => i.key.toLowerCase() === k.toLowerCase());
        if (hit && !e.metaKey && !e.ctrlKey) run(hit);
        else handled = false;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    }}>
      <PopoverHeader title={title} chord={chord} onClose={onClose} subject={title} />
      <Box role="menu" aria-label={title} sx={{ p: uiSize(4), display: "flex", flexDirection: "column", gap: "1px", flex: 1, minHeight: 0, overflowY: "auto", "& > *": { flexShrink: 0 } }}>
        {items.map((item, idx) => {
          const isCursor = idx === cursor;
          return (
            <ButtonBase
              key={item.id}
              role="menuitem"
              disabled={item.disabled}
              data-ui-menu-item={item.id}
              onMouseEnter={() => setCursor(idx)}
              onClick={() => run(item)}
              sx={{
                display: "flex",
                alignItems: "flex-start",
                gap: uiSize(8),
                minHeight: uiSize(32),
                px: uiSize(8),
                py: uiSize(5),
                textAlign: "left",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: isCursor ? tokens.surface.selected : "transparent",
                boxShadow: isCursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                opacity: item.disabled ? 0.5 : 1,
                color: item.tone === "danger" ? tokens.tones.error.fg : tokens.text.primary,
              }}
            >
              {item.icon ? (
                <Box sx={{ display: "inline-flex", alignItems: "center", height: `calc(${UI_TYPE.base} * 1.45)`, color: item.tone === "danger" ? tokens.tones.error.fg : tokens.text.secondary, fontSize: UI_TYPE.lg }}>
                  {item.icon}
                </Box>
              ) : null}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Text role="body" as="div" weight={600} sx={{ fontSize: UI_TYPE.base, lineHeight: 1.45 }}>
                  {item.title}
                </Text>
                {item.detail || item.disabledReason ? (
                  <Text role="micro" tone="muted" as="div">
                    {item.disabled ? item.disabledReason : item.detail}
                  </Text>
                ) : null}
              </Box>
              <Box sx={{ display: "inline-flex", alignItems: "center", height: `calc(${UI_TYPE.base} * 1.45)` }}>
                <Keycap keys={item.key} size="xs" state={isCursor ? "active" : "available"} />
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
      {note ? (
        <Box sx={{ px: uiSize(10), py: uiSize(6), borderTop: `1px solid ${tokens.border.subtle}`, flexShrink: 0 }}>
          {note}
        </Box>
      ) : null}
      <PopoverLegend
        hints={[
          ["J K", "Move"],
          ["↵", "Run"],
        ]}
      />
    </PromptPopover>
  );
}

// ---------------------------------------------------------------------------
// Popover shell
// ---------------------------------------------------------------------------

export function PromptPopover({
  anchor,
  width,
  maxHeight = "min(62vh, 36rem)",
  children,
  popoverRef,
  onKeyDown,
  tone,
  label,
}: {
  anchor: { left?: number | string; right?: number | string; bottom: number | string };
  width: number;
  maxHeight?: string | undefined;
  children: React.ReactNode;
  popoverRef?: React.Ref<HTMLDivElement> | undefined;
  onKeyDown?: ((e: React.KeyboardEvent<HTMLDivElement>) => void) | undefined;
  tone?: "warning" | "error" | undefined;
  label?: string | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const px = (v: number | string | undefined) =>
    v === undefined ? undefined : typeof v === "number" ? uiSize(v) : v;
  return (
    <Box
      ref={popoverRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-desktop-keys="own"
      onKeyDown={onKeyDown}
      onMouseDown={(e) => e.stopPropagation()}
      sx={{
        position: "absolute",
        left: px(anchor.left),
        right: px(anchor.right),
        bottom: px(anchor.bottom),
        zIndex: 30,
        width: `min(${uiSize(width)}, calc(100% - ${uiSize(16)}))`,
        maxHeight,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${
          tone === "error"
            ? tokens.tones.error.border
            : tone === "warning"
              ? tokens.tones.warning.border
              : tokens.border.strong
        }`,
        borderRadius: `${String(UI_RADIUS.control)}px`,
        boxShadow: tokens.shadow.overlay,
        outline: "none",
      }}
    >
      {children}
    </Box>
  );
}

export function PopoverHeader({
  title,
  chord,
  trailing,
  onClose,
  subject,
}: {
  title: React.ReactNode;
  chord?: string | undefined;
  trailing?: React.ReactNode | undefined;
  /** L57: every flyout closes with the one `CloseAction` (× + Esc). */
  onClose?: (() => void) | undefined;
  subject?: string | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        minHeight: uiSize(34),
        pl: uiSize(10),
        pr: uiSize(6),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
        flexShrink: 0,
      }}
    >
      <Text role="caption" weight={650} as="div" truncate sx={{ flex: 1, minWidth: 0 }}>
        {title}
      </Text>
      {trailing}
      {chord ? <Keycap keys={chord} size="xs" state="active" /> : null}
      {onClose ? <CloseAction onClick={onClose} subject={subject} /> : null}
    </Box>
  );
}

/** One-line legend of the keys the popover implements (scrolls, never wraps). */
export function PopoverLegend({
  hints,
}: {
  hints: readonly (readonly [string, string])[];
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(10),
        minHeight: uiSize(26),
        px: uiSize(10),
        borderTop: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.subtle,
        overflowX: "auto",
        scrollbarWidth: "none",
        flexShrink: 0,
        "&::-webkit-scrollbar": { display: "none" },
      }}
    >
      {hints.map(([keys, label]) => (
        <Box
          key={keys}
          sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}
        >
          <Keycap keys={keys} size="xs" />
          <Text role="micro" tone="muted">
            {label}
          </Text>
        </Box>
      ))}
    </Box>
  );
}
