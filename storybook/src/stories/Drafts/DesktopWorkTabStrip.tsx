import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, ButtonBase, ClickAwayListener, Popper, Tooltip } from "@mui/material";
import { FrontHandOutlined, MoreHorizOutlined, PushPinOutlined } from "@mui/icons-material";
import {
  ChromeAction,
  DropdownCaret,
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
  UI_WEIGHT,
} from "@cowboy/web/ui";
import { AgentKindGlyph, AgentStateGlyph, type AgentChild } from "./DesktopAgentsGroup";

/*
 * Work-pane tab strip: `[mark ␣C] │ [⬡ n ◌ · chips… ␣G] │ pinned children · artifact tabs │ +N`.
 *
 * Space first, fold only when short (L63). Every visible tab keeps its full
 * inline keycap; there are no corner keycap badges anywhere (L51 revised).
 *
 * - Artifact tabs shrink from their natural width to a minimum readable width
 *   (glyph + ~8 characters, measured in the live font so it follows the global
 *   scale, L50); when the strip still cannot fit, the rightmost ones fold into
 *   `+N ␣WO`. Titles are never cut to stubs; the selected tab stays visible.
 * - Leftover room goes to the Agents group, which expands inline (L53/L63):
 *   sub-chips for the children that matter most (needs you → running → most
 *   recent done) with `+n` for the rest, then counts in words, then the plain
 *   `Agents 7`. Artifact tabs win the room first; Agents never pushes one into
 *   `+N`.
 * - Main and Agents carry no words: Main is the session's Provider mark + `␣C`;
 *   Agents is one glyph cluster (hub glyph, attention dot, count, spinner)
 *   + `␣G`. A viewed child shows `⬡ › <kind glyph> <name>`, and sheds the name
 *   only when tight.
 * - Last resort (far below the ~420px pane floor): the selected tab alone plus
 *   `+N ␣WO`; Main and Agents fold into that menu, which lists every entry with
 *   its own key (`␣C`, `␣G`). Folding whole controls keeps every visible keycap
 *   whole, which a corner badge or a hidden key would not.
 */

export const STRIP_ID_MAIN = "conv";
export const STRIP_ID_AGENTS = "agents";
export const pinStripId = (childId: string) => `pin:${childId}`;

const isCount = (badge: string | undefined): badge is string =>
  Boolean(badge && /^\d+$/.test(badge));

/** Minimum readable title: ~8 characters plus the ellipsis (L50). */
const MIN_LABEL_CHARS = 9;

interface TabSpec {
  readonly id: string;
  /** Measurement key for this variant (defaults to `id`). */
  readonly variant?: string | undefined;
  readonly glyph?: ReactNode;
  /** Non-shrinking text before the label (`Agents ›`). */
  readonly prefix?: string | undefined;
  readonly label: string;
  /** Glyph only: the title lives in the tooltip (Main when tight). */
  readonly iconOnly?: boolean | undefined;
  readonly title: string;
  /** Inline content outside the tab button (Agents sub-chips: their own buttons). */
  readonly inline?: ReactNode;
  readonly trailing?: ReactNode;
  /** The tab's own slot, listed in the `+N` menu when the tab folds. */
  readonly shortcut?: string | undefined;
  readonly italic?: boolean | undefined;
  readonly closable?: boolean | undefined;
  readonly pinned?: boolean | undefined;
  readonly attention?: boolean | undefined;
  readonly draggable?: boolean | undefined;
}

const measureKeyOf = (spec: TabSpec) => spec.variant ?? spec.id;

