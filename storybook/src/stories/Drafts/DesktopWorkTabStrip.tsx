import React, { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, ButtonBase, ClickAwayListener, Popper, Tooltip } from "@mui/material";
import { KeyboardArrowDownOutlined, MoreHorizOutlined, PushPinOutlined } from "@mui/icons-material";
import {
  ChromeAction,
  Keycap,
  LoadingMark,
  StatusDot,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type TabStripItem,
} from "@cowboy/web/ui";
import { AgentKindGlyph, type AgentChild } from "./DesktopAgentsGroup";

/*
 * Work-pane tab strip: `Main │ Agents ▾ n │ pinned children · artifact tabs │ +N ▾`.
 *
 * Robustness (L50): every tab has a minimum readable width (glyph + ~8
 * characters of its title, measured in the live font so it follows the global
 * scale). Tabs shrink from their natural width down to that minimum; when the
 * strip still cannot fit, the rightmost overflowable tabs move into a `+N ▾`
 * menu (`␣WO`) — titles are never cut to stubs. The selected tab always stays
 * visible. When even Main and Agents are tight, their keycaps become corner
 * badges (L51) instead of disappearing.
 */

export const STRIP_ID_MAIN = "conv";
export const STRIP_ID_AGENTS = "agents";
export const pinStripId = (childId: string) => `pin:${childId}`;

const isCount = (badge: string | undefined): badge is string => Boolean(badge && /^\d+$/.test(badge));

