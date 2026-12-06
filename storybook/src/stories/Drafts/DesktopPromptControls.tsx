import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";
import {
  CloseAction,
  DropdownCaret,
  KeyClaim,
  Keycap,
  type KeycapState,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  UI_WEIGHT,
  UI_CHIP_LABEL,
} from "@cowboy/web/ui";

/**
 * Prompt chrome primitives for the v4 drafts.
 *
 * `PromptChip` is the `ChromeAction` chip. L51/L63: a visible control always
 * shows its full inline keycap — there are no corner badges. When a bar runs
 * out of room, `PromptFoldBar` folds whole secondary controls (lowest priority
 * first) into the bar's `⋯` menu, which lists each folded action with its key.
 * Rich-text formatting controls are the one exception (`keycap={false}`): icon
 * only, the chord lives in the tooltip and the `␣M` menu.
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
  /** L63 exception: rich-text formatting controls draw no keycap. */
  keycap?: boolean | undefined;
  /** D-06: the chip opens a menu — the shared `DropdownCaret` precedes the keycap (L68). */
  opens?: boolean | undefined;
  dataId?: string | undefined;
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
  keycap = true,
  opens = false,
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
            ? { bg: tokens.accent.softBg, border: tokens.accent.softBorder, fg: tokens.accent.fg }
            : { bg: tokens.surface.panel, border: tokens.border.subtle, fg: tokens.text.secondary };
  const quiet = tone === "neutral" && !active;
  // C-06: a disabled chip's key does nothing, so its cap is inactive.
  const state: KeycapState = disabled ? "inactive" : (keyState ?? (active ? "active" : "available"));
  const radius = `${String(UI_RADIUS.control)}px`;
  return (
    <ButtonBase
      aria-label={`${label} (${shortcut})`}
      aria-pressed={active || undefined}
      title={`${label} · ${shortcut}`}
      data-ui-prompt-chip={dataId ?? tone}
      data-ui-chrome-action={tone === "warning" ? "neutral" : tone}
      data-chip-keycap={keycap ? "inline" : "none"}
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
        minWidth: keycap ? undefined : uiSize(24),
        pl: keycap ? uiSize(6) : uiSize(5),
        pr: keycap ? uiSize(3) : uiSize(5),
        borderRadius:
          join === "left"
            ? `${radius} 0 0 ${radius}`
            : join === "right"
              ? `0 ${radius} ${radius} 0`
              : radius,
        bgcolor: palette.bg,
        border: `1px solid ${palette.border}`,
        // D-04: the split seam is a theme token, never a literal colour.
        borderLeftColor: join === "right" && tone === "primary" ? tokens.accent.solidHover : palette.border,
        color: palette.fg,
        ...UI_CHIP_LABEL,
        whiteSpace: "nowrap",
        flexShrink: 0,
        opacity: disabled ? 0.45 : 1,
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}, color ${UI_MOTION.instant}`,
        "&:hover": {
          bgcolor: quiet ? tokens.surface.hover : tone === "primary" ? tokens.accent.solidHover : palette.bg,
          borderColor: quiet ? tokens.border.strong : tone === "danger" || tone === "warning" ? palette.fg : palette.border,
          color: quiet ? tokens.text.primary : palette.fg,
        },
        "&.Mui-disabled": { pointerEvents: "auto", cursor: "not-allowed" },
        // The shared caret is muted on panels; on a tone fill it takes the chip's colour.
        ...(quiet ? {} : { "& [data-ui-dropdown-caret]": { color: "inherit" } }),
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
      {/* L68: a dropdown's caret sits before its keycap (`⋯ ▾ ␣E`). */}
      {opens ? <DropdownCaret open={active} /> : null}
      {keycap ? (
        <Keycap
          keys={shortcut}
          size="xs"
          surface={tone === "primary" ? "onSolid" : "default"}
          state={state}
        />
      ) : null}
    </ButtonBase>
  );
}

/**
 * Spread into a wrapping bar's `sx`: below `designPx` of its own width
 * (thresholds are rem so they track the font scale with the chips) chips drop
 * their optional text. Keycaps always stay inline.
 */
export function shedTextBelow(designPx: number): Record<string, unknown> {
  return {
    containerType: "inline-size",
    [`@container (max-width: ${uiSize(designPx)})`]: {
      "& [data-chip-text]": { display: "none" },
    },
  };
}

// ---------------------------------------------------------------------------
// Fold bar — space first, fold only when short (L63)
// ---------------------------------------------------------------------------

export interface FoldBarItem {
  readonly id: string;
  /** Full rendering. */
  readonly node: React.ReactNode;
  /** Lighter rendering (detail shed, e.g. no text) applied at `shedRank`. */
  readonly compact?: React.ReactNode | undefined;
  readonly shedRank?: number | undefined;
  /** Fold priority: the lowest rank folds first; omitted = never folds. */
  readonly foldRank?: number | undefined;
  /** Visual group; a wider gap separates visible groups. */
  readonly group?: number | undefined;
  /** Push this item (and everything after it) to the trailing edge. */
  readonly push?: boolean | undefined;
}

type FoldStep = { readonly rank: number; readonly id: string; readonly kind: "shed" | "fold" };

/**
 * A single-line bar that measures its items against its live width
 * (`ResizeObserver`) and applies, in rank order, only as many steps as it
 * needs: shed an item's detail, then fold whole items. Nothing folds while
 * everything fits; nothing ever wraps, overlaps or clips. The owner renders
 * folded items in its `⋯` menu via `onFoldedChange`.
 */
export function PromptFoldBar({
  items,
  gap = 6,
  groupGap = 12,
  onFoldedChange,
  sx,
  dataId,
}: {
  items: readonly FoldBarItem[];
  /** Design px between items. */
  gap?: number | undefined;
  /** Design px between groups. */
  groupGap?: number | undefined;
  onFoldedChange?: ((folded: readonly string[]) => void) | undefined;
  sx?: Record<string, unknown> | undefined;
  dataId?: string | undefined;
}): React.JSX.Element {
  const barRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [level, setLevel] = useState(0);
  const steps: FoldStep[] = [];
  for (const item of items) {
    if (item.compact !== undefined && item.shedRank !== undefined) {
      steps.push({ rank: item.shedRank, id: item.id, kind: "shed" });
    }
    if (item.foldRank !== undefined) steps.push({ rank: item.foldRank, id: item.id, kind: "fold" });
  }
  steps.sort((a, b) => a.rank - b.rank);

  const applied = steps.slice(0, Math.min(level, steps.length));
  const folded = new Set(applied.filter((s) => s.kind === "fold").map((s) => s.id));
  const shed = new Set(applied.filter((s) => s.kind === "shed").map((s) => s.id));
  const visible = items.filter((i) => !folded.has(i.id));
  const foldedKey = items
    .filter((i) => folded.has(i.id))
    .map((i) => i.id)
    .join("|");

  const measureNow = useRef<() => void>(() => undefined);
  measureNow.current = () => {
    const bar = barRef.current;
    const probe = measureRef.current;
    if (!bar || !probe) return;
    const cs = getComputedStyle(bar);
    const avail = bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const width = (sel: string) => probe.querySelector<HTMLElement>(sel)?.getBoundingClientRect().width ?? 0;
    const gapPx = width("[data-fold-probe='gap']");
    const groupPx = width("[data-fold-probe='group']");
    const full = new Map<string, number>();
    const lite = new Map<string, number>();
    for (const item of items) {
      full.set(item.id, width(`[data-fold-measure='${item.id}'][data-fold-variant='full']`));
      if (item.compact !== undefined) {
        lite.set(item.id, width(`[data-fold-measure='${item.id}'][data-fold-variant='compact']`));
      }
    }
    const fits = (k: number) => {
      const taken = steps.slice(0, k);
      const f = new Set(taken.filter((s) => s.kind === "fold").map((s) => s.id));
      const sh = new Set(taken.filter((s) => s.kind === "shed").map((s) => s.id));
      let total = 0;
      let prevGroup: number | undefined;
      let count = 0;
      for (const item of items) {
        if (f.has(item.id)) continue;
        total += sh.has(item.id) ? (lite.get(item.id) ?? 0) : (full.get(item.id) ?? 0);
        if (count > 0) total += (item.group ?? 0) !== prevGroup ? groupPx : gapPx;
        prevGroup = item.group ?? 0;
        count += 1;
      }
      // Half a pixel of slack absorbs sub-pixel rounding.
      return total <= avail + 0.5;
    };
    let next = steps.length;
    for (let k = 0; k <= steps.length; k += 1) {
      if (fits(k)) {
        next = k;
        break;
      }
    }
    setLevel((prev) => (prev === next ? prev : next));
  };

  // L-23: re-measure when the item set or spacing changes; content width
  // changes inside items are caught by the ResizeObserver on the probe.
  const layoutKey = items
    .map((i) => `${i.id}:${i.group ?? 0}:${i.foldRank ?? ""}:${i.shedRank ?? ""}:${i.compact !== undefined}`)
    .join("|");
  React.useLayoutEffect(() => {
    measureNow.current();
  }, [layoutKey, gap, groupGap]);

  useEffect(() => {
    const bar = barRef.current;
    const probe = measureRef.current;
    if (!bar || !probe || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => measureNow.current());
    ro.observe(bar);
    ro.observe(probe);
    return () => ro.disconnect();
  }, []);

  const onFoldedRef = useRef(onFoldedChange);
  onFoldedRef.current = onFoldedChange;
  useEffect(() => {
    onFoldedRef.current?.(foldedKey ? foldedKey.split("|") : []);
  }, [foldedKey]);

  let prevGroup: number | undefined;
  return (
    <Box
      ref={barRef}
      data-ui-fold-bar={dataId ?? "true"}
      data-ui-fold-level={String(Math.min(level, steps.length))}
      data-ui-folded={foldedKey}
      sx={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        flexWrap: "nowrap",
        minWidth: 0,
        overflow: "hidden",
        ...sx,
      }}
    >
      {visible.map((item, idx) => {
        const group = item.group ?? 0;
        const lead = idx === 0 ? 0 : group !== prevGroup ? groupGap : gap;
        prevGroup = group;
        return (
          <Box
            key={item.id}
            component="span"
            data-fold-item={item.id}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              flexShrink: 0,
              ml: item.push ? "auto" : idx === 0 ? 0 : uiSize(lead),
              pl: item.push && idx > 0 ? uiSize(lead) : 0,
            }}
          >
            {shed.has(item.id) && item.compact !== undefined ? item.compact : item.node}
          </Box>
        );
      })}
      {/* Off-screen measurer: every item in full and compact form. */}
      <Box
        ref={measureRef}
        aria-hidden
        inert
        data-ui-fold-measurer=""
        sx={{
          position: "absolute",
          left: 0,
          top: 0,
          display: "flex",
          alignItems: "center",
          width: "max-content",
          height: 0,
          overflow: "hidden",
          visibility: "hidden",
          pointerEvents: "none",
        }}
      >
        <Box component="span" data-fold-probe="gap" sx={{ display: "inline-block", width: uiSize(gap), flexShrink: 0 }} />
        <Box component="span" data-fold-probe="group" sx={{ display: "inline-block", width: uiSize(groupGap), flexShrink: 0 }} />
        {items.map((item) => (
          <React.Fragment key={item.id}>
            <Box component="span" data-fold-measure={item.id} data-fold-variant="full" sx={{ display: "inline-flex", flexShrink: 0 }}>
              {item.node}
            </Box>
            {item.compact !== undefined ? (
              <Box component="span" data-fold-measure={item.id} data-fold-variant="compact" sx={{ display: "inline-flex", flexShrink: 0 }}>
                {item.compact}
              </Box>
            ) : null}
          </React.Fragment>
        ))}
      </Box>
    </Box>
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
  /** The action's global chord, drawn as a quiet keycap on the detail line. */
  readonly chord?: string | undefined;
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
 * A choice menu that takes focus: `j/k`/arrows move (skipping disabled rows),
 * `gg`/`G` jump to the first / last row, the row letter or `Enter` runs, `Esc`
 * closes and returns focus to whoever opened it. Motion keys (`j k g`) are
 * never row mnemonics.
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
  const pendingG = usePendingG();
  useEffect(() => {
    ref.current?.focus();
  }, []);
  useEffect(() => {
    ref.current
      ?.querySelector(`[data-ui-menu-item="${items[cursor]?.id ?? ""}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursor, items]);
  /** Next enabled row from `from` in `dir`, or `from` when there is none. */
  const stepEnabled = (from: number, dir: 1 | -1): number => {
    for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (!items[i]?.disabled) return i;
    return from;
  };
  const edgeEnabled = (dir: 1 | -1): number => stepEnabled(dir === 1 ? -1 : items.length, dir);
  const run = (item: PromptMenuItem<T> | undefined) => {
    if (!item || item.disabled) return;
    onPick(item.id);
  };
  return (
    <PromptPopover anchor={anchor} width={width} popoverRef={ref} onDismiss={onClose} onKeyDown={(e) => {
      if (e.nativeEvent.isComposing) return;
      const k = e.key;
      if (isBareModifierKey(k)) return;
      const prevG = pendingG.take();
      // L82: the menu's grammar is bare keys; every ⌘ / ⌃ / ⌥ chord (browser,
      // hub ⌘. / ⌘K) passes through untouched.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      let handled = true;
      if (prevG) {
        // `gg`; any other continuation is consumed (FOCUS.md).
        if (k === "g") setCursor(edgeEnabled(1));
      } else if (k === "Escape") onClose();
      else if (e.repeat && k === "Enter") {
        // Holding Enter never runs a row twice.
      } else if (k === "j" || k === "ArrowDown") setCursor((c) => stepEnabled(c, 1));
      else if (k === "k" || k === "ArrowUp") setCursor((c) => stepEnabled(c, -1));
      else if (k === "G" && !e.metaKey && !e.ctrlKey) setCursor(edgeEnabled(-1));
      else if (k === "g" && !e.metaKey && !e.ctrlKey && !e.altKey) pendingG.arm();
      else if (k === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) run(items[cursor]);
      // K-09: `L` / `→` open the cursor row and `H` / `←` back out, unless a
      // row owns that letter as its mnemonic.
      else if ((k === "l" || k === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey && !items.some((i) => i.key.toLowerCase() === "l"))
        run(items[cursor]);
      else if ((k === "h" || k === "ArrowLeft") && !e.metaKey && !e.ctrlKey && !e.altKey && !items.some((i) => i.key.toLowerCase() === "h"))
        onClose();
      else {
        const hit = items.find((i) => i.key.toLowerCase() === k.toLowerCase());
        if (hit && !e.metaKey && !e.ctrlKey && !e.altKey) run(hit);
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
                <Box sx={{ display: "inline-flex", alignItems: "center", height: `calc(${UI_TYPE.md} * 1.38)`, color: item.tone === "danger" ? tokens.tones.error.fg : tokens.text.secondary, fontSize: UI_TYPE.lg }}>
                  {item.icon}
                </Box>
              ) : null}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                {/* Menu rows share the list-row title: caption · medium (ChoiceMenu, palette, picker). */}
                <Text role="caption" as="div" weight={UI_WEIGHT.medium}>
                  {item.title}
                </Text>
                {item.detail || item.disabledReason || item.chord ? (
                  <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(5), flexWrap: "wrap" }}>
                    {/* The global chord, for reference; inactive when the row cannot run. */}
                    {item.chord ? (
                      <Keycap keys={item.chord} size="xs" state={item.disabled ? "inactive" : "available"} />
                    ) : null}
                    {item.detail || item.disabledReason ? (
                      <Text role="micro" tone="muted" as="div">
                        {item.disabled ? item.disabledReason : item.detail}
                      </Text>
                    ) : null}
                  </Box>
                ) : null}
              </Box>
              <Box sx={{ display: "inline-flex", alignItems: "center", height: `calc(${UI_TYPE.md} * 1.38)` }}>
                <Keycap
                  keys={item.key}
                  size="xs"
                  state={item.disabled ? "inactive" : isCursor ? "active" : "available"}
                />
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
          ["gg G", "First / last"],
          ["↵", "Run"],
        ]}
      />
    </PromptPopover>
  );
}