function TabBody({
  spec,
  active,
  measure,
  minWidthPx,
  onClick,
  onClose,
  onUnpin,
  onDragStart,
  buttonRef,
}: {
  spec: TabSpec;
  active: boolean;
  measure?: boolean | undefined;
  /** Measured readable minimum (glyph, keys, ~8 characters of title). */
  minWidthPx?: number | undefined;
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
  const iconOnly = Boolean(spec.iconOnly) && Boolean(spec.glyph);
  const showClose = active && spec.closable && !spec.pinned && !iconOnly;
  const split = spec.inline !== undefined && spec.inline !== null;
  const buttonSx = {
    minWidth: 0,
    height: "100%",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: uiSize(5),
    borderRadius: "inherit",
    color: active ? tokens.text.primary : tokens.text.secondary,
    fontFamily: UI_FONT_FAMILY.ui,
  } as const;
  const trailingButton = split ? (
    <ButtonBase
      tabIndex={-1}
      aria-hidden
      title={spec.title}
      onClick={(e) => onClick?.(e.currentTarget)}
      sx={{ ...buttonSx, flexShrink: 0, pl: uiSize(2), pr: uiSize(5) }}
    >
      {spec.trailing}
    </ButtonBase>
  ) : null;
  return (
    <Box
      data-ui-work-tab={measure ? undefined : spec.id}
      data-measure-tab={measure ? measureKeyOf(spec) : undefined}
      data-ui-tab-variant={measure ? undefined : measureKeyOf(spec)}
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
        "@media (hover: hover)": {
          "&:hover": { bgcolor: active ? activeBg : tokens.surface.hover },
        },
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
          ...buttonSx,
          flex: split ? "0 1 auto" : 1,
          pl: uiSize(7),
          pr: split ? uiSize(4) : showClose || spec.pinned ? uiSize(2) : uiSize(7),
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
            minWidth:
              spec.label.length <= MIN_LABEL_CHARS ? "auto" : `${String(MIN_LABEL_CHARS)}ch`,
            fontSize: UI_TYPE.md,
            fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
            fontStyle: spec.italic ? "italic" : "normal",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {spec.label}
        </Box>
        {split ? null : spec.trailing}
      </ButtonBase>
      {split ? (
        <>
          {spec.inline}
          {trailingButton}
        </>
      ) : null}
      {spec.pinned ? (
        <Tooltip title="Return to Agents (␣GP)" disableInteractive>
          <ButtonBase
            data-ui-tab-unpin={spec.id}
            aria-label={`Return ${spec.label} to Agents (␣GP)`}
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

/** Agents sub-chip: kind glyph, short name, status glyph; click views the child. */
function AgentSubChip({
  child,
  measure,
  onOpen,
}: {
  child: AgentChild;
  measure?: boolean | undefined;
  onOpen?: ((childId: string) => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const needs = child.state === "approval" || child.state === "failed";
  return (
    <ButtonBase
      data-ui-agent-chip={measure ? undefined : child.id}
      data-ui-agent-chip-state={measure ? undefined : child.state}
      tabIndex={-1}
      title={`${child.title} · ${child.provider}${child.model ? ` · ${child.model}` : ""} — view it (␣G lists all)`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen?.(child.id);
      }}
      sx={{
        flexShrink: 0,
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(4),
        height: uiSize(20),
        pl: uiSize(5),
        pr: uiSize(5),
        ml: uiSize(3),
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        border: `1px solid ${needs ? tokens.tones.warning.border : tokens.border.subtle}`,
        bgcolor: tokens.surface.panel,
        color: tokens.text.secondary,
        fontFamily: UI_FONT_FAMILY.ui,
        fontSize: UI_TYPE.sm,
        fontWeight: UI_WEIGHT.medium,
        "&:hover": {
          color: tokens.text.primary,
          borderColor: tokens.border.strong,
          bgcolor: tokens.surface.hover,
        },
      }}
    >
      <AgentKindGlyph kind={child.kind} size={11.5} tone={tokens.text.muted} />
      <Box
        component="span"
        sx={{
          maxWidth: "16ch",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {child.shortTitle}
      </Box>
      <AgentStateGlyph state={child.state} size={11} />
    </ButtonBase>
  );
}

/** Children worth a sub-chip, most important first: needs you, running, most recent done. */
function chipOrder(children: readonly AgentChild[]): AgentChild[] {
  const needs = children.filter((c) => c.state === "approval" || c.state === "failed");
  const running = children.filter((c) => c.state === "running");
  const done = children
    .filter((c) => c.state === "done")
    .slice()
    .sort((x, y) => (y.finishedAtMs ?? y.startedAtMs) - (x.finishedAtMs ?? x.startedAtMs));
  return [...needs, ...running, ...done];
}

/** Most sub-chips the Agents group ever shows inline; the rest are `+n`. */
const MAX_AGENT_CHIPS = 4;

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
  /** The Main session's Provider mark (identifies it better than a generic glyph). */
  mainMark?: ReactNode;
  /** The Main session's title, for the tooltip. */
  mainTitle?: string | undefined;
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
  /** An Agents sub-chip was clicked: view that child in this pane. */
  onOpenChild: (childId: string) => void;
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
    shortcut: item.shortcut,
    italic: item.preview,
    closable: item.closable,
    draggable: true,
    trailing: (
      <>
        {item.dirty ? (
          <Box
            component="span"
            sx={{ color: tokens.accent.main, fontWeight: UI_WEIGHT.heading, fontSize: UI_TYPE.sm }}
          >
            •
          </Box>
        ) : null}
        {isCount(item.badge) ? <Count n={item.badge} /> : null}
        {item.shortcut ? <Keycap keys={item.shortcut} size="xs" /> : null}
      </>
    ),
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
        fontWeight: UI_WEIGHT.strong,
        fontVariantNumeric: "tabular-nums",
        color: tokens.text.muted,
        flexShrink: 0,
      }}
    >
      {n}
    </Box>
  );
}

/** Main variants, richest first. */
type MainVariant = "regular" | "compact";
/** Agents variants, richest first: `chips4`…`chips1`, `counts`, `plain`, `compact`. */
type AgentsVariant = `chips${number}` | "counts" | "plain" | "compact";

interface StripLayout {
  readonly main: MainVariant;
  readonly agents: AgentsVariant;
  /** Last resort: fixed tabs still drawn (only the active one, if fixed). */
  readonly fixedShown?: readonly string[] | undefined;
  readonly shown: readonly string[];
  readonly hidden: readonly string[];
  /** Measured readable minimum per measurement key. */
  readonly mins: Readonly<Record<string, number>>;
}

export function WorkTabStrip({
  paneId,
  main,
  mainMark,
  mainTitle,
  agents,
  pinnedChildren,
  artifacts,
  activeId,
  onSelect,
  onToggleAgents,
  onOpenChild,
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
  // D-02: leader slots are global (L70) — never scope-dimmed here; Keycap decides.
  const keyState = (on: boolean) => (on ? ("active" as const) : undefined);

  // ── Main: Provider mark + `␣C`, no word (the mark names the session) ──
  const mainVariants: Partial<Record<MainVariant, TabSpec>> = {};
  if (main) {
    const slot = main.shortcut ?? "␣C";
    const spec: TabSpec = {
      id: STRIP_ID_MAIN,
      variant: `${STRIP_ID_MAIN}@regular`,
      glyph: mainMark ?? main.icon,
      label: main.label,
      iconOnly: true,
      title: `Main session${mainTitle ? ` · ${mainTitle}` : ""} (${slot})`,
      shortcut: slot,
      draggable: true,
      trailing: <Keycap keys={slot} size="xs" state={keyState(activeId === STRIP_ID_MAIN)} />,
    };
    mainVariants.regular = spec;
    mainVariants.compact = { ...spec, variant: `${STRIP_ID_MAIN}@compact` };
  }

  // ── Agents: glyph cluster, no word; space first (L63) ──
  const agentsVariants: { key: AgentsVariant; spec: TabSpec }[] = [];
  if (agents) {
    const kids = agents.children;
    const viewed = agents.viewed;
    const nRunning = kids.filter((c) => c.state === "running").length;
    const nNeeds = kids.filter((c) => c.state === "approval" || c.state === "failed").length;
    const others = chipOrder(kids.filter((c) => c.id !== viewed?.id));
    // L68: the Agents group drops its list down in place → caret before the key.
    const slot = (
      <>
        <DropdownCaret open={agents.open} />
        <Keycap keys="␣G" size="xs" state={keyState(agents.open)} />
      </>
    );
    const words = [
      nRunning > 0 ? `${String(nRunning)} running` : null,
      nNeeds > 0 ? `${String(nNeeds)} needs you` : null,
    ].filter(Boolean);
    /** Hub glyph + attention dot (top-right) + count numeral + spinner, one cluster. */
    const cluster = (
      <Box
        component="span"
        data-ui-agents-cluster=""
        sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3) }}
      >
        <Box component="span" sx={{ position: "relative", display: "inline-flex", lineHeight: 0 }}>
          <AgentKindGlyph kind="group" size={13} />
          {nNeeds > 0 ? (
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
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.xs,
            fontWeight: UI_WEIGHT.strong,
            fontVariantNumeric: "tabular-nums",
            color: tokens.text.secondary,
            lineHeight: 1,
          }}
        >
          {String(kids.length)}
        </Box>
        {nRunning > 0 ? <LoadingMark size={10} label="An agent is running" /> : null}
        {viewed ? (
          <>
            <Box
              component="span"
              sx={{ fontSize: UI_TYPE.md, color: tokens.text.muted, lineHeight: 1 }}
            >
              ›
            </Box>
            <AgentKindGlyph kind={viewed.kind} size={13} />
          </>
        ) : null}
      </Box>
    );
    const base = {
      id: STRIP_ID_AGENTS,
      glyph: cluster,
      // A viewed child keeps its name; the group alone is its glyph cluster.
      label: viewed ? viewed.shortTitle : "Agents",
      iconOnly: !viewed,
      title: `${viewed ? `Agents › ${viewed.title}` : "Agents"} · ${String(kids.length)} children${
        words.length > 0 ? ` · ${words.join(" · ")}` : ""
      } (␣G)`,
      shortcut: "␣G",
    } satisfies TabSpec;
    const muted = (text: string) => (
      <Box
        component="span"
        sx={{ flexShrink: 0, fontSize: UI_TYPE.sm, color: tokens.text.muted, whiteSpace: "nowrap" }}
      >
        {text}
      </Box>
    );
    for (let n = Math.min(MAX_AGENT_CHIPS, others.length); n >= 1; n -= 1) {
      const rest = others.length - n;
      agentsVariants.push({
        key: `chips${String(n)}` as AgentsVariant,
        spec: {
          ...base,
          variant: `${STRIP_ID_AGENTS}@chips${String(n)}`,
          inline: (
            <Box
              component="span"
              data-ui-agent-chips=""
              sx={{ display: "inline-flex", alignItems: "center", flexShrink: 0 }}
            >
              {others.slice(0, n).map((c) => (
                <AgentSubChip key={c.id} child={c} onOpen={onOpenChild} />
              ))}
            </Box>
          ),
          trailing: (
            <>
              {rest > 0 ? (
                <Box
                  component="span"
                  title={`${String(rest)} more in Agents (␣G)`}
                  sx={{
                    flexShrink: 0,
                    fontFamily: UI_FONT_FAMILY.mono,
                    fontSize: UI_TYPE.xs,
                    fontWeight: UI_WEIGHT.strong,
                    color: tokens.text.muted,
                  }}
                >
                  {`+${String(rest)}`}
                </Box>
              ) : null}
              {slot}
            </>
          ),
        },
      });
    }
    if (words.length > 0)
      agentsVariants.push({
        key: "counts",
        spec: {
          ...base,
          variant: `${STRIP_ID_AGENTS}@counts`,
          trailing: (
            <>
              {nRunning > 0 ? (
                <>
                  {muted("·")}
                  {muted(`${String(nRunning)} running`)}
                </>
              ) : null}
              {nNeeds > 0 ? (
                <>
                  {muted("·")}
                  <FrontHandOutlined
                    sx={{ fontSize: uiSize(12), color: tokens.tones.warning.fg, flexShrink: 0 }}
                  />
                  {muted(`${String(nNeeds)} needs you`)}
                </>
              ) : null}
              {slot}
            </>
          ),
        },
      });
    agentsVariants.push({
      key: "plain",
      spec: { ...base, variant: `${STRIP_ID_AGENTS}@plain`, trailing: slot },
    });
    // Only a viewed child has words left to shed (its name).
    if (viewed)
      agentsVariants.push({
        key: "compact",
        spec: { ...base, variant: `${STRIP_ID_AGENTS}@compact`, iconOnly: true, trailing: slot },
      });
  }

  const overflowable: TabSpec[] = [
    ...pinnedChildren.map(
      (c): TabSpec => ({
        id: pinStripId(c.id),
        glyph: <AgentKindGlyph kind={c.kind} size={13} />,
        label: c.shortTitle,
        title: `${c.title} · pinned out of Agents (␣GP returns it)`,
        pinned: true,
        attention: c.state === "approval" || c.state === "failed",
        trailing: c.state === "running" ? <LoadingMark size={10} /> : null,
      }),
    ),
    ...artifacts.map((a) => artifactSpec(a, tokens)),
  ];
  const fixedIds = [...(main ? [STRIP_ID_MAIN] : []), ...(agents ? [STRIP_ID_AGENTS] : [])];
  const measureSpecs: TabSpec[] = [
    ...Object.values(mainVariants),
    ...agentsVariants.map((v) => v.spec),
    ...overflowable,
  ];
  const specKey =
    measureSpecs.map((s) => `${measureKeyOf(s)}|${s.prefix ?? ""}|${s.label}`).join("§") +
    `|${activeId}|${agents?.children.map((c) => `${c.id}:${c.state}`).join(",") ?? ""}`;

  // ── Measurement → layout ──
  const [layout, setLayout] = useState<StripLayout>({
    main: "regular",
    agents: "plain",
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
    /** Outer width including horizontal margins. */
    const outer = (el: HTMLElement | null, fallback: number) => {
      if (!el) return fallback;
      const cs = getComputedStyle(el);
      return el.offsetWidth + (parseFloat(cs.marginLeft) || 0) + (parseFloat(cs.marginRight) || 0);
    };
    const sepW = outer(m.querySelector("[data-measure-sep]"), 1) + gap;
    const overflowW = outer(m.querySelector("[data-measure-overflow]"), 40) + gap;
    const widthCache = new Map<string, number>();
    const minOf = (key: string): number => {
      const hit = widthCache.get(key);
      if (hit !== undefined) return hit;
      const el = m.querySelector(`[data-measure-tab="${CSS.escape(key)}"]`) as HTMLElement | null;
      if (!el) return 0;
      const label = el.querySelector("[data-tab-label]") as HTMLElement | null;
      const lw = label?.offsetWidth ?? 0;
      const w = Math.ceil(el.offsetWidth - lw + Math.min(lw, ch));
      widthCache.set(key, w);
      return w;
    };
    const seps = (fixedIds.length > 0 ? 1 : 0) + (fixedIds.length > 1 ? 1 : 0);
    const fixedW = (mv: MainVariant, av: AgentsVariant) =>
      (main ? minOf(`${STRIP_ID_MAIN}@${mv}`) + gap : 0) +
      (agents ? minOf(`${STRIP_ID_AGENTS}@${av}`) + gap : 0) +
      seps * sepW;
    const activeIdx = overflowable.findIndex((s) => s.id === activeId);
    const pick = (k: number): string[] => {
      const ids = overflowable.slice(0, k).map((s) => s.id);
      if (activeIdx >= k && k > 0) ids[k - 1] = overflowable[activeIdx]!.id;
      return ids;
    };
    /** Most artifact tabs that fit beside this Main/Agents pair, or -1. */
    const fit = (mv: MainVariant, av: AgentsVariant): number => {
      const base = fixedW(mv, av);
      for (let k = overflowable.length; k >= 0; k -= 1) {
        const need =
          base +
          pick(k).reduce((n, id) => n + minOf(id) + gap, 0) +
          (k < overflowable.length ? overflowW : 0);
        if (need <= avail) return k;
      }
      return -1;
    };
    // Rungs from widest to narrowest (ties keep the richer one first), so
    // shedding is monotonic: fewer chips → counts → plain → compact.
    const agentKeys = agentsVariants
      .map((v, i) => ({ key: v.key, i, w: minOf(`${STRIP_ID_AGENTS}@${v.key}`) }))
      .sort((x, y) => y.w - x.w || x.i - y.i)
      .map((v) => v.key);
    const done = (mv: MainVariant, av: AgentsVariant, k: number): StripLayout => {
      const ids = pick(k);
      return {
        main: mv,
        agents: av,
        shown: ids,
        hidden: overflowable.map((s) => s.id).filter((id) => !ids.includes(id)),
        mins: {},
      };
    };
    // Artifact tabs claim the room first (shedding words before folding a
    // tab, L27); the leftover goes to the richest Agents variant, then to
    // Main's word. Agents never pushes another tab into `+N`.
    const mainKeys: MainVariant[] = main ? ["regular", "compact"] : ["compact"];
    const kBest = Math.max(-1, ...mainKeys.flatMap((mv) => agentKeys.map((av) => fit(mv, av))));
    let next: StripLayout | null = null;
    if (kBest >= 0)
      outer: for (const av of agentKeys.length > 0 ? agentKeys : ["plain" as const])
        for (const mv of mainKeys)
          if (fit(mv, av) >= kBest) {
            next = done(mv, av, kBest);
            break outer;
          }
    if (!next) {
      // Last resort: the selected tab alone; Main and Agents fold into `+N`
      // with every other tab (each listed there with its own key). Below even
      // that (a pane far under the ~420px floor), only `+N ␣WO` remains: its
      // menu lists every tab, the selected one included, each with its key.
      const narrowAgents = agentKeys[agentKeys.length - 1] ?? "plain";
      const activeKey =
        activeId === STRIP_ID_MAIN
          ? `${STRIP_ID_MAIN}@compact`
          : activeId === STRIP_ID_AGENTS
            ? `${STRIP_ID_AGENTS}@${narrowAgents}`
            : activeId;
      const allIds = [...fixedIds, ...overflowable.map((s) => s.id)];
      const fitsActive = minOf(activeKey) + gap + overflowW <= avail;
      next = fitsActive
        ? {
            main: "compact",
            agents: narrowAgents,
            fixedShown: fixedIds.filter((id) => id === activeId),
            shown: overflowable.filter((s) => s.id === activeId).map((s) => s.id),
            hidden: allIds.filter((id) => id !== activeId),
            mins: {},
          }
        : {
            main: "compact",
            agents: narrowAgents,
            fixedShown: [],
            shown: [],
            hidden: allIds,
            mins: {},
          };
    }
    const mins: Record<string, number> = {};
    for (const spec of measureSpecs) mins[measureKeyOf(spec)] = minOf(measureKeyOf(spec));
    const chosen: StripLayout = { ...next, mins };
    setLayout((prev) =>
      prev.main === chosen.main &&
      prev.agents === chosen.agents &&
      (prev.fixedShown ?? []).join() === (chosen.fixedShown ?? []).join() &&
      prev.shown.join() === chosen.shown.join() &&
      prev.hidden.join() === chosen.hidden.join() &&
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

  const mainSpec = mainVariants[layout.main] ?? mainVariants.regular;
  const agentsSpec =
    agentsVariants.find((v) => v.key === layout.agents)?.spec ??
    agentsVariants.find((v) => v.key === "plain")?.spec ??
    agentsVariants[agentsVariants.length - 1]?.spec;
  const fixed: TabSpec[] = [...(mainSpec ? [mainSpec] : []), ...(agentsSpec ? [agentsSpec] : [])];
  const specById = new Map([...fixed, ...overflowable].map((s) => [s.id, s]));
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
        minWidthPx={layout.mins[measureKeyOf(spec)]}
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
      data-ui-strip-level={`${layout.main}/${layout.agents}${layout.fixedShown ? "/last-resort" : ""}`}
      data-ui-strip-hidden={String(layout.hidden.length)}
      sx={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: uiSize(3),
        flex: 1,
        minWidth: 0,
        // L50: a strip that still cannot fit scrolls (wheel), never clips a key.
        overflowX: "auto",
        overflowY: "hidden",
        scrollbarWidth: "none",
        "&::-webkit-scrollbar": { display: "none" },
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
            fontWeight: UI_WEIGHT.strong,
            mr: uiSize(3),
          }}
        >
          {`+${String(hiddenSpecs.length)}`}
          {/* The full slot, always (L63). No caret: the keycap already says "menu" (L62). */}
          <DropdownCaret open={overflowOpen} />
          <Keycap keys="␣WO" size="xs" state={keyState(overflowOpen)} />
        </ButtonBase>
      ) : null}

      {/* Hidden measurement layer: every variant's natural width at the live scale.
          A zero-size clip keeps it out of the strip's scroll range. */}
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 0,
          height: 0,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <Box
          ref={measureRef}
          data-ui-strip-measure=""
          sx={{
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
              fontWeight: UI_WEIGHT.strong,
              mr: uiSize(3),
            }}
          >
            +99
            <DropdownCaret />
            <Keycap keys="␣WO" size="xs" />
          </Box>
          {measureSpecs.map((spec) => (
            <TabBody key={measureKeyOf(spec)} spec={spec} active={spec.id === activeId} measure />
          ))}
        </Box>
      </Box>

      <Popper
        open={overflowOpen && hiddenSpecs.length > 0}
        anchorEl={overflowBtnRef.current}
        placement="bottom-end"
        modifiers={[{ name: "offset", options: { offset: [0, 4] } }]}
        sx={{ zIndex: 1300 }}
      >
        {/* L72/D-09: a press outside closes; a press on the `+N` trigger is left
            to the trigger (it toggles shut instead of close-then-reopen). */}
        <ClickAwayListener
          mouseEvent="onMouseDown"
          touchEvent="onTouchStart"
          onClickAway={(event) => {
            if (overflowBtnRef.current?.contains(event.target as Node)) return;
            onCloseOverflow();
          }}
        >
          <Box
            role="menu"
            data-ui-work-tab-overflow-menu={paneId}
            data-desktop-keys="own"
            data-ui-exclusive-layer=""
            sx={{
              fontFamily: UI_FONT_FAMILY.ui,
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
                    fontFamily: UI_FONT_FAMILY.ui,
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
                  {spec.shortcut ? <Keycap keys={spec.shortcut} size="xs" /> : null}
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

// ── Pane-header actions (L51 revised, L63) ───────────────────────────────────

export interface PaneActionSpec {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly shortcut: string;
  readonly onClick: () => void;
  readonly active?: boolean | undefined;
  /** Secondary actions fold into `⋯` first when the header is tight. */
  readonly secondary?: boolean | undefined;
}

/**
 * Pane-header actions, space first (L63). Wide: every action is a
 * `ChromeAction` chip with its full keycap. Tight: secondary actions fold into
 * `⋯ ␣W` (the Window group, whose menu lists each entry with its own chord) and
 * the primary ones stay full chips. Tighter (`fold="all"`): every action folds
 * into `⋯ ␣W`. Never a corner keycap badge.
 */
export function PaneHeaderActions({
  actions,
  fold,
  inScope,
}: {
  actions: readonly PaneActionSpec[];
  fold: "none" | "secondary" | "all";
  inScope: boolean;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const moreRef = useRef<HTMLSpanElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuCursor, setMenuCursor] = useState(0);
  const menuG = useRef(0);
  const folded =
    fold === "none" ? [] : fold === "all" ? actions : actions.filter((a) => a.secondary);
  // K-11: the `⋯ ␣W` menu takes focus and runs the list grammar.
  useEffect(() => {
    if (!moreAnchor) return;
    setMenuCursor(0);
    requestAnimationFrame(() => menuRef.current?.focus({ preventScroll: true }));
  }, [moreAnchor]);
  const closeMenu = () => {
    setMoreAnchor(null);
    moreRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
  };
  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    const last = Math.max(0, folded.length - 1);
    const gArmed = menuG.current > 0 && Date.now() - menuG.current < 1000;
    menuG.current = 0;
    e.preventDefault();
    e.stopPropagation();
    if (gArmed) {
      if (k === "g") setMenuCursor(0);
      return;
    }
    if (k === "g") {
      if (!e.repeat) menuG.current = Date.now();
    } else if (k === "G" || k === "End") setMenuCursor(last);
    else if (k === "Home") setMenuCursor(0);
    else if (k === "j" || k === "ArrowDown") setMenuCursor((c) => Math.min(last, c + 1));
    else if (k === "k" || k === "ArrowUp") setMenuCursor((c) => Math.max(0, c - 1));
    else if (k === "Enter" || k === "l") {
      const a = folded[menuCursor];
      closeMenu();
      a?.onClick();
    } else if (k === "Escape" || k === "h") closeMenu();
  };
  const inline = actions.filter((a) => !folded.includes(a));
  return (
    <Box
      data-ui-pane-actions={fold}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(3),
        flexShrink: 0,
        // The shared PaneHeader still sheds ChromeAction keycaps below ~420px
        // (L47, superseded): this header folds whole actions instead, so every
        // chip it shows keeps its full keycap (L51, L63).
        "& [data-ui-chrome-action] [data-ui-keycap]": { display: "flex !important" },
      }}
    >
      {folded.length > 0 ? (
        <Box component="span" ref={moreRef} sx={{ display: "inline-flex" }}>
          <ChromeAction
            label={`More pane actions: ${folded.map((a) => `${a.label} ${a.shortcut}`).join(", ")}`}
            icon={<MoreHorizOutlined sx={{ fontSize: uiSize(13.5) }} />}
            shortcut="␣W"
            active={Boolean(moreAnchor)}
            dropdown={moreAnchor ? "open" : true}
            inScope={inScope}
            onClick={() => setMoreAnchor((prev) => (prev ? null : moreRef.current))}
          />
        </Box>
      ) : null}
      {inline.map((a) => (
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
      <Popper
        open={Boolean(moreAnchor)}
        anchorEl={moreAnchor}
        placement="bottom-end"
        sx={{ zIndex: 1300 }}
      >
        <ClickAwayListener
          mouseEvent="onMouseDown"
          touchEvent="onTouchStart"
          onClickAway={(event) => {
            // D-09: the `⋯` trigger toggles itself; no close-then-reopen flicker.
            if (moreRef.current?.contains(event.target as Node)) return;
            setMoreAnchor(null);
          }}
        >
          <Box
            ref={menuRef}
            role="menu"
            tabIndex={-1}
            data-ui-pane-actions-menu=""
            data-ui-exclusive-layer=""
            onKeyDown={onMenuKey}
            sx={{
              outline: "none",
              mt: uiSize(4),
              minWidth: uiSize(200),
              p: uiSize(4),
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${String(UI_RADIUS.panel)}px`,
              boxShadow: tokens.shadow.overlay,
              fontFamily: UI_FONT_FAMILY.ui,
            }}
          >
            {folded.map((a, i) => (
              <ButtonBase
                key={a.id}
                role="menuitem"
                tabIndex={-1}
                onMouseMove={() => setMenuCursor(i)}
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
                  fontFamily: UI_FONT_FAMILY.ui,
                  bgcolor: i === menuCursor ? tokens.surface.selected : "transparent",
                  "&:hover": { bgcolor: tokens.surface.hover },
                }}
              >
                <Box component="span" sx={{ display: "inline-flex", color: tokens.text.muted }}>
                  {a.icon}
                </Box>
                <Box
                  component="span"
                  sx={{ flex: 1, textAlign: "left", fontSize: UI_TYPE.md, fontWeight: UI_WEIGHT.medium }}
                >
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