/** Corner keycap badge: the last key of a chord on a tight control (L51). */
export function CornerKey({ k, active }: { k: string; active?: boolean | undefined }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="kbd"
      data-ui-corner-key={k}
      sx={{
        position: "absolute",
        right: uiSize(-3),
        bottom: uiSize(-3),
        minWidth: uiSize(11),
        height: uiSize(11),
        px: uiSize(2),
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        boxSizing: "border-box",
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.strong}`,
        bgcolor: tokens.surface.elevated,
        color: active ? tokens.accent.main : tokens.text.secondary,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        fontWeight: 700,
        lineHeight: 1,
        pointerEvents: "none",
      }}
    >
      {k}
    </Box>
  );
}

/** Minimum readable title: ~8 characters plus the ellipsis (L50). */
const MIN_LABEL_CHARS = 9;

const lastKey = (chord: string) => chord.replace(/^␣/, "").slice(-1);

interface TabSpec {
  readonly id: string;
  readonly glyph?: ReactNode;
  /** Non-shrinking text before the label (`Agents ›`). */
  readonly prefix?: string | undefined;
  readonly label: string;
  readonly title: string;
  readonly trailing?: ReactNode;
  /** Trailing content for the compact variant (corner keys instead of keycaps). */
  readonly trailingCompact?: ReactNode;
  readonly cornerKey?: string | undefined;
  /** Compact drops the title too (Main: its glyph and `C` are unambiguous). */
  readonly compactIconOnly?: boolean | undefined;
  readonly italic?: boolean | undefined;
  readonly closable?: boolean | undefined;
  readonly pinned?: boolean | undefined;
  readonly attention?: boolean | undefined;
  readonly draggable?: boolean | undefined;
}

type TabMode = "regular" | "compact" | "icon";
const MODE_SUFFIX: Record<TabMode, string> = { regular: "", compact: "#c", icon: "#i" };

function TabBody({
  spec,
  active,
  mode,
  minWidthPx,
  measure,
  onClick,
  onClose,
  onUnpin,
  onDragStart,
  buttonRef,
}: {
  spec: TabSpec;
  active: boolean;
  /** `compact`: keycaps become corner keys; `icon`: glyph only (title in the tooltip). */
  mode: TabMode;
  minWidthPx?: number | undefined;
  measure?: boolean | undefined;
  onClick?: ((el: HTMLElement) => void) | undefined;
  onClose?: (() => void) | undefined;
  onUnpin?: (() => void) | undefined;
  onDragStart?: ((e: React.DragEvent) => void) | undefined;
  buttonRef?: ((el: HTMLElement | null) => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const activeBg =
    tokens.mode === "dark"
      ? `color-mix(in srgb, ${tokens.accent.main} 12%, ${tokens.surface.elevated})`
      : `color-mix(in srgb, ${tokens.accent.main} 8%, ${tokens.surface.elevated})`;
  const compact = mode !== "regular";
  const iconOnly =
    (mode === "icon" || (mode === "compact" && Boolean(spec.compactIconOnly))) && Boolean(spec.glyph);
  const showClose = active && spec.closable && !spec.pinned && !iconOnly;
  const trailing = compact && spec.trailingCompact !== undefined ? spec.trailingCompact : spec.trailing;
  return (
    <Box
      data-ui-work-tab={measure ? undefined : spec.id}
      data-measure-tab={measure ? spec.id + MODE_SUFFIX[mode] : undefined}
      data-ui-tab-mode={measure ? undefined : mode}
      data-ui-active={active ? "true" : undefined}
      draggable={!measure && Boolean(onDragStart)}
      onDragStart={onDragStart}
      onAuxClick={(e) => {
        if (e.button === 1 && spec.closable && onClose) {
          e.preventDefault();
          onClose();
        }
      }}
      sx={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        flex: measure ? "none" : "0 1 auto",
        // Readable minimum is enforced by the label's own min-width (CSS), so a
        // stale measurement can never cut a title to a stub; the JS layout only
        // decides which tabs overflow into `+N`.
        minWidth: minWidthPx !== undefined ? `${String(minWidthPx)}px` : "auto",
        height: uiSize(26),
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: active ? activeBg : "transparent",
        border: `1px solid ${active ? tokens.accent.softBorder : "transparent"}`,
        boxShadow: active ? tokens.shadow.control : "none",
        transition: `background-color ${UI_MOTION.instant}`,
        boxSizing: "border-box",
        "@media (hover: hover)": { "&:hover": { bgcolor: active ? activeBg : tokens.surface.hover } },
      }}
    >
      <ButtonBase
        ref={buttonRef}
        role={measure ? undefined : "tab"}
        aria-selected={measure ? undefined : active}
        tabIndex={measure ? -1 : 0}
        title={spec.title}
        onClick={(e) => onClick?.(e.currentTarget)}
        sx={{
          flex: 1,
          minWidth: "auto",
          height: "100%",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "flex-start",
          gap: uiSize(5),
          pl: uiSize(7),
          pr: showClose || spec.pinned ? uiSize(2) : uiSize(7),
          borderRadius: "inherit",
          color: active ? tokens.text.primary : tokens.text.secondary,
          fontFamily: UI_FONT_FAMILY.ui,
        }}
      >
        {spec.glyph ? (
          <Box
            component="span"
            sx={{
              position: "relative",
              display: "inline-flex",
              alignItems: "center",
              flexShrink: 0,
              color: active ? tokens.accent.main : tokens.text.muted,
            }}
          >
            {spec.glyph}
            {spec.attention ? (
              <Box
                component="span"
                data-ui-attention-dot=""
                sx={{
                  position: "absolute",
                  top: uiSize(-2),
                  right: uiSize(-3),
                  width: uiSize(6),
                  height: uiSize(6),
                  borderRadius: "50%",
                  bgcolor: tokens.tones.warning.solid,
                  boxShadow: `0 0 0 1.5px ${tokens.surface.subtle}`,
                }}
              />
            ) : null}
          </Box>
        ) : null}
        {spec.prefix && !iconOnly ? (
          <Box
            component="span"
            sx={{
              flexShrink: 0,
              fontSize: UI_TYPE.md,
              color: tokens.text.muted,
              whiteSpace: "nowrap",
            }}
          >
            {spec.prefix}
          </Box>
        ) : null}
        <Box
          component="span"
          data-tab-label=""
          hidden={iconOnly}
          sx={{
            flex: spec.label.length <= MIN_LABEL_CHARS ? "none" : "0 1 auto",
            minWidth: spec.label.length <= MIN_LABEL_CHARS ? "auto" : `${String(MIN_LABEL_CHARS)}ch`,
            fontSize: UI_TYPE.md,
            fontWeight: active ? 640 : 500,
            fontStyle: spec.italic ? "italic" : "normal",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {spec.label}
        </Box>
        {trailing}
        {compact && spec.cornerKey ? <CornerKey k={lastKey(spec.cornerKey)} active={active} /> : null}
      </ButtonBase>
      {spec.pinned ? (
        <Tooltip title="Return to Agents (␣BP)" disableInteractive>
          <ButtonBase
            data-ui-tab-unpin={spec.id}
            aria-label={`Return ${spec.label} to Agents (␣BP)`}
            tabIndex={measure ? -1 : 0}
            onClick={onUnpin}
            sx={{
              position: "relative",
              width: uiSize(20),
              height: uiSize(20),
              mr: uiSize(3),
              borderRadius: `${String(UI_RADIUS.tail)}px`,
              color: tokens.text.muted,
              flexShrink: 0,
              "&:hover": { color: tokens.text.primary, bgcolor: tokens.surface.hover },
            }}
          >
            <PushPinOutlined sx={{ fontSize: uiSize(11.5) }} />
            {active ? <CornerKey k="P" active /> : null}
          </ButtonBase>
        </Tooltip>
      ) : showClose ? (
        <ButtonBase
          aria-label={`Close ${spec.label}`}
          tabIndex={measure ? -1 : 0}
          onClick={onClose}
          sx={{
            width: uiSize(18),
            height: uiSize(18),
            mr: uiSize(3),
            borderRadius: `${String(UI_RADIUS.tail)}px`,
            color: tokens.text.muted,
            fontSize: UI_TYPE.base,
            flexShrink: 0,
            "&:hover": { color: tokens.text.primary, bgcolor: tokens.surface.hover },
          }}
        >
          ×
        </ButtonBase>
      ) : null}
    </Box>
  );
}

function Separator({ measure }: { measure?: boolean }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      aria-hidden
      data-measure-sep={measure ? "" : undefined}
      sx={{
        width: "1px",
        height: uiSize(16),
        bgcolor: tokens.border.subtle,
        flexShrink: 0,
        mx: uiSize(2),
      }}
    />
  );
}

export interface WorkTabStripProps {
  paneId: string;
  /** Main session tab (absent for standalone Draft/Plan panes). */
  main?: TabStripItem | undefined;
  /** Agents group: children still in the group (pinned ones excluded). */
  agents?:
    | {
        readonly children: readonly AgentChild[];
        readonly viewed: AgentChild | null;
        readonly open: boolean;
      }
    | undefined;
  pinnedChildren: readonly AgentChild[];
  artifacts: readonly TabStripItem[];
  activeId: string;
  inScope: boolean;
  onSelect: (id: string) => void;
  onToggleAgents: (anchor: HTMLElement) => void;
  onAgentsAnchor: (paneId: string, el: HTMLElement | null) => void;
  onClose: (id: string) => void;
  onUnpin: (childId: string) => void;
  onTabDragStart?: ((id: string, e: React.DragEvent) => void) | undefined;
  /** Reports which tabs went into `+N` so `␣WO` knows whether to open it. */
  onOverflowChange: (paneId: string, hidden: readonly string[]) => void;
  overflowOpen: boolean;
  overflowCursor: number;
  onToggleOverflow: (anchor: HTMLElement) => void;
  onOverflowAnchor: (paneId: string, el: HTMLElement | null) => void;
  onCloseOverflow: () => void;
}

function artifactSpec(item: TabStripItem, tokens: ReturnType<typeof useUiTokens>): TabSpec {
  const glyph = (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
      {item.running ? (
        <LoadingMark size={10} />
      ) : item.statusTone ? (
        <StatusDot tone={item.statusTone} size={6} />
      ) : null}
      {item.icon ?? null}
    </Box>
  );
  return {
    id: item.id,
    glyph,
    label: item.label,
    title: item.shortcut ? `${item.label} · ${item.shortcut}` : item.label,
    italic: item.preview,
    closable: item.closable,
    draggable: true,
    cornerKey: item.shortcut,
    trailing: (
      <>
        {item.dirty ? (
          <Box component="span" sx={{ color: tokens.accent.main, fontWeight: 700, fontSize: UI_TYPE.sm }}>
            •
          </Box>
        ) : null}
        {isCount(item.badge) ? <Count n={item.badge} /> : null}
        {item.shortcut ? <Keycap keys={item.shortcut} size="xs" /> : null}
      </>
    ),
    trailingCompact: <>{isCount(item.badge) ? <Count n={item.badge} /> : null}</>,
  };
}

function Count({ n }: { n: string }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      sx={{
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        fontWeight: 650,
        fontVariantNumeric: "tabular-nums",
        color: tokens.text.muted,
        flexShrink: 0,
      }}
    >
      {n}
    </Box>
  );
}

interface StripLayout {
  readonly mode: TabMode;
  /** Fixed tabs (Main, Agents) still drawn; below every level only the active one. */
  readonly fixedShown?: readonly string[] | undefined;
  readonly shown: readonly string[];
  readonly hidden: readonly string[];
  readonly mins: Readonly<Record<string, number>>;
}

export function WorkTabStrip({
  paneId,
  main,
  agents,
  pinnedChildren,
  artifacts,
  activeId,
  inScope,
  onSelect,
  onToggleAgents,
  onAgentsAnchor,
  onClose,
  onUnpin,
  onTabDragStart,
  onOverflowChange,
  overflowOpen,
  overflowCursor,
  onToggleOverflow,
  onOverflowAnchor,
  onCloseOverflow,
}: WorkTabStripProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);

  // ── Specs ──
  const fixed: TabSpec[] = [];
  if (main) {
    fixed.push({
      id: STRIP_ID_MAIN,
      glyph: main.icon,
      label: main.label,
      title: `Main session · ${main.shortcut ?? "␣C"}`,
      cornerKey: main.shortcut ?? "␣C",
      compactIconOnly: true,
      draggable: true,
      trailing: <Keycap keys={main.shortcut ?? "␣C"} size="xs" state={activeId === STRIP_ID_MAIN ? "active" : inScope ? "available" : "inactive"} />,
      trailingCompact: null,
    });
  }
  if (agents) {
    const running = agents.children.some((c) => c.state === "running");
    const attention = agents.children.some((c) => c.state === "approval" || c.state === "failed");
    const viewed = agents.viewed;
    const count = <Count n={String(agents.children.length)} />;
    const spinner = running ? <LoadingMark size={10} label="An agent is running" /> : null;
    const chevron = (
      <KeyboardArrowDownOutlined
        sx={{
          fontSize: uiSize(12.5),
          color: tokens.text.muted,
          flexShrink: 0,
          transform: agents.open ? "rotate(180deg)" : "none",
          transition: `transform ${UI_MOTION.fast}`,
        }}
      />
    );
    fixed.push({
      id: STRIP_ID_AGENTS,
      glyph: <AgentKindGlyph kind={viewed ? viewed.kind : "group"} size={13} />,
      prefix: viewed ? "Agents ›" : undefined,
      label: viewed ? viewed.shortTitle : "Agents",
      title: `${viewed ? `Agents › ${viewed.title}` : "Agents"} · ${String(agents.children.length)} children${running ? " · running" : ""}${attention ? " · needs you" : ""} · ␣G`,
      attention,
      cornerKey: "␣G",
      trailing: (
        <>
          {count}
          {spinner}
          {chevron}
          <Keycap keys="␣G" size="xs" state={agents.open ? "active" : inScope ? "available" : "inactive"} />
        </>
      ),
      trailingCompact: (
        <>
          {count}
          {spinner}
        </>
      ),
    });
  }
  const overflowable: TabSpec[] = [
    ...pinnedChildren.map(
      (c): TabSpec => ({
        id: pinStripId(c.id),
        glyph: <AgentKindGlyph kind={c.kind} size={13} />,
        label: c.shortTitle,
        title: `${c.title} · pinned out of Agents (␣BP returns it)`,
        pinned: true,
        attention: c.state === "approval" || c.state === "failed",
        trailing: c.state === "running" ? <LoadingMark size={10} /> : null,
      }),
    ),
    ...artifacts.map((a) => artifactSpec(a, tokens)),
  ];
  const all = [...fixed, ...overflowable];
  const specKey = all.map((s) => `${s.id}|${s.prefix ?? ""}|${s.label}`).join("§") + `|${activeId}`;

  // ── Measurement → layout ──
  const [layout, setLayout] = useState<StripLayout>({
    mode: "regular",
    shown: overflowable.map((s) => s.id),
    hidden: [],
    mins: {},
  });

  const compute = useCallback(() => {
    const root = rootRef.current;
    const m = measureRef.current;
    if (!root || !m) return;
    const avail = root.clientWidth;
    if (avail <= 0) return;
    const gap = parseFloat(getComputedStyle(root).columnGap || "0") || 0;
    const ch = (m.querySelector("[data-measure-ch]") as HTMLElement | null)?.offsetWidth ?? 60;
    const sepW = ((m.querySelector("[data-measure-sep]") as HTMLElement | null)?.offsetWidth ?? 1) + gap;
    const overflowW = ((m.querySelector("[data-measure-overflow]") as HTMLElement | null)?.offsetWidth ?? 40) + gap;
    const minOf = (key: string): number => {
      const el = m.querySelector(`[data-measure-tab="${CSS.escape(key)}"]`) as HTMLElement | null;
      if (!el) return 0;
      const label = el.querySelector("[data-tab-label]") as HTMLElement | null;
      const lw = label?.offsetWidth ?? 0;
      return Math.ceil(el.offsetWidth - lw + Math.min(lw, ch));
    };
    const mins: Record<string, number> = {};
    for (const s of all) {
      mins[s.id] = minOf(s.id);
      mins[`${s.id}#c`] = minOf(`${s.id}#c`);
      mins[`${s.id}#i`] = minOf(`${s.id}#i`);
    }
    const seps = (fixed.length > 0 ? 1 : 0) + (fixed.length > 1 ? 1 : 0);
    const fixedSum = (mode: TabMode) =>
      fixed.reduce((n, s) => n + (mins[s.id + MODE_SUFFIX[mode]] ?? 0) + gap, 0) + seps * sepW;
    const activeIdx = overflowable.findIndex((s) => s.id === activeId);
    const pick = (k: number): string[] => {
      const ids = overflowable.slice(0, k).map((s) => s.id);
      if (activeIdx >= k && k > 0) ids[k - 1] = overflowable[activeIdx]!.id;
      return ids;
    };
    const tryLayout = (mode: TabMode): StripLayout | null => {
      const base = fixedSum(mode);
      const tabSuffix = mode === "regular" ? "" : "#c";
      for (let k = overflowable.length; k >= 0; k -= 1) {
        const ids = pick(k);
        const need =
          base +
          ids.reduce((n, id) => n + (mins[id + tabSuffix] ?? 0) + gap, 0) +
          (k < overflowable.length ? overflowW : 0);
        if (need <= avail) {
          return {
            mode,
            shown: ids,
            hidden: overflowable.map((s) => s.id).filter((id) => !ids.includes(id)),
            mins,
          };
        }
      }
      return null;
    };
    // Main and Agents keep their titles whenever they fit (corner keys are
    // cheap, so compact wins only by showing more tabs); icon-only is for
    // panes where even compact titles cannot fit.
    const regular = tryLayout("regular");
    const compact = tryLayout("compact");
    let next: StripLayout | null =
      regular && (!compact || regular.shown.length >= compact.shown.length) ? regular : compact;
    next ??= tryLayout("icon");
    // Last resort (far below the ~420px floor): the active tab alone, every
    // other tab — Main and Agents included — in `+N`.
    next ??= {
      mode: "icon",
      fixedShown: fixed.filter((s) => s.id === activeId).map((s) => s.id),
      shown: overflowable.filter((s) => s.id === activeId).map((s) => s.id),
      hidden: all.map((s) => s.id).filter((id) => id !== activeId),
      mins,
    };
    const chosen = next;
    setLayout((prev) =>
      prev.mode === chosen.mode &&
      (prev.fixedShown ?? []).join() === (chosen.fixedShown ?? []).join() &&
      prev.shown.join() === chosen.shown.join() &&
      JSON.stringify(prev.mins) === JSON.stringify(chosen.mins)
        ? prev
        : chosen,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specKey]);

  useLayoutEffect(() => {
    compute();
    const root = rootRef.current;
    const m = measureRef.current;
    if (!root || !m || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => compute());
    ro.observe(root);
    ro.observe(m);
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) compute();
    });
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [compute]);

  const hiddenKey = layout.hidden.join();
  useLayoutEffect(() => {
    onOverflowChange(paneId, layout.hidden);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneId, hiddenKey]);

  const specById = new Map(all.map((s) => [s.id, s]));
  const hiddenSpecs = layout.hidden.map((id) => specById.get(id)).filter(Boolean) as TabSpec[];

  const select = (id: string) => onSelect(id);
  const renderTab = (spec: TabSpec) => {
    const isPin = spec.id.startsWith("pin:");
    const childId = isPin ? spec.id.slice(4) : null;
    return (
      <TabBody
        key={spec.id}
        spec={spec}
        active={spec.id === activeId}
        mode={fixed.includes(spec) ? layout.mode : layout.mode === "regular" ? "regular" : "compact"}
        onClick={(el) => (spec.id === STRIP_ID_AGENTS ? onToggleAgents(el) : select(spec.id))}
        onClose={() => onClose(spec.id)}
        onUnpin={childId ? () => onUnpin(childId) : undefined}
        onDragStart={
          spec.draggable && onTabDragStart && spec.id !== STRIP_ID_AGENTS
            ? (e) => onTabDragStart(spec.id, e)
            : undefined
        }
        buttonRef={spec.id === STRIP_ID_AGENTS ? (el) => onAgentsAnchor(paneId, el) : undefined}
      />
    );
  };

  return (
    <Box
      ref={rootRef}
      role="tablist"
      data-ui-work-tab-strip={paneId}
      data-ui-strip-compact={layout.mode !== "regular" ? layout.mode : undefined}
      data-ui-strip-hidden={String(layout.hidden.length)}
      sx={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: uiSize(3),
        flex: 1,
        minWidth: 0,
        overflow: "hidden",
      }}
    >
      {fixed
        .filter((spec) => !layout.fixedShown || layout.fixedShown.includes(spec.id))
        .map((spec, i, shownFixed) => (
          <React.Fragment key={spec.id}>
            {renderTab(spec)}
            {!layout.fixedShown && (i === shownFixed.length - 1 || shownFixed.length > 1) ? (
              <Separator />
            ) : null}
          </React.Fragment>
        ))}
      {layout.shown.map((id) => {
        const spec = specById.get(id);
        return spec ? renderTab(spec) : null;
      })}
      {hiddenSpecs.length > 0 ? (
        <ButtonBase
          ref={(el: HTMLButtonElement | null) => {
            overflowBtnRef.current = el;
            onOverflowAnchor(paneId, el);
          }}
          data-ui-work-tab-overflow={paneId}
          aria-label={`${String(hiddenSpecs.length)} more tabs (␣WO)`}
          title={`${String(hiddenSpecs.length)} more tabs · ␣WO`}
          onClick={(e) => onToggleOverflow(e.currentTarget)}
          sx={{
            position: "relative",
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(24),
            pl: uiSize(6),
            pr: uiSize(4),
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            border: `1px solid ${overflowOpen ? tokens.accent.softBorder : tokens.border.subtle}`,
            bgcolor: overflowOpen ? tokens.accent.softBg : tokens.surface.panel,
            color: tokens.text.secondary,
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.sm,
            fontWeight: 650,
            mr: uiSize(3),
          }}
        >
          {`+${String(hiddenSpecs.length)}`}
          {/* L51: the full slot whenever it fits; the corner badge only in the
              last-resort layout. No caret: the keycap already says "menu". */}
          {layout.fixedShown ? (
            <CornerKey k="O" active={overflowOpen} />
          ) : (
            <Keycap keys="␣WO" size="xs" state={overflowOpen ? "active" : inScope ? "available" : "inactive"} />
          )}
        </ButtonBase>
      ) : null}

      {/* Hidden measurement layer: natural and compact widths at the live scale. */}
      <Box
        ref={measureRef}
        aria-hidden
        data-ui-strip-measure=""
        sx={{
          position: "absolute",
          left: 0,
          top: 0,
          width: "max-content",
          height: 0,
          overflow: "hidden",
          visibility: "hidden",
          pointerEvents: "none",
          display: "flex",
          alignItems: "center",
        }}
      >
        <Box
          component="span"
          data-measure-ch=""
          sx={{ display: "inline-block", width: "9ch", fontSize: UI_TYPE.md, flexShrink: 0 }}
        />
        <Separator measure />
        <Box
          component="span"
          data-measure-overflow=""
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: uiSize(4),
            height: uiSize(24),
            pl: uiSize(6),
            pr: uiSize(4),
            border: "1px solid transparent",
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.sm,
            fontWeight: 650,
            mr: uiSize(3),
          }}
        >
          +99
          <Keycap keys="␣WO" size="xs" />
        </Box>
        {all.map((spec) => (
          <React.Fragment key={spec.id}>
            <TabBody spec={spec} active={spec.id === activeId} mode="regular" measure />
            <TabBody spec={spec} active={spec.id === activeId} mode="compact" measure />
            {fixed.includes(spec) ? (
              <TabBody spec={spec} active={spec.id === activeId} mode="icon" measure />
            ) : null}
          </React.Fragment>
        ))}
      </Box>

      <Popper
        open={overflowOpen && hiddenSpecs.length > 0}
        anchorEl={overflowBtnRef.current}
        placement="bottom-end"
        modifiers={[{ name: "offset", options: { offset: [0, 4] } }]}
        sx={{ zIndex: 1300 }}
      >
        <ClickAwayListener onClickAway={onCloseOverflow}>
          <Box
            role="menu"
            data-ui-work-tab-overflow-menu={paneId}
            data-desktop-keys="own"
            sx={{
              minWidth: uiSize(220),
              maxWidth: uiSize(320),
              p: uiSize(4),
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              boxShadow: tokens.shadow.overlay,
            }}
          >
            {hiddenSpecs.map((spec, i) => {
              const cursor = i === overflowCursor;
              return (
                <ButtonBase
                  key={spec.id}
                  role="menuitem"
                  onClick={() => {
                    onCloseOverflow();
                    if (spec.id === STRIP_ID_AGENTS && overflowBtnRef.current)
                      onToggleAgents(overflowBtnRef.current);
                    else select(spec.id);
                  }}
                  sx={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: uiSize(7),
                    px: uiSize(8),
                    py: uiSize(6),
                    justifyContent: "flex-start",
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    bgcolor: cursor ? tokens.surface.selected : "transparent",
                    color: spec.id === activeId ? tokens.accent.main : tokens.text.primary,
                  }}
                >
                  <Box component="span" sx={{ display: "inline-flex", color: tokens.text.muted }}>
                    {spec.glyph}
                  </Box>
                  <Box
                    component="span"
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      textAlign: "left",
                      fontSize: UI_TYPE.md,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {spec.label}
                  </Box>
                  {spec.pinned ? (
                    <PushPinOutlined sx={{ fontSize: uiSize(11.5), color: tokens.text.muted }} />
                  ) : null}
                  {cursor ? <Keycap keys="↵" size="xs" state="active" /> : null}
                </ButtonBase>
              );
            })}
            <Box
              sx={{
                display: "flex",
                gap: uiSize(8),
                px: uiSize(8),
                pt: uiSize(6),
                pb: uiSize(2),
                fontSize: UI_TYPE.sm,
                color: tokens.text.muted,
                alignItems: "center",
              }}
            >
              <Keycap keys="J K" size="xs" /> move <Keycap keys="↵" size="xs" /> open{" "}
              <Keycap keys="Esc" size="xs" /> close
            </Box>
          </Box>
        </ClickAwayListener>
      </Popper>
    </Box>
  );
}