// ---------------------------------------------------------------------------
// Popover shell
// ---------------------------------------------------------------------------

/**
 * Closes a popup on any press outside it (core rule). A press on the popup's
 * own pressed trigger (`aria-pressed` / `aria-expanded`) closes it too and
 * swallows that click, so the trigger toggles instead of reopening.
 */
function useDismissOnOutsidePress(
  popoverRef: React.Ref<HTMLDivElement> | undefined,
  onDismiss: (() => void) | undefined,
): void {
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    if (!onDismiss) return;
    const onPress = (e: PointerEvent) => {
      const el = popoverRef && typeof popoverRef === "object" ? popoverRef.current : null;
      const target = e.target as Element | null;
      if (!el || !target || el.contains(target)) return;
      // Another modal/popup layered above owns its own dismissal (D-09: only
      // real popup layers — an ordinary listbox such as the Sidebar dismisses).
      if (target.closest("[data-ui-modal-layer], [data-ui-confirm-layer], .MuiPopper-root, .MuiModal-root")) return;
      // The press on the open trigger closes; its click must not reopen. Only
      // a disclosure trigger or a pressed Prompt chip counts, never any
      // toggled control on the page.
      const trigger = target.closest("[aria-expanded='true'], [data-ui-prompt-chip][aria-pressed='true']");
      if (trigger) {
        const swallow = (ev: MouseEvent) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        window.addEventListener("click", swallow, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener("click", swallow, true), 400);
      }
      dismissRef.current?.();
    };
    window.addEventListener("pointerdown", onPress, true);
    return () => window.removeEventListener("pointerdown", onPress, true);
  }, [popoverRef, onDismiss === undefined]);
}