// ── Pane-header actions (L51) ────────────────────────────────────────────────

export interface PaneActionSpec {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly shortcut: string;
  readonly onClick: () => void;
  readonly active?: boolean | undefined;
  /** Secondary actions collapse into `⋯` when the header is tight. */
  readonly secondary?: boolean | undefined;
}

/**
 * Pane-header actions. Wide: `ChromeAction` chips with full keycaps. Tight:
 * icon buttons with a corner keycap (last key of the chord; the chord in the
 * tooltip), and secondary actions inside `⋯`, whose slot is the Window group
 * `␣W` (every entry shows its own chord).
 */
export function PaneHeaderActions({
  actions,
  tight,
  inScope,
}: {
  actions: readonly PaneActionSpec[];
  tight: boolean;
  inScope: boolean;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  if (!tight) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(3), flexShrink: 0 }}>
        {actions.map((a) => (
          <ChromeAction
            key={a.id}
            label={a.label}
            icon={a.icon}
            shortcut={a.shortcut}
            active={a.active}
            inScope={inScope}
            onClick={a.onClick}
          />
        ))}
      </Box>
    );
  }
  const primary = actions.filter((a) => !a.secondary);
  const secondary = actions.filter((a) => a.secondary);
  const iconButton = (
    key: string,
    label: string,
    icon: ReactNode,
    corner: string,
    onClick: (el: HTMLElement) => void,
    active?: boolean,
  ) => (
    <Tooltip key={key} title={label} disableInteractive>
      <ButtonBase
        aria-label={label}
        data-ui-pane-action-tight={key}
        onClick={(e) => {
          e.stopPropagation();
          onClick(e.currentTarget);
        }}
        sx={{
          position: "relative",
          width: uiSize(26),
          height: uiSize(24),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
          bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
          color: active ? tokens.accent.main : tokens.text.secondary,
          flexShrink: 0,
          "&:hover": { color: tokens.text.primary, borderColor: tokens.border.strong },
        }}
      >
        {icon}
        <CornerKey k={corner} active={active || inScope} />
      </ButtonBase>
    </Tooltip>
  );
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(5), flexShrink: 0, pr: uiSize(3) }}>
      {secondary.length > 0
        ? iconButton(
            "more",
            `More pane actions (␣W): ${secondary.map((a) => `${a.label} ${a.shortcut}`).join(", ")}`,
            <MoreHorizOutlined sx={{ fontSize: uiSize(13.5) }} />,
            "W",
            (el) => setMoreAnchor(el),
            Boolean(moreAnchor),
          )
        : null}
      {primary.map((a) =>
        iconButton(a.id, `${a.label} · ${a.shortcut}`, a.icon, lastKey(a.shortcut), () => a.onClick(), a.active),
      )}
      <Popper open={Boolean(moreAnchor)} anchorEl={moreAnchor} placement="bottom-end" sx={{ zIndex: 1300 }}>
        <ClickAwayListener onClickAway={() => setMoreAnchor(null)}>
          <Box
            role="menu"
            sx={{
              mt: uiSize(4),
              minWidth: uiSize(200),
              p: uiSize(4),
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              boxShadow: tokens.shadow.overlay,
            }}
          >
            {secondary.map((a) => (
              <ButtonBase
                key={a.id}
                role="menuitem"
                onClick={() => {
                  setMoreAnchor(null);
                  a.onClick();
                }}
                sx={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: uiSize(8),
                  px: uiSize(8),
                  py: uiSize(6),
                  justifyContent: "flex-start",
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  color: tokens.text.primary,
                  "&:hover": { bgcolor: tokens.surface.hover },
                }}
              >
                <Box component="span" sx={{ display: "inline-flex", color: tokens.text.muted }}>
                  {a.icon}
                </Box>
                <Box component="span" sx={{ flex: 1, textAlign: "left", fontSize: UI_TYPE.md }}>
                  {a.label}
                </Box>
                <Keycap keys={a.shortcut} size="xs" />
              </ButtonBase>
            ))}
          </Box>
        </ClickAwayListener>
      </Popper>
    </Box>
  );
}