export function PromptPopover({
  anchor,
  width,
  maxHeight = `min(62vh, ${uiSize(576)})`,
  children,
  popoverRef,
  onKeyDown,
  tone,
  label,
  onDismiss,
}: {
  anchor: { left?: number | string; right?: number | string; bottom: number | string };
  width: number;
  maxHeight?: string | undefined;
  children: React.ReactNode;
  popoverRef?: React.Ref<HTMLDivElement> | undefined;
  onKeyDown?: ((e: React.KeyboardEvent<HTMLDivElement>) => void) | undefined;
  tone?: "warning" | "error" | undefined;
  label?: string | undefined;
  /** Core rule: every popup closes on a press outside it. */
  onDismiss?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  useDismissOnOutsidePress(popoverRef, onDismiss);
  const px = (v: number | string | undefined) =>
    v === undefined ? undefined : typeof v === "number" ? uiSize(v) : v;
  return (
    <Box
      ref={popoverRef}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      data-desktop-keys="own"
      // R2-04: an exclusive layer. The hub, sidebar and stage routers yield
      // every key while a Prompt popover is open (desktopKeyOwnership), so
      // `Space` never arms the leader and `j/k/x/↵` never act behind it.
      data-ui-exclusive-layer=""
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
      {/* C-05: the popover owns `Esc`; caps for it behind the popover go inactive. */}
      <KeyClaim keys={["Esc"]} active>
        {children}
      </KeyClaim>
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
      <Text role="caption" weight={UI_WEIGHT.heading} as="div" truncate sx={{ flex: 1, minWidth: 0 }}>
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
