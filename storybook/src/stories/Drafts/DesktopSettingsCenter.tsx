/**
 * Desktop Settings & Control Center (requirement L55).
 *
 * A workspace-size modal (the window minus a fixed 24px margin): section list
 * left, setting rows right. One flat row model drives everything — search,
 * vim motions, mnemonics, reset and the modified dot — so every production
 * setting (parity doc §2) is reachable with the same grammar:
 *
 *   /  search all sections (n/N next/prev match, Esc clears)
 *   1–8, [ ]  sections        J/K  rows (gg/G ends, Ctrl-D/U half page)
 *   H/L  change value now      Enter  toggle / open picker / run / expand
 *   letter  jump to that row's mnemonic        u  reset to default
 *   Shift-J/K  reorder (layout lists)          ?  key help      Esc  back/close
 *
 * Complex editors (Vim config, Super-agent projects, review routing, provider
 * accounts, machine inventory) expand inline as child rows of their parent row,
 * walked with the same J/K/H/L/Enter grammar.
 */
import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, ButtonBase, Tooltip } from "@mui/material";
import {
  AccountBalanceWalletOutlined,
  AccountCircleOutlined,
  AccountTreeOutlined,
  AddOutlined,
  AltRouteOutlined,
  AppsOutlined,
  ArrowCircleUpOutlined,
  AutoAwesomeOutlined,
  AutorenewOutlined,
  BiotechOutlined,
  BugReportOutlined,
  BuildOutlined,
  CachedOutlined,
  CallMadeOutlined,
  ChevronRightRounded,
  CleaningServicesOutlined,
  ClearAllOutlined,
  CloudOutlined,
  CodeOutlined,
  ColorLensOutlined,
  ComputerOutlined,
  ContrastOutlined,
  DarkModeOutlined,
  DashboardCustomizeOutlined,
  DataObjectOutlined,
  DataUsageOutlined,
  DateRangeOutlined,
  DeleteOutlineOutlined,
  DescriptionOutlined,
  DevicesOutlined,
  ErrorOutlineOutlined,
  ExtensionOutlined,
  FilterListOutlined,
  FingerprintOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  FolderSpecialOutlined,
  FontDownloadOutlined,
  FormatIndentIncreaseOutlined,
  FormatSizeOutlined,
  GroupsOutlined,
  HelpOutlineOutlined,
  HistoryOutlined,
  HubOutlined,
  ImageOutlined,
  InsightsOutlined,
  KeyOutlined,
  KeyboardOutlined,
  KeyboardTabOutlined,
  KeyboardReturnOutlined,
  LabelOutlined,
  LaptopMacOutlined,
  LightModeOutlined,
  LockClockOutlined,
  LockOutlined,
  LoginOutlined,
  LogoutOutlined,
  ManageSearchOutlined,
  MemoryOutlined,
  MonitorHeartOutlined,
  NotesOutlined,
  NotificationsOutlined,
  OpenInBrowserOutlined,
  PaletteOutlined,
  PauseCircleOutlined,
  PaymentsOutlined,
  PersonOutlineOutlined,
  PlaceOutlined,
  PsychologyOutlined,
  QuestionAnswerOutlined,
  RateReviewOutlined,
  ReceiptLongOutlined,
  RefreshOutlined,
  RepeatOutlined,
  ReportProblemOutlined,
  RestartAltOutlined,
  ScheduleOutlined,
  ScienceOutlined,
  SearchRounded,
  SecurityOutlined,
  SendOutlined,
  SettingsBackupRestoreOutlined,
  SmartToyOutlined,
  SpaceBarOutlined,
  StopCircleOutlined,
  StorefrontOutlined,
  SyncOutlined,
  SystemUpdateAltOutlined,
  TaskAltOutlined,
  TerminalOutlined,
  TimerOutlined,
  TuneOutlined,
  UnfoldMoreOutlined,
  VibrationOutlined,
  ViewStreamOutlined,
  VisibilityOutlined,
  VolumeUpOutlined,
  VpnKeyOutlined,
  WrapTextOutlined,
} from "@mui/icons-material";
import {
  FONT_SCALE_DEFAULT,
  FONT_SCALE_PRESETS,
  PADDING_DEFAULT,
  PADDING_PRESETS,
  nearestPreset,
  setFontScale,
  setFontVariant,
  setPadding,
  useReadingSettings,
} from "@cowboy/web/readingSettings";
import { DEFAULT_FONT_ID, FONT_PRESETS, getFontPreset } from "@cowboy/web/fonts";
import { ProviderMark } from "@cowboy/web/components";
import {
  Action,
  CacheImpactConfirm,
  CacheImpactMark,
  type CacheImpactSession,
  ChoiceMenu,
  defaultThemeId,
  FirstLineGlyph,
  FocusFrame,
  Keycap,
  KeyScope,
  OpensChevron,
  Overlay,
  Progress,
  StatusGlyph,
  Text,
  UI_DEFAULT_ROOT_PX,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  needsCacheConfirm,
  resolvedTheme,
  setThemeForAppearance,
  setThemeMode,
  themeForAppearance,
  useThemeSettings,
  useUiTokens,
  type ThemeMode,
  type CacheImpactChange,
  type CacheImpactState,
  type UiTone,
  KeyClaim,
  ModalLayer,
  UI_CHIP_LABEL,
  UI_WEIGHT,
} from "@cowboy/web/ui";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";
import { useTheme } from "@mui/material";
import { DesktopThemePicker } from "./DesktopThemePicker";
import {
  getLeaderPanelPlacement,
  LEADER_PANEL_PLACEMENTS,
  setLeaderPanelPlacement,
  useLeaderPanelPlacement,
  type LeaderPanelPlacement,
} from "./leaderPanelPlacement";
import {
  ATTENTION_RETURN_OPTIONS,
  getAttentionReturn,
  setAttentionReturn,
  useAttentionReturn,
  type AttentionReturn,
} from "./attentionReturn";
import {
  DEMO_PROVIDERS,
  DEMO_PROVIDER_IDS,
  DEMO_SUBSCRIPTIONS,
  presetModel,
  type DemoProviderId,
} from "../../fixtures/providerFacts";
import { DEMO_NOW } from "../../runtime/mockCowboyFixtures";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { projectQuotas } from "./desktopCockpitData";
import {
  CARD_RESERVED,
  SettingsConfirm,
  SettingsDetailCard,
  SettingsItemCard,
  assignCardLabels,
  type CardFact,
  type CardFacts,
  type ConfirmFacts,
} from "./DesktopSettingsCards";

// ---------------------------------------------------------------------------
// Public contract (kept from the previous DesktopKeyboardModals settings modal)
// ---------------------------------------------------------------------------

export type SettingsSectionId =
  | "appearance"
  | "editor"
  | "notifications"
  | "agents"
  | "providers"
  | "machines"
  | "usage"
  | "account";

export interface DesktopWorkspaceModalProps {
  initialSection?: SettingsSectionId | "themes" | "review" | undefined;
  /**
   * Legacy A/B switch. The section list now adapts to the available width
   * (rail when it fits, top tabs when narrow), so this is only a hint:
   * `tabs` keeps working as before and is no longer forced.
   */
  navLayout?: "tabs" | "rail" | undefined;
  /** @deprecated The accent-colour grid is replaced by theme slots (L60). */
  selectedThemeId?: string | undefined;
  providerUpdateAvailable?: boolean | undefined;
  /** @deprecated The accent-colour grid is replaced by theme slots (L60). */
  onSelectTheme?: ((themeId: string) => void) | undefined;
  /** Opens the theme picker on the Dark or Light slot (`␣UT`). */
  onOpenThemePicker?: ((slot: "dark" | "light") => void) | undefined;
  onApplyProviderUpdate?: (() => void) | undefined;
  onReloadRuntime?: (() => void) | undefined;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

// ---------------------------------------------------------------------------
// Row model
// ---------------------------------------------------------------------------

type SettingValue = string | boolean;

interface SettingOption {
  readonly id: string;
  readonly label: string;
  /** Short trigger text (defaults to label). */
  readonly short?: string | undefined;
  readonly detail?: string | undefined;
  readonly icon?: ReactNode | undefined;
}

type SettingKind = "toggle" | "choice" | "action" | "info" | "text" | "panel";

interface SettingDef {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
  readonly glyph: ReactNode;
  readonly kind: SettingKind;
  /** Extra search words (production label, storage name, synonyms). */
  readonly keywords?: string | undefined;
  /** Preferred mnemonic letter. */
  readonly key?: string | undefined;
  /** Value-store key when it differs from `id` (per agent-kind scoping). */
  readonly storeKey?: string | undefined;
  readonly options?: readonly SettingOption[] | undefined;
  /** Ordered sets clamp at the ends under H/L; unordered sets wrap. */
  readonly ordered?: boolean | undefined;
  readonly defaultValue?: SettingValue | undefined;
  /** Wired rows read/write a real store instead of the local mock state. */
  readonly read?: (() => SettingValue) | undefined;
  readonly write?: ((value: SettingValue) => void) | undefined;
  /** Non-editable trailing reading (info rows, panel summaries). */
  readonly status?: ReactNode | undefined;
  /** Counts toward the section's attention glyph. */
  readonly attention?: boolean | undefined;
  /** Destructive action: always confirmed in a modal (L65). */
  readonly danger?: boolean | undefined;
  readonly actionLabel?: string | undefined;
  readonly actionVariant?: "primary" | "secondary" | "ghost" | undefined;
  readonly onActivate?: (() => void) | undefined;
  /** Text rows. */
  readonly multiline?: boolean | undefined;
  readonly masked?: boolean | undefined;
  readonly placeholder?: string | undefined;
  readonly validate?: ((value: string) => string | undefined) | undefined;
  readonly onSubmit?: ((value: string) => void) | undefined;
  /** Text rows: edits stay a local draft until `↵` submits (Esc discards). */
  readonly staged?: boolean | undefined;
  /** Disabled reason; the row stays visible and reachable. */
  readonly disabled?: string | undefined;
  readonly children?: readonly SettingDef[] | undefined;
  /**
   * Prompt-cache impact (L56). `live`: applies to running sessions, so a change
   * confirms with the warm sessions it affects. `new`: only new sessions see it.
   */
  readonly cacheImpact?: "live" | "new" | undefined;
  /** Which sessions a live change reaches (an agent kind / provider, or all). */
  readonly cacheScope?: DemoProviderId | "all" | undefined;
  /** Why the cache cannot be reused, one clause. */
  readonly cacheReason?: string | undefined;
  /** Children reorder with Shift-J/K. */
  readonly onReorder?: ((childId: string, delta: -1 | 1) => void) | undefined;
  /**
   * Two-level card item (Providers, Machines, Accounts): level 1 draws this
   * card; `↵` / `L` / `'`+label opens its detail card with the actionable children.
   */
  readonly card?: CardFacts | undefined;
  /** Read-only readings of a card item, shown in its detail card. */
  readonly details?: readonly CardFact[] | undefined;
  /** Mnemonic of a child inside its detail card. */
  readonly cardKey?: string | undefined;
  /** Interrupting / destructive: opens the confirm modal first (L65). */
  readonly confirm?: ConfirmFacts | undefined;
  /** Toggles: the value that needs the confirm (e.g. pausing). */
  readonly confirmWhen?: SettingValue | undefined;
  /** Opens a modal or another view: ends with `OpensChevron` (L68). */
  readonly opens?: boolean | undefined;
}

interface SettingsSection {
  readonly id: SettingsSectionId;
  readonly title: string;
  readonly shortTitle: string;
  readonly caption: string;
  readonly glyph: ReactNode;
  readonly rows: readonly SettingDef[];
}

interface FlatRow {
  readonly def: SettingDef;
  readonly sectionId: SettingsSectionId;
  readonly depth: 0 | 1;
  readonly parentId?: string | undefined;
  /** Mnemonic (top-level rows only). */
  readonly mnemonic?: string | undefined;
  /** While searching: the row itself matches (parents of matching children are context only). */
  readonly isMatch?: boolean | undefined;
}

/** Vim motions and grammar letters never become mnemonics. */
const RESERVED_LETTERS = new Set(["g", "h", "j", "k", "l", "n", "u"]);

function assignMnemonics(rows: readonly SettingDef[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const row of rows) {
    const words = row.label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const candidates = [
      ...(row.key ? [row.key.toLowerCase()] : []),
      ...words.map((w) => w[0] ?? ""),
      ...row.label.toLowerCase().replace(/[^a-z]/g, ""),
      ..."abcdefimopqrstvwxyz",
    ];
    const pick = candidates.find((c) => /^[a-z]$/.test(c) && !used.has(c) && !RESERVED_LETTERS.has(c));
    if (pick) {
      used.add(pick);
      out.set(row.id, pick);
    }
  }
  return out;
}

function searchTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function matchesTerms(haystack: string, terms: readonly string[]): boolean {
  const lower = haystack.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

const g14 = { fontSize: uiSize(14) } as const;

// ---------------------------------------------------------------------------
// Small visual pieces
// ---------------------------------------------------------------------------

function Highlight({ text, terms }: { text: string; terms: readonly string[] }): React.JSX.Element {
  const tokens = useUiTokens();
  if (!terms.length) return <>{text}</>;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <Box
            key={i}
            component="mark"
            sx={{
              bgcolor: tokens.tones.warning.bg,
              color: "inherit",
              borderRadius: `${String(UI_RADIUS.tail)}px`,
              boxShadow: `0 0 0 1px ${tokens.tones.warning.border}`,
            }}
          >
            {part}
          </Box>
        ) : (
          <React.Fragment key={i}>{part}</React.Fragment>
        ),
      )}
    </>
  );
}

/** A tone-coloured glyph whose meaning lives in the tooltip (status is a glyph, L20/L48). */
function ToneGlyph({
  tone,
  label,
  icon,
}: {
  tone: UiTone;
  label: string;
  icon: React.ComponentType<{ sx?: object }>;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const Icon = icon;
  return (
    <Tooltip title={label} placement="bottom" disableInteractive>
      <Box component="span" role="img" aria-label={label} sx={{ display: "inline-flex" }}>
        <Icon sx={{ fontSize: uiSize(13), color: tone === "neutral" ? tokens.text.muted : tokens.tones[tone].fg }} />
      </Box>
    </Tooltip>
  );
}

function SettingSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled: boolean;
  label: string;
  onToggle: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <ButtonBase
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      tabIndex={-1}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      sx={{
        position: "relative",
        width: uiSize(28),
        height: uiSize(16),
        borderRadius: "99px",
        flexShrink: 0,
        bgcolor: checked ? tokens.accent.main : tokens.surface.canvas,
        border: `1px solid ${checked ? tokens.accent.main : tokens.border.strong}`,
        opacity: disabled ? 0.45 : 1,
        transition: "background-color 120ms ease, border-color 120ms ease",
      }}
    >
      <Box
        component="span"
        sx={{
          position: "absolute",
          top: "50%",
          left: checked ? `calc(100% - ${uiSize(13)})` : uiSize(2),
          width: uiSize(11),
          height: uiSize(11),
          mt: `calc(${uiSize(11)} / -2)`,
          borderRadius: "50%",
          bgcolor: checked ? tokens.accent.contrastText : tokens.text.muted,
          transition: "left 120ms ease",
        }}
      />
    </ButtonBase>
  );
}

function SegmentedChoice({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string;
  options: readonly SettingOption[];
  disabled: boolean;
  onChange: (next: string) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      role="radiogroup"
      sx={{
        display: "inline-flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "2px",
        p: "2px",
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${tokens.border.subtle}`,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <ButtonBase
            key={opt.id}
            role="radio"
            aria-checked={active}
            disabled={disabled}
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              onChange(opt.id);
            }}
            sx={{
              height: uiSize(20),
              px: uiSize(8),
              gap: uiSize(4),
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: active ? tokens.accent.softBg : "transparent",
              color: active ? tokens.accent.fg : tokens.text.secondary,
              boxShadow: active ? `inset 0 0 0 1px ${tokens.accent.softBorder}` : "none",
              fontFamily: UI_FONT_FAMILY.ui,
              ...UI_CHIP_LABEL,
              whiteSpace: "nowrap",
              "&:hover": { color: tokens.text.primary },
            }}
          >
            {opt.icon}
            {opt.short ?? opt.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

/** Seven-colour strip of the slot's real theme: canvas, panel, text, accent, success, warning, error. */
function ThemeSwatches({ themeId, slot }: { themeId: string; slot: "dark" | "light" }): React.JSX.Element {
  const tokens = useUiTokens();
  const t = resolvedTheme(themeForAppearance(slot, themeId)).nested;
  const colours = [
    t.surface.canvas,
    t.surface.panel,
    t.text.primary,
    t.accent.solid,
    t.status.success.solid,
    t.status.warning.solid,
    t.status.error.solid,
  ];
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: "inline-flex",
        borderRadius: `${String(UI_RADIUS.tail)}px`,
        overflow: "hidden",
        border: `1px solid ${tokens.border.strong}`,
        flexShrink: 0,
      }}
    >
      {colours.map((c, i) => (
        <Box key={i} component="span" sx={{ width: uiSize(9), height: uiSize(14), bgcolor: c }} />
      ))}
    </Box>
  );
}

function Meter({ label, value, tone }: { label: string; value: number; tone?: UiTone | undefined }): React.JSX.Element {
  return (
    <Box sx={{ width: uiSize(96), flexShrink: 0 }}>
      <Progress value={value} label={label} tone={tone} showPercent />
    </Box>
  );
}

function MonoValue({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <Text role="mono" tone="secondary" tabular sx={{ fontSize: UI_TYPE.sm, whiteSpace: "nowrap" }}>
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------------------
// Width in design px (root 10.4px = 65% font scale), for scale-correct layout
// ---------------------------------------------------------------------------

function useDesignWidth(ref: React.RefObject<HTMLElement | null>, fontScale: number): number {
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = (): void => {
      const rootPx =
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || UI_DEFAULT_ROOT_PX;
      setWidth((el.clientWidth * UI_DEFAULT_ROOT_PX) / rootPx);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, fontScale]);
  return width;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const RAIL_DESIGN_PX = 272;
const ROWS_MAX_DESIGN_PX = 840;

export function DesktopWorkspaceModal({
  initialSection = "appearance",
  providerUpdateAvailable = true,
  onOpenThemePicker,
  onApplyProviderUpdate,
  onReloadRuntime,
  onClose,
  onNotify,
}: DesktopWorkspaceModalProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [ownPickerSlot, setOwnPickerSlot] = useState<"dark" | "light" | null>(null);
  useLeaderPanelPlacement();
  useAttentionReturn();
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const { snapshot } = useDesktopCockpitData();
  const reading = useReadingSettings();
  // Theme rows read the app's real theme runtime (the same store the picker and
  // production Settings write). The document itself is themed by the app root,
  // so no second `useThemeMode()` effect is installed here.
  const themeSettings = useThemeSettings();

  // ---- local mock state (non-wired rows) ---------------------------------
  const [values, setValues] = useState<Record<string, SettingValue>>({});
  const [updateApplied, setUpdateApplied] = useState(false);
  const [clientReloaded, setClientReloaded] = useState(false);
  const [agentKind, setAgentKind] = useState<DemoProviderId>("claude-code");
  const [layoutOrder, setLayoutOrder] = useState(["usage", "machines", "cache", "logs"]);
  const [projects, setProjects] = useState([
    { id: "columbus", profile: "columbus-fleet", preset: "Astra Max", coordinator: "Columbus planning" },
    { id: "cowboy", profile: "cowboy-desktop", preset: "Fable Max", coordinator: "Cockpit v4 design" },
  ]);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  /** Staged text rows (API keys): the draft applies only on ↵. */
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const dropDraft = (id: string): void =>
    setDrafts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

  const hasProviderUpdate = providerUpdateAvailable && !updateApplied;

  const get = (def: SettingDef): SettingValue | undefined =>
    def.read ? def.read() : (values[def.storeKey ?? def.id] ?? def.defaultValue);
  const set = (def: SettingDef, value: SettingValue): void => {
    if (def.write) def.write(value);
    else setValues((prev) => ({ ...prev, [def.storeKey ?? def.id]: value }));
  };
  const local = (key: string, fallback: SettingValue): SettingValue => values[key] ?? fallback;

  // ---- fixture readings ---------------------------------------------------
  const main = snapshot.sessions.find((s) => s.id === COCKPIT_IDS.main);
  const quotaAccounts = projectQuotas(snapshot);
  const allUsage = [...snapshot.timelines.values()].flatMap((events) =>
    events.flatMap((event) => (event.kind === "turn_end" && event.usage ? [event.usage] : [])),
  );
  const inputTokens = allUsage.reduce((sum, row) => sum + row.input_tokens, 0);
  const cacheTokens = allUsage.reduce((sum, row) => sum + (row.cached_input_tokens ?? 0), 0);
  const cachePct = inputTokens ? (100 * cacheTokens) / inputTokens : 0;
  const activeSessions = snapshot.machines.reduce((sum, m) => sum + m.active_sessions, 0);
  const capacity = snapshot.machines.reduce((sum, m) => sum + m.capacity.max_sessions, 0);
  const gib = (n: number): string => (n / 1024 ** 3).toFixed(0);

  // ---- prompt-cache facts (L56) ---------------------------------------------
  // Warm sessions in scope: not trashed/stopped and with a cached prefix on
  // their last turn. Claude keeps a 5 min cache, the others about an hour.
  const warmSessions = (scope: DemoProviderId | "all") =>
    snapshot.sessions
      .filter(
        (s) =>
          s.trashed_at_ms === undefined &&
          !["stopped", "failed", "hibernated"].includes(String(s.status)) &&
          (scope === "all" || s.provider === scope),
      )
      .flatMap((s, i) => {
        const events = snapshot.timelines.get(s.id) ?? [];
        let cached = 0;
        for (const event of events) {
          if (event.kind === "turn_end" && event.usage) cached = event.usage.cached_input_tokens ?? 0;
        }
        if (!cached) return [];
        const claude = s.provider === "claude-code";
        return [
          {
            title: s.title ?? s.id,
            tokens: cached,
            warmMin: claude ? 4 - (i % 4) : 55 - ((7 * i) % 50),
            cost: (cached / 1_000_000) * (claude ? 6.25 : 1.25),
          },
        ];
      });

  const [pendingCache, setPendingCache] = useState<{
    changes: CacheImpactChange[];
    cache: CacheImpactState;
    sessionLabel: string;
    sessions: CacheImpactSession[];
    apply: () => void;
  } | null>(null);

  const confirmCache = (
    changes: CacheImpactChange[],
    scope: DemoProviderId | "all",
    apply: () => void,
  ): void => {
    const warm = warmSessions(scope);
    const cache: CacheImpactState = warm.length
      ? {
          state: "warm",
          cachedTokens: warm.reduce((sum, w) => sum + w.tokens, 0),
          warmFor: `${String(Math.min(...warm.map((w) => w.warmMin)))}m`,
          rewriteCost: `≈ $${warm.reduce((sum, w) => sum + w.cost, 0).toFixed(2)}`,
        }
      : { state: "cold" };
    if (!needsCacheConfirm(changes, cache)) {
      apply();
      return;
    }
    setPendingCache({
      changes,
      cache,
      sessionLabel: "Applies live to running sessions",
      sessions: warm.map((w) => ({
        label: w.title,
        cachedTokens: w.tokens,
        warmFor: `${String(w.warmMin)}m`,
      })),
      apply,
    });
  };

  // ---- section builders ---------------------------------------------------
  const sections: SettingsSection[] = buildSections();

  function buildSections(): SettingsSection[] {
    // Rebuilt every render (cheap): rows close over current values.
    const toggle = (
      id: string,
      label: string,
      description: string,
      glyph: ReactNode,
      defaultValue: boolean,
      extra: Partial<SettingDef> = {},
    ): SettingDef => ({ id, label, description, glyph, kind: "toggle", defaultValue, ...extra });
    const choice = (
      id: string,
      label: string,
      description: string,
      glyph: ReactNode,
      options: readonly SettingOption[],
      defaultValue: string,
      extra: Partial<SettingDef> = {},
    ): SettingDef => ({ id, label, description, glyph, kind: "choice", options, defaultValue, ...extra });
    const action = (
      id: string,
      label: string,
      description: string,
      glyph: ReactNode,
      actionLabel: string,
      onActivate: () => void,
      extra: Partial<SettingDef> = {},
    ): SettingDef => ({ id, label, description, glyph, kind: "action", actionLabel, onActivate, ...extra });
    const info = (
      id: string,
      label: string,
      description: string,
      glyph: ReactNode,
      status: ReactNode,
      extra: Partial<SettingDef> = {},
    ): SettingDef => ({ id, label, description, glyph, kind: "info", status, ...extra });
    const opts = (...labels: string[]): SettingOption[] => labels.map((l) => ({ id: l, label: l }));

    // 1 Appearance & Reading -------------------------------------------------
    // Mode + a Dark and a Light theme slot (L60); the picker itself is owned elsewhere.
    const themeSlot = (slot: "dark" | "light"): SettingDef => {
      const id = slot === "dark" ? themeSettings.darkThemeId : themeSettings.lightThemeId;
      const def = themeForAppearance(slot, id);
      return action(`appearance.theme.${slot}`, slot === "dark" ? "Dark theme" : "Light theme",
        `Used when Mode resolves to ${slot}${isDark === (slot === "dark") ? " · active now" : ""}`,
        slot === "dark" ? <DarkModeOutlined sx={g14} /> : <LightModeOutlined sx={g14} />,
        "Choose",
        () => (onOpenThemePicker ? onOpenThemePicker(slot) : setOwnPickerSlot(slot)),
        {
          opens: true,
          keywords: `theme colour color scheme ${def.name} picker swatch`,
          // `u` resets the slot to its default theme; the dot marks a change.
          defaultValue: defaultThemeId(slot),
          read: () => def.id,
          write: (v) => setThemeForAppearance(slot, String(v)),
          options: [
            { id: def.id, label: def.name },
            { id: defaultThemeId(slot), label: themeForAppearance(slot, defaultThemeId(slot)).name },
          ],
          status: (
            <Stack2>
              <ThemeSwatches themeId={def.id} slot={slot} />
              <Text role="body" tone="secondary" sx={{ whiteSpace: "nowrap", fontSize: UI_TYPE.sm }}>
                {def.name}
              </Text>
            </Stack2>
          ),
        });
    };
    const appearance: SettingDef[] = [
      choice("appearance.mode", "Mode", "Follow the system or pin dark or light", <ContrastOutlined sx={g14} />,
        [
          { id: "system", label: "System" },
          { id: "dark", label: "Dark" },
          { id: "light", label: "Light" },
        ], "system", {
          key: "m",
          keywords: "theme color colour mode palette dark light appearance",
          read: () => themeSettings.mode,
          write: (v) => setThemeMode(String(v) as ThemeMode),
        }),
      themeSlot("dark"),
      themeSlot("light"),
      choice("appearance.iconFamily", "App icon", "Flat or Flow style across 50 curated swatches; follows theme contrast", <AppsOutlined sx={g14} />,
        opts("Flat", "Flow"), "Flow", { keywords: "app icon style gallery 50" }),
      choice("appearance.font", "Reading font", "Transcript prose (fixed 1.6 line height) · The quick brown fox · 快速预览中英排版", <FontDownloadOutlined sx={g14} />,
        FONT_PRESETS.map((p) => ({ id: p.id, label: p.label })),
        DEFAULT_FONT_ID,
        {
          keywords: "typeface serif sans cjk bilingual reading",
          read: () => getFontPreset(reading.fontVariant).id,
          write: (v) => {
            setFontVariant(String(v));
            onNotify(`Reading font → ${getFontPreset(String(v)).label}`);
          },
        }),
      choice("appearance.fontSize", "Font size", "Scales all text and chrome together (50–100%, default 65%)", <FormatSizeOutlined sx={g14} />,
        FONT_SCALE_PRESETS.map((s) => ({ id: String(s), label: `${String(Math.round(s * 100))}%` })),
        String(FONT_SCALE_DEFAULT),
        {
          ordered: true,
          key: "s",
          keywords: "scale zoom density text size",
          read: () => String(nearestPreset(reading.fontScale, FONT_SCALE_PRESETS)),
          write: (v) => setFontScale(Number(v)),
        }),
      choice("appearance.codeFontSize", "Code font size", "Monospace size in code blocks, diffs and tool wells", <TerminalOutlined sx={g14} />,
        ["11", "12", "13", "14", "15"].map((px) => ({ id: px, label: `${px} px` })),
        "13",
        { ordered: true, keywords: "mono code font size diff" }),
      choice("appearance.padding", "Padding", "Transcript and composer side gutter", <FormatIndentIncreaseOutlined sx={g14} />,
        PADDING_PRESETS.map((p) => ({ id: String(p), label: `${String(p)} px` })),
        String(PADDING_DEFAULT),
        {
          ordered: true,
          keywords: "density gutter margin",
          read: () => String(nearestPreset(reading.padding, PADDING_PRESETS)),
          write: (v) => setPadding(Number(v)),
        }),
      choice("appearance.updateMode", "Apply web updates", "Downloads run in the background in either mode; saved on this device", <SystemUpdateAltOutlined sx={g14} />,
        [
          { id: "automatic", label: "Automatically after countdown", short: "Automatic" },
          { id: "manual", label: "When I click Update", short: "Manual" },
        ], "automatic", { keywords: "client update web reload" }),
      choice("appearance.leaderPanel", "Leader panel", "Where the which-key panel opens after the leader key (Space)", <KeyboardOutlined sx={g14} />,
        LEADER_PANEL_PLACEMENTS.map((p) => ({ id: p.id, label: p.label })),
        "bottom-right",
        {
          keywords: "which-key leader space panel position corner",
          read: () => getLeaderPanelPlacement(),
          write: (v) => setLeaderPanelPlacement(String(v) as LeaderPanelPlacement),
        }),
      choice("appearance.countdown", "Update countdown", "0 applies immediately after download", <TimerOutlined sx={g14} />,
        ["0", "3", "5", "10", "30", "60"].map((s) => ({ id: s, label: `${s} s` })),
        "3",
        {
          ordered: true,
          keywords: "delay seconds web update",
          disabled: local("appearance.updateMode", "automatic") === "manual" ? "Only with automatic updates" : undefined,
        }),
      clientReloaded
        ? info("appearance.build", "Web client", "Running the latest build", <RefreshOutlined sx={g14} />,
            <Stack2><StatusGlyph status="done" label="Up to date" size={13} /><MonoValue>v0.48.3</MonoValue></Stack2>)
        : action("appearance.build", "Web client", "v0.48.2 running · v0.48.3 downloaded and ready", <RefreshOutlined sx={g14} />,
            "Reload", () => {
              setClientReloaded(true);
              onNotify("Reloaded Cowboy Web → v0.48.3");
            },
            { attention: true, keywords: "reload version build ⌘R", actionVariant: "primary" }),
    ];

    // 2 Editor & Keys -------------------------------------------------------
    const editor: SettingDef[] = [
      toggle("editor.vim", "Vim keybindings", "Modal editing in the composer and lists (IME-safe)", <KeyboardOutlined sx={g14} />, true),
      choice("editor.leaveInsert", "Leave Insert", "Typed keys that act as Esc; waits for the whole sequence", <KeyboardTabOutlined sx={g14} />,
        [
          { id: "jj", label: "jj" },
          { id: "jk", label: "jk" },
          { id: "kj", label: "kj" },
          { id: "none", label: "Esc only" },
        ], "jj", { disabled: local("editor.vim", true) ? undefined : "Needs Vim keybindings" }),
      choice("editor.attentionReturn", "After answering elsewhere", "After jumping to a waiting request and answering it there: come back (⌃⇧- goes there again) or stay", <KeyboardReturnOutlined sx={g14} />,
        ATTENTION_RETURN_OPTIONS.map((o) => ({ id: o.id, label: o.label })),
        "return",
        {
          keywords: "attention banner jump return jumplist approval go ␣AG ⌃- ⌃⇧-",
          read: () => getAttentionReturn(),
          write: (v) => setAttentionReturn(String(v) as AttentionReturn),
        }),
      {
        id: "editor.vimConfig",
        label: "Vim config",
        description: "map / noremap lines and set timeoutlen=ms",
        glyph: <DescriptionOutlined sx={g14} />,
        kind: "text",
        multiline: true,
        defaultValue: "inoremap jj <Esc>\nnnoremap ; :\nset timeoutlen=1000",
        keywords: "vimrc mapping noremap timeout",
        disabled: local("editor.vim", true) ? undefined : "Needs Vim keybindings",
        validate: (text) => {
          const lines = text.split("\n");
          for (let i = 0; i < lines.length; i += 1) {
            const line = (lines[i] ?? "").trim();
            if (!line || line.startsWith('"')) continue;
            if (/^[nivx]?(nore)?map\s+\S+\s+\S+/.test(line)) continue;
            if (/^set\s+timeoutlen=\d+$/.test(line)) continue;
            return `Line ${String(i + 1)}: unsupported “${line.slice(0, 24)}”`;
          }
          return undefined;
        },
      },
      toggle("editor.source", "Source mode", "Edit the literal Markdown instead of the live preview", <CodeOutlined sx={g14} />, false,
        { keywords: "markdown raw composer ␣UE" }),
      toggle("editor.debug", "Debug mode", "Verbose composer input logs for agents", <BugReportOutlined sx={g14} />, false),
      action("editor.shortcuts", "Shortcut guide", "Every Desktop binding, searchable", <HelpOutlineOutlined sx={g14} />,
        "Open", () => onNotify("Opened the shortcut guide (⌘/)"), { keywords: "keys help keymap", opens: true }),
      {
        id: "editor.reviewDisplay",
        label: "Code Review display",
        description: "Review root, soft wrap, diff context and language intelligence",
        glyph: <RateReviewOutlined sx={g14} />,
        kind: "panel",
        keywords: "review directory soft wrap markdown context whitespace diagnostics inlay semantic",
        status: <MonoValue>8 options</MonoValue>,
        children: [
          {
            id: "review.directory",
            label: "Review directory",
            description: "Inherited from folder Cockpit v4 · empty restores inheritance",
            glyph: <FolderOpenOutlined sx={g14} />,
            kind: "text",
            defaultValue: "/srv/storage/fast0/agent/worktrees/cowboy/storybook-11",
            keywords: "root path worktree",
          },
          toggle("review.softWrap", "Soft wrap", "Wrap long code lines to the pane width", <WrapTextOutlined sx={g14} />, false),
          toggle("review.wrapMarkdown", "Wrap Markdown preview", "Fit code blocks and tables instead of scrolling sideways", <NotesOutlined sx={g14} />, true),
          choice("review.context", "Diff context", "Unchanged lines around each hunk", <UnfoldMoreOutlined sx={g14} />,
            [{ id: "3", label: "3" }, { id: "6", label: "6" }, { id: "12", label: "12" }, { id: "all", label: "All" }], "3", { ordered: true, key: "x" }),
          toggle("review.whitespace", "Whitespace changes", "Include whitespace-only edits in diffs", <SpaceBarOutlined sx={g14} />, false),
          toggle("review.diagnostics", "Diagnostics", "Show LSP errors and warnings", <ReportProblemOutlined sx={g14} />, true),
          toggle("review.inlay", "Inlay hints", "Show inferred types and parameter names", <LabelOutlined sx={g14} />, false),
          toggle("review.semantic", "Semantic highlighting", "Overlay LSP semantic tokens on syntax colours", <ColorLensOutlined sx={g14} />, true),
        ],
      },
    ];

    // 3 Notifications -------------------------------------------------------
    const systemOn = local("notifications.system", true) === true;
    const needsSystem = systemOn ? undefined : "Turn on system notifications";
    const notifications: SettingDef[] = [
      toggle("notifications.system", "System notifications", "Alerts from the installed app when a session needs attention · allowed in macOS", <NotificationsOutlined sx={g14} />, true,
        { keywords: "push permission alerts" }),
      action("notifications.test", "Send test", "Delivers one alert to this device now", <SendOutlined sx={g14} />,
        "Send", () => onNotify("Test notification sent to MacBook Air"), { disabled: needsSystem }),
      toggle("notifications.names", "Show session names", "Include task names on the Lock Screen; off for privacy", <VisibilityOutlined sx={g14} />, false,
        { disabled: needsSystem, keywords: "privacy lock screen" }),
      toggle("notifications.input", "Needs your input", "A tool or an agent call is waiting for your decision", <QuestionAnswerOutlined sx={g14} />, true,
        { disabled: needsSystem, keywords: "notify me when approval permission" }),
      toggle("notifications.failures", "Failures", "A task failed or a session cannot continue normally", <ErrorOutlineOutlined sx={g14} />, true,
        { disabled: needsSystem, keywords: "notify me when error" }),
      toggle("notifications.finished", "Tasks finished", "A subagent or an agent call completed", <TaskAltOutlined sx={g14} />, false,
        { disabled: needsSystem, keywords: "notify me when done complete" }),
      toggle("notifications.sound", "In-app sound", "Play Cowboy's chime when the open app is in the background", <VolumeUpOutlined sx={g14} />, true,
        { keywords: "chime audio delivery" }),
      toggle("notifications.vibration", "In-app vibration", "Use Cowboy haptics when supported by the open app", <VibrationOutlined sx={g14} />, true,
        { keywords: "haptics delivery" }),
    ];

    // Shared readings for the card sections (Providers, Machines, Accounts) ----
    const byName =
      <T,>(name: (item: T) => string) =>
      (a: T, b: T): number =>
        name(a).localeCompare(name(b));
    const toneFor = (remaining: number): UiTone =>
      remaining <= 10 ? "error" : remaining <= 30 ? "warning" : "success";
    const textTone = (remaining: number): "error" | "warning" | "secondary" => {
      const t = toneFor(remaining);
      return t === "error" || t === "warning" ? t : "secondary";
    };
    const quotaWindows = (acc: (typeof quotaAccounts)[number]) =>
      acc.groups
        ? acc.groups.flatMap((g) =>
            g.windows.map((w) => ({ ...w, group: g.label, label: `${g.label} · ${w.windowLabel}` })),
          )
        : acc.summary
          ? [{ ...acc.summary, group: acc.accountName, label: acc.summary.windowLabel }]
          : [];
    /** `5h 74%  W 23%` (group names for multi-group accounts, L24) or the credit balance. */
    const quotaSummary = (accountId: string): ReactNode => {
      const acc = quotaAccounts.find((a) => a.id === accountId);
      if (!acc) return "No reading";
      if (acc.balance) return <MonoValue>{acc.balance}</MonoValue>;
      const multi = (acc.groups?.length ?? 0) > 1;
      return (
        <Box component="span" sx={{ display: "inline-flex", flexWrap: "wrap", columnGap: uiSize(8) }}>
          {quotaWindows(acc).map((w) => (
            <Text key={w.label} role="mono" tabular tone={textTone(w.remaining)} sx={{ fontSize: UI_TYPE.sm, whiteSpace: "nowrap" }}>
              {`${multi ? `${w.group} ` : ""}${w.windowLabel} ${String(w.remaining)}%`}
            </Text>
          ))}
        </Box>
      );
    };
    const cardMark = (Icon: React.ComponentType<{ sx?: object }>): ReactNode => <Icon sx={{ fontSize: uiSize(18) }} />;

    // 4 Providers & Updates -------------------------------------------------
    // Level 1: one card per provider (sorted by name). Level 2 keys:
    // U update · A default account › · M sign-in method · K API key · S sign in
    // again · B manage in browser › · P pause new sessions · T stop units ·
    // C clear state · O sign out · R remove.
    const providerRows: SettingDef[] = [...DEMO_PROVIDER_IDS]
      .sort(byName((pid) => DEMO_PROVIDERS[pid].manifest.display.name))
      .map((pid) => {
        const facts = DEMO_PROVIDERS[pid];
        const manifest = facts.manifest;
        const name = manifest.display.name;
        const sub = DEMO_SUBSCRIPTIONS.accounts.find((a) => a.provider_id === pid);
        const accountName = sub?.label ?? facts.accountLabel;
        const updatable = hasProviderUpdate && main?.provider === pid && Boolean(main.provider_update_available);
        const running = updatable ? (main?.provider_version ?? manifest.version) : manifest.version;
        const latest = main?.provider_update_available?.version ?? manifest.version;
        const p = `providers.${pid}`;
        const apiDefault = pid === "deepseek-harness" ? "api" : "login";
        const method = local(`${p}.method`, apiDefault);
        const signedOut = removed.has(`${p}.signout`);
        const paused = local(`${p}.pause`, false) === true;
        const accountCard = quotaAccounts.some((a) => a.id === facts.account) ? `usage.${facts.account}` : undefined;
        const statusGlyph = updatable ? (
          <ToneGlyph tone="warning" label={`Update available → v${latest}`} icon={ArrowCircleUpOutlined} />
        ) : signedOut ? (
          <StatusGlyph status="waiting" label="Signed out" size={13} />
        ) : paused ? (
          <StatusGlyph status="interrupted" label="New sessions paused" size={13} />
        ) : (
          <StatusGlyph status="done" label="Authenticated · ready" size={13} />
        );
        return {
          id: p,
          label: name,
          description: `${manifest.display.vendor} · ${facts.accountLabel}`,
          glyph: <ProviderMark manifest={manifest} size={14} scaleWithFont="ui" />,
          kind: "panel" as const,
          attention: updatable,
          keywords: `${facts.brand} ${pid} account login plugin`,
          status: (
            <Stack2>
              <MonoValue>{`v${running}`}</MonoValue>
              {statusGlyph}
            </Stack2>
          ),
          card: {
            name,
            mark: <ProviderMark manifest={manifest} size={18} scaleWithFont="ui" />,
            subtitle: manifest.display.vendor,
            version: `v${running}`,
            status: statusGlyph,
            summary: [
              { label: "Account", value: accountName },
              { label: "Quota", value: quotaSummary(facts.account) },
              { label: "Sign-in", value: method === "api" ? "API key" : "Subscription login" },
            ],
            notice: updatable
              ? { tone: "warning", icon: <ArrowCircleUpOutlined />, text: `Update available · v${running} → v${latest} · running sessions keep v${running}` }
              : signedOut
                ? { tone: "error", icon: <LogoutOutlined />, text: "Signed out · sign in again before new sessions can start" }
                : paused
                  ? { tone: "warning", icon: <PauseCircleOutlined />, text: "New sessions paused · running sessions continue" }
                  : undefined,
          },
          details: [
            { label: "Installed versions", value: `v${running} · gen-20261203 · hawk, falcon and OVH` },
            { label: "Default account", value: accountName },
            { label: "Quota", value: quotaSummary(facts.account) },
            { label: "Vendor", value: manifest.display.vendor },
            ...(pid === "claude-code"
              ? [{ label: "Placement guard", value: "OVH-only fail-closed runtime placement enforced" }]
              : []),
          ],
          children: [
            ...(updatable
              ? [
                  action(`${p}.update`, `Update to v${latest}`, `Installs the exact release; running sessions keep v${running} until reload`, <SystemUpdateAltOutlined sx={g14} />,
                    "Update", () => {
                      setUpdateApplied(true);
                      onApplyProviderUpdate?.();
                      onNotify(`Updated ${name} → v${latest} on hawk`);
                    }, { actionVariant: "primary", attention: true, cacheImpact: "new", cardKey: "u" }),
                ]
              : []),
            info(`${p}.versions`, "Installed versions", "hawk, falcon and OVH · lifecycle history", <HistoryOutlined sx={g14} />,
              <MonoValue>{`v${running} · gen-20261203`}</MonoValue>),
            action(`${p}.account`, "Default account", "Named accounts, quota windows and resets", <AccountCircleOutlined sx={g14} />,
              "Open", () => {
                if (accountCard) enterCard("usage", accountCard);
              }, {
                cardKey: "a",
                opens: true,
                status: <MonoValue>{accountName}</MonoValue>,
                disabled: accountCard ? undefined : "No account reading yet",
              }),
            choice(`${p}.method`, "Authorization", "How Cowboy signs in to this provider", <VpnKeyOutlined sx={g14} />,
              [
                { id: "login", label: "Subscription login", short: "Login" },
                { id: "api", label: "API key", short: "API key" },
              ], apiDefault, { cardKey: "m", cacheImpact: "live", cacheScope: pid, cacheReason: "switches the credential running sessions use" }),
            {
              id: `${p}.apiKey`,
              label: "API key",
              description: "Stored on the controller, never sent to the browser again",
              glyph: <KeyOutlined sx={g14} />,
              kind: "text" as const,
              masked: true,
              cardKey: "k",
              defaultValue: pid === "deepseek-harness" ? "sk-ds-••••••••••••4f2a" : "",
              placeholder: "Paste a key",
              // A pasted key applies only on ↵, through the cache confirm (L56).
              staged: true,
              cacheImpact: "live" as const,
              cacheScope: pid,
              cacheReason: "swaps the credential running sessions use",
              disabled: method === "api" ? undefined : "Only with API key authorization",
            },
            action(`${p}.login`, "Sign in again", "Recover an expired or revoked login", <LoginOutlined sx={g14} />,
              "Sign in", () => {
                setRemoved((prev) => {
                  const next = new Set(prev);
                  next.delete(`${p}.signout`);
                  return next;
                });
                onNotify(`Started ${name} login for ${facts.accountLabel}`);
              }, { cardKey: "s" }),
            action(`${p}.browser`, "Manage account", "Open the provider's account page in a remote browser", <OpenInBrowserOutlined sx={g14} />,
              "Open", () => onNotify(`Opened ${facts.brand} account management`),
              { cardKey: "b", opens: true, disabled: sub?.browser_enabled === false ? "No browser management for API accounts" : undefined }),
            toggle(`${p}.pause`, "Pause new sessions", "Fences this account from new work; running sessions continue", <PauseCircleOutlined sx={g14} />, false, {
              cardKey: "p",
              keywords: "admit admission accept fence",
              confirmWhen: true,
              confirm: {
                title: `Pause new sessions on ${name}?`,
                subject: `${accountName} · admission`,
                stops: "New sessions are no longer placed on this account.",
                lost: "Nothing; queued starts wait for another account or for resume.",
                keeps: "Running sessions continue until they finish.",
                confirmLabel: "Pause new sessions",
              },
            }),
            action(`${p}.stop`, "Stop units", "Stop every running unit on this account", <StopCircleOutlined sx={g14} />,
              "Stop", () => onNotify(`Stopped ${name} units on hawk`), {
                cardKey: "t",
                danger: true,
                confirm: {
                  title: `Stop ${name} units?`,
                  subject: `${accountName} · hawk`,
                  stops: "Every running unit on this account stops now; turns in progress are abandoned.",
                  lost: "Unfinished turns and output not yet returned (partial output stays in the log).",
                  keeps: "Sessions on other providers keep running.",
                  confirmLabel: "Stop units",
                },
              }),
            action(`${p}.clear`, "Clear state", "Clear retry fences and cached auth state", <ClearAllOutlined sx={g14} />,
              "Clear", () => onNotify(`Cleared ${name} account state`), {
                cardKey: "c",
                danger: true,
                confirm: {
                  title: `Clear ${name} account state?`,
                  subject: accountName,
                  stops: "Retry fences and cached auth state are cleared.",
                  lost: "Cached sign-in; the next start may ask to sign in again.",
                  keeps: "Running sessions and stored credentials.",
                  confirmLabel: "Clear state",
                },
              }),
            action(`${p}.signout`, "Sign out", "Revoke the login and clear stored credentials", <LogoutOutlined sx={g14} />,
              "Sign out", () => {
                setRemoved((prev) => new Set(prev).add(`${p}.signout`));
                onNotify(`Signed out of ${facts.accountLabel}`);
              }, {
                cardKey: "o",
                danger: true,
                disabled: signedOut ? "Already signed out" : undefined,
                confirm: {
                  title: `Sign out of ${accountName}?`,
                  subject: name,
                  stops: "The login is revoked and stored credentials are cleared.",
                  lost: "New sessions cannot start on this account until you sign in again.",
                  keeps: "Running sessions finish on their current token.",
                  confirmLabel: "Sign out",
                },
              }),
            action(`${p}.remove`, "Remove provider", "Uninstall the plugin from every machine", <DeleteOutlineOutlined sx={g14} />,
              "Remove", () => onNotify(`Removal of ${name} queued`), {
                cardKey: "r",
                danger: true,
                confirm: {
                  title: `Remove ${name}?`,
                  subject: "hawk, falcon and OVH",
                  stops: "The plugin is uninstalled from every machine; its running sessions stop.",
                  lost: "Its installed versions; sessions on it cannot resume until it is installed again.",
                  keeps: "Accounts, transcripts and every other provider.",
                  confirmLabel: "Remove provider",
                },
              }),
          ],
        };
      });
    const providers: SettingDef[] = [
      ...providerRows,
      action("providers.catalog", "Provider catalog", `${String(DEMO_PROVIDER_IDS.length)} installed · catalog synced 12 min ago`, <StorefrontOutlined sx={g14} />,
        "Browse", () => onNotify("Opened the provider catalog"), { keywords: "install discover plugin", opens: true }),
    ];

    // 5 Machines & Placement ------------------------------------------------
    // Level 2 keys: P pause new sessions (drain) · F refresh inventory · R remove registration.
    const machineRows: SettingDef[] = [...snapshot.machines].sort(byName((m) => m.display_name)).map((m) => {
      const r = m.resources;
      const ramPct = r ? Math.round(100 * (1 - r.memory_available_bytes / r.memory_total_bytes)) : 0;
      const mk = `machines.${m.id}`;
      const draining = local(`${mk}.pause`, false) === true;
      const Icon = m.platform === "macos" ? LaptopMacOutlined : m.id === "ovh" ? CloudOutlined : ComputerOutlined;
      const intel =
        m.platform === "macos" ? "sourcekit-lsp · rust-analyzer · tsgo" : "rust-analyzer · gopls · tsgo · nil";
      const sessions = `${String(m.active_sessions)} / ${String(m.capacity.max_sessions)}`;
      const statusGlyph = draining ? (
        <StatusGlyph status="interrupted" label="Draining" size={13} />
      ) : (
        <StatusGlyph status="done" label={m.status === "online" ? "Online" : m.status} size={13} />
      );
      return {
        id: mk,
        label: m.display_name,
        description: `${m.platform} / ${m.architecture}${r ? ` · ${gib(r.memory_total_bytes - r.memory_available_bytes)} / ${gib(r.memory_total_bytes)} GiB` : ""} · ${sessions} sessions${m.local ? " · this controller" : ""}`,
        glyph: <Icon sx={g14} />,
        kind: "panel" as const,
        keywords: "machine inventory resources host",
        status: (
          <Stack2>
            {r ? <Meter label="RAM" value={ramPct} /> : null}
            {statusGlyph}
          </Stack2>
        ),
        card: {
          name: m.display_name,
          mark: cardMark(Icon),
          subtitle: `${m.platform} / ${m.architecture}${m.local ? " · this controller" : ""}`,
          status: statusGlyph,
          summary: [
            ...(r ? [{ label: "", value: <Meter label="RAM" value={ramPct} /> }] : []),
            { label: "Sessions", value: <MonoValue>{sessions}</MonoValue> },
            { label: "Projects", value: <MonoValue>{m.workspaces.length}</MonoValue> },
            { label: "Rollout", value: <MonoValue>{m.workspace_revision}</MonoValue> },
          ],
          notice: draining
            ? { tone: "warning", icon: <PauseCircleOutlined />, text: "Paused for new sessions · live sessions finish here" }
            : undefined,
        },
        details: [
          {
            label: "Resources",
            value: r
              ? `${gib(r.memory_total_bytes - r.memory_available_bytes)} / ${gib(r.memory_total_bytes)} GiB RAM · ${String(r.cpu_count)} CPU · load ${(r.load_1m_milli / 1000).toFixed(2)}`
              : "No reading",
          },
          { label: "Sessions", value: <MonoValue>{sessions}</MonoValue> },
          { label: "Projects", value: m.workspaces.map((w) => w.display_name).join(" · ") },
          { label: "Code intelligence", value: intel },
          { label: "Component rollout", value: `${String(m.components.length)} providers converged · ${m.workspace_revision}` },
        ],
        children: [
          info(`${mk}.projects`, "Projects", m.workspaces.map((w) => w.display_name).join(" · "), <FolderOutlined sx={g14} />,
            <MonoValue>{m.workspaces.length}</MonoValue>),
          info(`${mk}.intel`, "Code intelligence", intel, <DataObjectOutlined sx={g14} />,
            <StatusGlyph status="done" label="Adapters ready" size={13} />),
          info(`${mk}.components`, "Component rollout", `${String(m.components.length)} providers converged · ${m.workspace_revision}`, <SyncOutlined sx={g14} />,
            <StatusGlyph status="done" label="Converged" size={13} />),
          toggle(`${mk}.pause`, "Pause new sessions", "Drains the machine; live sessions finish", <PauseCircleOutlined sx={g14} />, false, {
            cardKey: "p",
            keywords: "accept admit drain",
            confirmWhen: true,
            confirm: {
              title: `Drain ${m.display_name}?`,
              subject: `${sessions} sessions · ${m.platform}`,
              stops: "New sessions are no longer placed on this machine.",
              lost: "Nothing; new work starts on the other machines.",
              keeps: "Live sessions finish here.",
              confirmLabel: "Pause new sessions",
            },
          }),
          action(`${mk}.refresh`, "Refresh inventory", "Recheck projects and versions", <RefreshOutlined sx={g14} />,
            "Refresh", () => onNotify(`Rechecked projects and versions on ${m.display_name}`), { cardKey: "f" }),
          action(`${mk}.delete`, "Remove registration", "Delete from this Cowboy Service", <DeleteOutlineOutlined sx={g14} />,
            "Remove", () => onNotify(`Deleted ${m.display_name} registration`), {
              cardKey: "r",
              danger: true,
              keywords: "delete",
              disabled: m.local ? "The controller cannot remove itself" : undefined,
              confirm: {
                title: `Remove ${m.display_name}?`,
                subject: "Delete from this Cowboy Service",
                stops: "Sessions running there disconnect from this Service.",
                lost: "Its registration; it must enroll again to take work.",
                keeps: "The machine itself, its projects and worktrees.",
                confirmLabel: "Remove registration",
              },
            }),
        ],
      };
    });
    const machines: SettingDef[] = [
      ...machineRows,
      choice("machines.default", "Default machine", "Where new sessions start unless a folder says otherwise", <PlaceOutlined sx={g14} />,
        [{ id: "auto", label: "Auto" }, ...snapshot.machines.map((m) => ({ id: m.id, label: m.display_name }))],
        "auto", { keywords: "placement schedule" }),
      action("machines.reload", "Reload active runtime", "Restart the open session's provider runtime", <RestartAltOutlined sx={g14} />,
        "Reload", () => (onReloadRuntime ? onReloadRuntime() : onNotify("Reloaded the session runtime on hawk")),
        {
          keywords: "restart runtime",
          cacheImpact: "live",
          cacheScope: main && main.provider in DEMO_PROVIDERS ? (main.provider as DemoProviderId) : "all",
          cacheReason: "restarts the runtime; the next turn writes the cache again",
          // Interrupting (L65): confirmed even when the cache is already cold.
          confirm: {
            title: "Reload the active runtime?",
            subject: main?.title ?? "Open session",
            stops: "The running turn and any tool call in flight.",
            lost: "Unsent tool output from the interrupted turn.",
            keeps: "The transcript, queue and drafts.",
            confirmLabel: "Reload",
          },
        }),
    ];

    // 7 Usage & Quotas ------------------------------------------------------
    // Card order locked by D-09/T4.2a: Gemini -> Claude -> GPT -> others.
    // Shares Controller-owned usage data (zero per-tab upstream polling).
    // Level 2 keys: R reset now · A account activity › · P provider ›.
    const USAGE_VENDOR_RANK: Record<string, number> = {
      antigravity: 0,
      "claude-code": 1,
      codex: 2,
      grok: 3,
      "deepseek-harness": 4,
    };
    const accountRows: SettingDef[] = [...quotaAccounts]
      .sort((a, b) => {
        const pidA = DEMO_PROVIDER_IDS.find((id) => DEMO_PROVIDERS[id].account === a.id);
        const pidB = DEMO_PROVIDER_IDS.find((id) => DEMO_PROVIDERS[id].account === b.id);
        const rankA = pidA ? (USAGE_VENDOR_RANK[pidA] ?? 99) : 99;
        const rankB = pidB ? (USAGE_VENDOR_RANK[pidB] ?? 99) : 99;
        return rankA !== rankB ? rankA - rankB : a.accountName.localeCompare(b.accountName);
      })
      .map((acc) => {
      const pid = DEMO_PROVIDER_IDS.find((id) => DEMO_PROVIDERS[id].account === acc.id);
      const facts = pid ? DEMO_PROVIDERS[pid] : undefined;
      const windows = quotaWindows(acc);
      const tightest = windows.reduce<(typeof windows)[number] | undefined>(
        (min, w) => (!min || w.remaining < min.remaining ? w : min),
        undefined,
      );
      const tone: UiTone | undefined = tightest ? toneFor(tightest.remaining) : undefined;
      const u = `usage.${acc.id}`;
      const activity = pid === "codex" ? "212 turns · 9.4M tok" : pid === "claude-code" ? "148 turns · 6.1M tok" : "37 turns · 1.2M tok";
      const statusGlyph =
        tightest && (tone === "error" || tone === "warning") ? (
          <ToneGlyph tone={tone} label={`${tightest.label} · ${String(tightest.remaining)}% left`} icon={ReportProblemOutlined} />
        ) : (
          <StatusGlyph status="done" label={acc.balance ? "Credits available" : "Within limits"} size={13} />
        );
      return {
        id: u,
        label: acc.accountName,
        description: facts?.accountLabel ?? acc.id,
        glyph: facts ? <ProviderMark manifest={facts.manifest} size={14} scaleWithFont="ui" /> : <DataUsageOutlined sx={g14} />,
        kind: "panel" as const,
        attention: tone === "warning" || tone === "error",
        keywords: "quota limit reset window credits account",
        status: tightest ? (
          <Meter label={tightest.windowLabel} value={tightest.remaining} tone={tone} />
        ) : acc.balance ? (
          <MonoValue>{acc.balance}</MonoValue>
        ) : null,
        card: {
          name: acc.accountName,
          mark: facts ? <ProviderMark manifest={facts.manifest} size={18} scaleWithFont="ui" /> : cardMark(DataUsageOutlined),
          subtitle: facts?.accountLabel ?? acc.id,
          status: statusGlyph,
          summary: [
            ...(facts ? [{ label: "Provider", value: facts.manifest.display.name }] : []),
            ...(windows.length
              ? [{ label: "Quota", value: quotaSummary(acc.id) }]
              : acc.balance
                ? [{ label: "Credits", value: <MonoValue>{acc.balance}</MonoValue> }]
                : []),
            ...(tightest?.resetIn ? [{ label: "Next reset", value: <MonoValue>{tightest.resetIn}</MonoValue> }] : []),
            { label: "24 h", value: <MonoValue>{activity}</MonoValue> },
          ],
          notice:
            tightest && tone === "error"
              ? { tone: "error", icon: <ErrorOutlineOutlined />, text: `${tightest.label} almost spent · ${String(tightest.remaining)}% left${tightest.resetIn ? ` · resets in ${tightest.resetIn}` : ""}` }
              : undefined,
        },
        details: [
          ...windows.map((w) => ({
            label: w.label,
            value: (
              <Stack2>
                <Meter label="left" value={w.remaining} tone={toneFor(w.remaining)} />
                <Text role="caption" tone="muted" sx={{ whiteSpace: "nowrap" }}>
                  {w.resetIn ? `Resets in ${w.resetIn}` : "No reset scheduled"}
                </Text>
              </Stack2>
            ),
          })),
          ...(acc.balance ? [{ label: "Credits", value: <MonoValue>{acc.balance}</MonoValue> }] : []),
          ...(pid === "claude-code"
            ? [{ label: "Extra usage", value: <MonoValue>Enabled · $18.40 / $100.00 monthly cap</MonoValue> }]
            : []),
          { label: "Account activity · 24 h", value: <MonoValue>{activity}</MonoValue> },
        ],
        children: [
          ...windows.map((w, i) =>
            info(`${u}.w${String(i)}`, w.label, w.resetIn ? `Resets in ${w.resetIn}` : "No reset scheduled", <ScheduleOutlined sx={g14} />,
              <Meter label="left" value={w.remaining} tone={toneFor(w.remaining)} />),
          ),
          ...(pid === "claude-code"
            ? [
                info(`${u}.extraUsage`, "Claude extra usage", "Pay-as-you-go overflow after 5h/weekly quota · OVH-only placement preserved", <PaymentsOutlined sx={g14} />,
                  <MonoValue>$18.40 / $100</MonoValue>),
                action(`${u}.queryReset`, "Query reset eligibility", "Check live reset availability without spending a reset", <ScheduleOutlined sx={g14} />,
                  "Check", () => onNotify(`Checked reset eligibility for ${acc.accountName}`), { cardKey: "q" }),
              ]
            : []),
          ...(acc.balance
            ? [info(`${u}.credits`, "Credits", "Metered API balance", <PaymentsOutlined sx={g14} />, <MonoValue>{acc.balance}</MonoValue>)]
            : [
                action(`${u}.reset`, "Reset now", "Spend a reset on the tightest window, or schedule one", <RestartAltOutlined sx={g14} />,
                  "Reset", () => onNotify(`Reset requested for ${acc.accountName}`), {
                    cardKey: "r",
                    danger: true,
                    confirm: {
                      title: `Reset ${acc.accountName} now?`,
                      subject: tightest ? `${tightest.label} · ${String(tightest.remaining)}% left` : acc.accountName,
                      stops: "Spends one reset on the tightest window now.",
                      lost: "That reset; the next one follows the provider's schedule.",
                      keeps: "Running sessions continue on this account.",
                      confirmLabel: "Spend reset",
                    },
                  }),
              ]),
          action(`${u}.details`, "Account activity", "Turns, tokens and spend over the last 24 h", <InsightsOutlined sx={g14} />,
            "Open", () => onNotify(`Opened usage logs · ${acc.accountName} · last 24 h`),
            { cardKey: "a", opens: true, status: <MonoValue>{activity}</MonoValue> }),
          ...(pid
            ? [
                action(`${u}.provider`, "Provider", "Version, sign-in and admission for this account", <ExtensionOutlined sx={g14} />,
                  "Open", () => enterCard("providers", `providers.${pid}`),
                  { cardKey: "p", opens: true, status: <MonoValue>{DEMO_PROVIDERS[pid].manifest.display.name}</MonoValue> }),
              ]
            : []),
        ],
      };
    });
    const cardLabel: Record<string, string> = {
      usage: "Usage limits",
      machines: "Machines",
      cache: "Cache metrics",
      logs: "Usage history",
    };
    const usage: SettingDef[] = [
      ...accountRows,
      info("usage.source", "Usage store", "Shared Controller-owned rate-limited snapshots · zero per-tab upstream polling", <CloudOutlined sx={g14} />,
        <StatusGlyph status="done" label="Synced from Controller" size={13} />, { keywords: "service store rate limit polling" }),
      action("usage.refresh", "Refresh usage", "All accounts · updated 2 min ago", <RefreshOutlined sx={g14} />,
        "Refresh", () => onNotify("Refreshed shared Controller usage for all accounts")),
      info("usage.cache", "Cache metrics", inputTokens ? `${(cacheTokens / 1000).toFixed(1)}k of ${(inputTokens / 1000).toFixed(1)}k input tokens served from cache` : "No observed turns", <CachedOutlined sx={g14} />,
        <Meter label="hit" value={cachePct} tone="success" />, { keywords: "prompt cache tokens" }),
      {
        id: "usage.layout",
        label: "Customize layout",
        description: "Reorder or hide the Usage & Info cards (Shift-J/K moves)",
        glyph: <DashboardCustomizeOutlined sx={g14} />,
        kind: "panel",
        keywords: "about info cards order",
        status: <MonoValue>{`${String(layoutOrder.filter((c) => c in cardLabel && local(`usage.layout.${c}`, true)).length)} shown`}</MonoValue>,
        onReorder: (childId, delta) =>
          setLayoutOrder((prev) => {
            const card = childId.replace("usage.layout.", "");
            const i = prev.indexOf(card);
            const j = i + delta;
            if (i < 0 || j < 0 || j >= prev.length) return prev;
            const next = [...prev];
            next[i] = prev[j]!;
            next[j] = card;
            return next;
          }),
        children: layoutOrder
          .filter((card) => card in cardLabel)
          .map((card, i) =>
            toggle(`usage.layout.${card}`, cardLabel[card] ?? card, `Position ${String(i + 1)}`, <ViewStreamOutlined sx={g14} />, true),
          ),
      },
      {
        id: "usage.logs",
        label: "Usage history",
        description: "Per-turn usage logs and filters",
        glyph: <ReceiptLongOutlined sx={g14} />,
        kind: "panel",
        keywords: "logs observability filter",
        children: [
          choice("usage.logs.range", "Time range", "Quick ranges", <DateRangeOutlined sx={g14} />,
            [
              { id: "1h", label: "Last hour", short: "1 h" },
              { id: "24h", label: "Last 24 hours", short: "24 h" },
              { id: "7d", label: "Last 7 days", short: "7 d" },
              { id: "30d", label: "Last 30 days", short: "30 d" },
            ], "24h", { ordered: true }),
          choice("usage.logs.provider", "Provider", "Filter by vendor", <FilterListOutlined sx={g14} />,
            [{ id: "all", label: "All" }, ...DEMO_PROVIDER_IDS.map((id) => ({ id, label: DEMO_PROVIDERS[id].brand }))], "all"),
          action("usage.logs.open", "Open usage logs", "Opens with the filters above", <ReceiptLongOutlined sx={g14} />,
            "Open", () => {
              const range = String(local("usage.logs.range", "24h"));
              const provider = String(local("usage.logs.provider", "all"));
              const rangeLabel = { "1h": "last hour", "24h": "last 24 h", "7d": "last 7 days", "30d": "last 30 days" }[range] ?? range;
              const providerLabel = provider === "all" ? "all providers" : (DEMO_PROVIDERS[provider as DemoProviderId]?.brand ?? provider);
              onNotify(`Opened usage logs · ${providerLabel} · ${rangeLabel}`);
            }, { opens: true }),
        ],
      },
    ];

    // 8 Account, Security & Diagnostics (L86) -------------------------------
    const devices = [
      { id: "mba", label: "MacBook Air · Chrome", detail: "This device · last used now" },
      { id: "iphone", label: "iPhone 16 Pro · Cowboy app", detail: "Native app · last used 14 min ago" },
      { id: "ipad", label: "iPad Pro · Safari", detail: "Browser · last used 3 d ago" },
    ].filter((d) => !removed.has(`device.${d.id}`));
    const passkeys = [
      { id: "touchid", label: "MacBook Air · Touch ID", detail: "Last step-up 14 min ago" },
      { id: "faceid", label: "iPhone 16 Pro · Face ID", detail: "Added Nov 2" },
    ].filter((k) => !removed.has(`passkey.${k.id}`));
    const diagnosticsCards: SettingDef[] = [
      {
        id: "account.diag.runtime",
        label: "Runtime metrics & About",
        description: "Controller version, build digest, CPU/load/disk per Machine",
        glyph: <MemoryOutlined sx={g14} />,
        kind: "panel",
        keywords: "runtime metrics about version uptime disk cpu load diagnostics",
        status: <MonoValue>{`${String(activeSessions)} live`}</MonoValue>,
        card: {
          name: "Runtime metrics & About",
          mark: cardMark(MemoryOutlined),
          subtitle: "Controller v0.48.3 · hawk · schema-2",
          version: "v0.48.3",
          status: <StatusGlyph status="done" label="Healthy" size={13} />,
          summary: [
            { label: "Sessions", value: <MonoValue>{`${String(activeSessions)} / ${String(capacity)}`}</MonoValue> },
            { label: "Machines", value: <MonoValue>{`${String(snapshot.machines.length)} online`}</MonoValue> },
            { label: "Uptime", value: <MonoValue>19 d</MonoValue> },
          ],
        },
        details: [
          { label: "Controller build", value: <MonoValue>v0.48.3 · rev b93b76ed</MonoValue> },
          ...snapshot.machines.map((m) => ({
            label: m.display_name,
            value: m.resources
              ? `${String(m.resources.cpu_count)} CPU · load ${(m.resources.load_1m_milli / 1000).toFixed(2)} · disk ${String(Math.round(100 * (1 - m.resources.disk_available_bytes / m.resources.disk_total_bytes)))}% · up ${String(Math.round(m.resources.uptime_seconds / 86400))} d`
              : "No reading",
          })),
        ],
        children: [
          action("account.diag.runtime.refresh", "Refresh runtime snapshot", "Query fresh CPU, memory and disk readings from every Machine", <RefreshOutlined sx={g14} />,
            "Refresh", () => onNotify("Refreshed runtime metrics across hawk, falcon and OVH"), { cardKey: "f" }),
          action("account.diag.runtime.copy", "Copy diagnostic summary", "Copies version, revision and Machine readings to clipboard", <DescriptionOutlined sx={g14} />,
            "Copy", () => onNotify("Copied runtime summary to clipboard"), { cardKey: "c" }),
        ],
      },
      {
        id: "account.diag.maintenance",
        label: "Session Maintenance",
        description: "Idle worker sleep, memory reclaim, crashed workers and auto-update for sleeping sessions",
        glyph: <BuildOutlined sx={g14} />,
        kind: "panel",
        keywords: "session maintenance hibernate sleep worker reclaim crashed diagnostics",
        status: <StatusGlyph status="done" label="0 crashed workers" size={13} />,
        card: {
          name: "Session Maintenance",
          mark: cardMark(BuildOutlined),
          subtitle: "Worker reclamation & sleeping-session policy",
          status: <StatusGlyph status="done" label="0 crashed workers" size={13} />,
          summary: [
            { label: "Memory reclaim", value: local("account.diag.maint.mem", true) ? "On" : "Off" },
            { label: "Queued", value: <MonoValue>0</MonoValue> },
            { label: "Crashed", value: <MonoValue>0</MonoValue> },
          ],
        },
        details: [
          { label: "Policy", value: "Session history has no worker limit; sleeping sessions adopt updates without starting a worker" },
          { label: "Active workers", value: <MonoValue>{`${String(activeSessions)} running across ${String(snapshot.machines.length)} machines`}</MonoValue> },
        ],
        children: [
          toggle("account.diag.maint.mem", "Sleep idle sessions at low memory", "Reclaims idle workers before host memory pressure hits", <MemoryOutlined sx={g14} />, true, { cardKey: "m" }),
          toggle("account.diag.maint.cap", "Free idle workers for queued messages", "Evicts idle workers when a Machine reaches session capacity", <GroupsOutlined sx={g14} />, true, { cardKey: "q" }),
          toggle("account.diag.maint.autoUpdate", "Update idle Providers automatically", "Sleeping sessions adopt newly installed Provider generations", <SystemUpdateAltOutlined sx={g14} />, true, { cardKey: "u" }),
          action("account.diag.maint.sweep", "Hibernate idle sessions now", "Stops idle worker processes while preserving history, queue and drafts", <PauseCircleOutlined sx={g14} />,
            "Hibernate", () => onNotify("Hibernated idle sessions across enrolled Machines"), {
              cardKey: "z",
              confirm: {
                title: "Hibernate all idle sessions?",
                subject: "Idle workers on hawk, falcon and OVH",
                stops: "Idle worker subprocesses with no running turn.",
                lost: "Nothing; the next prompt transparently wakes the worker.",
                keeps: "Active turns, transcripts, queues and drafts.",
                confirmLabel: "Hibernate idle",
              },
            }),
        ],
      },
      {
        id: "account.diag.telemetry",
        label: "Telemetry Binding",
        description: "Local OTel collector binding, schema-2 audit reader and Service binding mutations",
        glyph: <MonitorHeartOutlined sx={g14} />,
        kind: "panel",
        keywords: "telemetry binding otel clio audit schema-2 observability diagnostics",
        status: <StatusGlyph status="done" label="Bound · schema-2" size={13} />,
        card: {
          name: "Telemetry Binding",
          mark: cardMark(MonitorHeartOutlined),
          subtitle: "Host-local OTel collector · schema-2 audit reader",
          status: <StatusGlyph status="done" label="Bound" size={13} />,
          summary: [
            { label: "Target", value: <MonoValue>clio-local (hawk)</MonoValue> },
            { label: "Audit", value: <MonoValue>schema-2</MonoValue> },
            { label: "Retention", value: <MonoValue>14 d</MonoValue> },
          ],
        },
        details: [
          { label: "Binding state", value: "Independently authorized Service binding · closed production admission" },
          { label: "Audit reader", value: "schema-2 verified · zero pending mutations" },
        ],
        children: [
          action("account.diag.telemetry.inspect", "Inspect binding choices", "Query live Service binding choices without mutating export state", <ManageSearchOutlined sx={g14} />,
            "Inspect", () => onNotify("Loaded Telemetry Binding choices (read-only)"), { cardKey: "i" }),
          action("account.diag.telemetry.verify", "Verify audit log", "Check schema-2 audit integrity on hawk", <TaskAltOutlined sx={g14} />,
            "Verify", () => onNotify("Telemetry schema-2 audit verified ok"), { cardKey: "v" }),
        ],
      },
      {
        id: "account.diag.codeBuffers",
        label: "Code Buffers",
        description: "Hash-checked device splice sync and retained code resource cleanup",
        glyph: <CleaningServicesOutlined sx={g14} />,
        kind: "panel",
        keywords: "code buffers synchronization cleanup splice device diagnostics",
        status: <MonoValue>1 awaiting cleanup</MonoValue>,
        card: {
          name: "Code Buffers",
          mark: cardMark(CleaningServicesOutlined),
          subtitle: "Device buffer synchronization & retained resource cleanup",
          status: <ToneGlyph tone="warning" label="1 buffer awaiting cleanup" icon={ReportProblemOutlined} />,
          summary: [
            { label: "Sync", value: "Hash-checked splice" },
            { label: "Pending cleanup", value: <MonoValue>1 handle</MonoValue> },
            { label: "Exclusions", value: <MonoValue>4 globs</MonoValue> },
          ],
          notice: { tone: "warning", icon: <CleaningServicesOutlined />, text: "1 retained code buffer handle awaiting cleanup confirmation" },
        },
        details: [
          { label: "Synchronization", value: "Active · verified Device copies with hash-checked splice writes" },
          { label: "Retained handles", value: "1 handle · context_lost on hawk worktree" },
        ],
        children: [
          action("account.diag.codeBuffers.inspect", "Inspect retained buffers", "Check current status of retained code buffer handles", <ManageSearchOutlined sx={g14} />,
            "Inspect", () => onNotify("Inspected 1 retained code buffer handle"), { cardKey: "i" }),
          action("account.diag.codeBuffers.clean", "Continue cleanup", "Release retained code buffers whose original access ended", <CleaningServicesOutlined sx={g14} />,
            "Clean up", () => onNotify("Cleaned up retained code buffer handle"), {
              cardKey: "c",
              danger: true,
              confirm: {
                title: "Clean up retained code buffers?",
                subject: "1 retained handle · context_lost",
                stops: "Releases the orphaned temporary buffer snapshot on hawk.",
                lost: "Unsaved buffer scratch state from the closed handle.",
                keeps: "All git worktrees, committed files and active Review tabs.",
                confirmLabel: "Clean up",
              },
            }),
        ],
      },
      {
        id: "account.diag.experiments",
        label: "Experiments",
        description: "Session A/B experiments, SRM checks, AI proposal policy and safety fencing",
        glyph: <ScienceOutlined sx={g14} />,
        kind: "panel",
        keywords: "experiments a/b srm policy proposals safety fence diagnostics",
        status: <MonoValue>2 running</MonoValue>,
        attention: true,
        card: {
          name: "Experiments",
          mark: cardMark(ScienceOutlined),
          subtitle: "Session-level A/B framework · decision_rule_insitu_v1",
          status: <ToneGlyph tone="warning" label="1 proposal awaiting decision" icon={BiotechOutlined} />,
          summary: [
            { label: "Running", value: <MonoValue>2</MonoValue> },
            { label: "Proposals", value: <MonoValue>1 waiting</MonoValue> },
            { label: "AI policy", value: String(local("account.diag.exp.ai", "propose")) },
          ],
          notice: { tone: "warning", icon: <BiotechOutlined />, text: "Proposal awaiting your decision · recall-depth-v2 (Matrix)" },
        },
        details: [
          { label: "prompt-cache-ttl-v3", value: "Running · 50/50 · 1,284 sessions · SRM ok" },
          { label: "recall-depth-v2", value: "Awaiting human decision · proposed by Matrix" },
        ],
        children: [
          toggle("account.diag.exp.enabled", "Run experiments", "Sessions may be assigned to active experiment arms", <ScienceOutlined sx={g14} />, true, { cardKey: "e", cacheImpact: "new" }),
          choice("account.diag.exp.ai", "AI policy", "Who may propose new experiments", <AutoAwesomeOutlined sx={g14} />,
            [{ id: "off", label: "Off" }, { id: "propose", label: "Propose only" }, { id: "auto", label: "Auto-start safe arms", short: "Auto" }],
            "propose", { cardKey: "a" }),
          action("account.diag.exp.inspect", "Inspect prompt-cache-ttl-v3", "Running · 50/50 · 1,284 sessions · SRM ok", <BiotechOutlined sx={g14} />,
            "Inspect", () => onNotify("Opened experiment detail · prompt-cache-ttl-v3"), { cardKey: "i", opens: true }),
          action("account.diag.exp.decide", "Decide recall-depth-v2", "Awaiting your decision · proposed by Matrix", <BiotechOutlined sx={g14} />,
            "Decide", () => onNotify("Opened proposal · recall-depth-v2"), { cardKey: "d", attention: true, opens: true }),
        ],
      },
    ];

    const account: SettingDef[] = [
      info("account.identity", "Signed in as draven", "Owner · Cardea passkey sign-in · session expires in 7 d", <PersonOutlineOutlined sx={g14} />,
        <StatusGlyph status="done" label="Signed in" size={13} />, { key: "i", keywords: "identity user product account" }),
      {
        id: "account.passkeys",
        label: "Passkeys",
        description: "Hardware-bound sign-in and step-up",
        glyph: <FingerprintOutlined sx={g14} />,
        kind: "panel",
        status: <MonoValue>{passkeys.length}</MonoValue>,
        keywords: "webauthn touch id face id",
        children: [
          ...passkeys.map((k) =>
            action(`account.passkeys.${k.id}`, k.label, k.detail, <FingerprintOutlined sx={g14} />, "Remove", () => {
              setRemoved((prev) => new Set(prev).add(`passkey.${k.id}`));
              onNotify(`Removed passkey ${k.label}`);
            }, {
              danger: true,
              disabled: passkeys.length <= 1 ? "Keep at least one passkey" : undefined,
              confirm: {
                title: `Remove passkey ${k.label}?`,
                subject: k.detail,
                stops: "Signing in or stepping up with this authenticator.",
                lost: "The passkey; enroll it again to use it.",
                keeps: "Your other passkeys and every signed-in device.",
                confirmLabel: "Remove passkey",
              },
            }),
          ),
          action("account.passkeys.add", "Add passkey", "Enroll this device's authenticator", <AddOutlined sx={g14} />,
            "Add", () => onNotify("Passkey enrollment started")),
        ],
      },
      choice("account.reverify", "Re-verify with passkey", "Ask for a passkey again after this long", <LockClockOutlined sx={g14} />,
        [
          { id: "off", label: "Never", short: "Off" },
          { id: "1h", label: "1 hour", short: "1 h" },
          { id: "8h", label: "8 hours", short: "8 h" },
          { id: "24h", label: "24 hours", short: "24 h" },
        ], "24h", { ordered: true, keywords: "session protection reauthentication lock" }),
      toggle("account.lock", "Lock on sleep", "Require verification when this device wakes", <LockOutlined sx={g14} />, false,
        { keywords: "session protection" }),
      {
        id: "account.capacity",
        label: "Session capacity",
        description: "Service limits are enforced",
        glyph: <GroupsOutlined sx={g14} />,
        kind: "panel",
        status: <MonoValue>{`${String(activeSessions)} / ${String(capacity)}`}</MonoValue>,
        children: [
          info("account.capacity.signed", "Signed-in sessions", "Across all devices", <GroupsOutlined sx={g14} />, <MonoValue>{`${String(devices.length)} / 5`}</MonoValue>),
          info("account.capacity.clients", "Your active clients", "Leases held right now", <DevicesOutlined sx={g14} />, <MonoValue>2 / 3</MonoValue>),
          info("account.capacity.channels", "Channels per client", "Concurrent streams per client", <AltRouteOutlined sx={g14} />, <MonoValue>8</MonoValue>),
          info("account.capacity.automation", "Automation pool", "Automation credentials and their client pool are disabled", <SmartToyOutlined sx={g14} />, <MonoValue>Disabled</MonoValue>),
        ],
      },
      {
        id: "account.devices",
        label: "CLI & ACP Devices",
        description: "Authorized browser, mobile, CLI and ACP clients",
        glyph: <DevicesOutlined sx={g14} />,
        kind: "panel",
        keywords: "devices clients cli acp revoke",
        status: <MonoValue>{devices.length}</MonoValue>,
        children: devices.map((d) =>
          action(`account.devices.${d.id}`, d.label, d.detail, <DevicesOutlined sx={g14} />, "Revoke", () => {
            setRemoved((prev) => new Set(prev).add(`device.${d.id}`));
            onNotify(`Revoked ${d.label}`);
          }, {
            danger: true,
            disabled: d.id === "mba" ? "Use Sign out for this device" : undefined,
            confirm: {
              title: `Revoke ${d.label}?`,
              subject: d.detail,
              stops: "That device's session; it is signed out at once.",
              lost: "Its unsent drafts that were not synced yet.",
              keeps: "This device and every other signed-in client.",
              confirmLabel: "Revoke",
            },
          }),
        ),
      },
      {
        id: "account.signout",
        label: "Sign out (3 scopes)",
        description: "This device, other devices, or everywhere — all confirmed",
        glyph: <LogoutOutlined sx={g14} />,
        kind: "panel",
        keywords: "sign out logout revoke session scope",
        status: <MonoValue>3 scopes</MonoValue>,
        children: [
          action("account.signout.this", "Sign out this device", "Ends this browser's session; other devices stay signed in", <LogoutOutlined sx={g14} />,
            "Sign out", () => onNotify("Signed out of this device"), {
              danger: true,
              confirm: {
                title: "Sign out of Cowboy on this device?",
                subject: "draven · this browser",
                stops: "This browser's session; you sign in with a passkey to return.",
                lost: "Nothing on the server; local unsynced drafts stay on this device.",
                keeps: "Running sessions and every other signed-in device.",
                confirmLabel: "Sign out",
              },
            }),
          action("account.signout.others", "Sign out other devices", "Revokes every other signed-in browser and app; keeps this device", <DevicesOutlined sx={g14} />,
            "Sign out others", () => onNotify("Signed out all other devices"), {
              danger: true,
              confirm: {
                title: "Sign out all other devices?",
                subject: `${String(Math.max(0, devices.length - 1))} other signed-in clients`,
                stops: "Every other browser, phone and CLI session for this account.",
                lost: "Unsynced drafts held only on those devices.",
                keeps: "This device's session and running background agents.",
                confirmLabel: "Sign out others",
              },
            }),
          action("account.signout.all", "Sign out everywhere", "Ends this device and revokes every other signed-in client", <SecurityOutlined sx={g14} />,
            "Sign out all", () => onNotify("Signed out everywhere (SSO revocation issued)"), {
              danger: true,
              confirm: {
                title: "Sign out everywhere?",
                subject: "All browsers, native apps and CLI sessions",
                stops: "Every active client session including this browser.",
                lost: "Unsynced local drafts on revoked clients.",
                keeps: "Server transcripts and running Machine agents.",
                confirmLabel: "Sign out everywhere",
              },
            }),
        ],
      },
      ...diagnosticsCards,
    ];

    // 4 Agents & Skills (L86 / D-09) ----------------------------------------
    // Removes standalone "Prefer Sol" toggle in favor of Cowboy Skills,
    // ReviewSkillConfig and DelegationSkillConfig. Moves Experiments to §8.
    const k = agentKind;
    const scoped = (id: string): Pick<SettingDef, "storeKey"> => ({ storeKey: `${id}@${k}` });
    const callsOn = local(`agents.calls@${k}`, true) === true;
    const needsCalls = callsOn ? undefined : "Turn on Allow calls";
    const imagesOn = local(`agents.images@${k}`, false) === true;
    const memoryOn = local(`agents.memory@${k}`, true) === true;
    const renewOn = local("agents.renewal.enabled", true) === true;
    const superOn = local("agents.super.enabled", true) === true;
    const agentKinds = DEMO_PROVIDER_IDS.map((id) => ({
      id,
      label: DEMO_PROVIDERS[id].manifest.display.name,
      icon: <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={12} scaleWithFont="ui" />,
    }));
    const agents: SettingDef[] = [
      {
        id: "agents.skills",
        label: "Cowboy Skills",
        description: "Invoke explicitly with /cowboy:<skill> · explicit prompts always win over config defaults",
        glyph: <AutoAwesomeOutlined sx={g14} />,
        kind: "panel",
        keywords: "cowboy skills integration slash command sep-2640 mcp skill.md",
        status: <MonoValue>3 skills · Skills config</MonoValue>,
        children: [
          info("agents.skills.review", "/cowboy:review", "Structured code & design review routing · uri://cowboy/skills/review · sha256:9d4f2c1a", <RateReviewOutlined sx={g14} />,
            <MonoValue>Skills config</MonoValue>),
          info("agents.skills.delegate", "/cowboy:delegate", "Orthogonal task planning & executor dispatch · uri://cowboy/skills/delegate · sha256:7a18e0b3", <AccountTreeOutlined sx={g14} />,
            <MonoValue>Skills config</MonoValue>),
          info("agents.skills.plan", "/cowboy:plan", "Decision-complete wave plans before execution · uri://cowboy/skills/plan · sha256:4c2e91f0", <DescriptionOutlined sx={g14} />,
            <MonoValue>Skills config</MonoValue>),
          action("agents.skills.reload", "Reload Cowboy Skills", "Re-fetch SEP-2640 skill directory and active routing source", <RefreshOutlined sx={g14} />,
            "Reload", () => onNotify("Reloaded Cowboy Skills directory (rev 14)")),
        ],
      },
      {
        id: "agents.reviewConfig",
        label: "Review Skill Config",
        description: "Default reviewer tiers, quota conservation, explicit-only exclusions and round caps",
        glyph: <RateReviewOutlined sx={g14} />,
        kind: "panel",
        keywords: "review skill config routing tier routine high design analysis quota conserve rounds",
        status: <MonoValue>Sol Max · Opus High</MonoValue>,
        children: [
          choice("agents.reviewConfig.routine", "Routine tier primary", "Default reviewer for routine code reviews", <AltRouteOutlined sx={g14} />,
            [
              { id: "sol-6-2-max", label: "Codex · 6.2 Sol Max", short: "Sol Max" },
              { id: "opus-high", label: "Claude · Opus High", short: "Opus High" },
              { id: "gemini-neon-high", label: "Antigravity · Neon High", short: "Neon High" },
            ], "sol-6-2-max"),
          choice("agents.reviewConfig.high", "High-risk tier primary", "Default reviewer for durable storage, auth or billing changes", <SecurityOutlined sx={g14} />,
            [
              { id: "sol-6-2-max", label: "Codex · 6.2 Sol Max", short: "Sol Max" },
              { id: "opus-max", label: "Claude · Opus Max", short: "Opus Max" },
            ], "sol-6-2-max"),
          choice("agents.reviewConfig.design", "Design review tier", "Default reviewer for plan and architecture design reviews", <PaletteOutlined sx={g14} />,
            [
              { id: "sol-6-2-max", label: "Codex · 6.2 Sol Max", short: "Sol Max" },
              { id: "opus-max", label: "Claude · Opus Max", short: "Opus Max" },
              { id: "gemini-neon-high", label: "Antigravity · Neon High", short: "Neon High" },
            ], "opus-max"),
          choice("agents.reviewConfig.analysis", "Analysis tier", "Default preset for read-only codebase and transcript analysis", <InsightsOutlined sx={g14} />,
            [
              { id: "sol-6-2-medium", label: "Codex · 6.2 Sol Medium", short: "Sol Med" },
              { id: "opus-high", label: "Claude · Opus High", short: "Opus High" },
              { id: "gemini-neon-high", label: "Antigravity · Neon High", short: "Neon High" },
            ], "sol-6-2-medium"),
          choice("agents.reviewConfig.conserveThreshold", "Quota conserve threshold", "Switch routine reviews to economy list below this remaining %", <DataUsageOutlined sx={g14} />,
            ["10", "20", "30", "40"].map((p) => ({ id: p, label: `${p}%` })), "20", { ordered: true }),
          toggle("agents.reviewConfig.avoidSameFamily", "Avoid same model family", "Prefer a reviewer from a different model family than the author", <FilterListOutlined sx={g14} />, true),
          choice("agents.reviewConfig.highMaxRounds", "High-risk max rounds", "Routine is always 1 round; stops on approval or zero high findings", <RepeatOutlined sx={g14} />,
            opts("1", "2", "3"), "3", { ordered: true }),
          info("agents.reviewConfig.explicitOnly", "Auto-routing explicit-only", "Never auto-selected unless explicitly requested or approved", <LockOutlined sx={g14} />,
            <MonoValue>astra-max · fable-max</MonoValue>),
          action("agents.reviewConfig.save", "Save review config", "Persist Review Skill Config to Controller skill dataset", <TaskAltOutlined sx={g14} />,
            "Save review", () => onNotify("Saved Review Skill Config"), { actionVariant: "primary" }),
        ],
      },
      {
        id: "agents.delegationConfig",
        label: "Delegation Skill Config",
        description: "Executor tiers (simple / standard / complex), planner boundaries, parallelism and post-delivery review",
        glyph: <AccountTreeOutlined sx={g14} />,
        kind: "panel",
        keywords: "delegation skill config executor simple standard complex parallel fallback keep in planner",
        status: <MonoValue>Max 3 parallel</MonoValue>,
        children: [
          choice("agents.delegationConfig.simple", "Simple executor tier", "Mechanical edits, docs, small tests and scoped refactors", <TuneOutlined sx={g14} />,
            [
              { id: "sol-6-2-medium", label: "Codex · 6.2 Sol Medium", short: "Sol Med" },
              { id: "gemini-neon-high", label: "Antigravity · Neon High", short: "Neon High" },
            ], "sol-6-2-medium"),
          choice("agents.delegationConfig.standard", "Standard executor tier", "Feature wiring, UI components and multi-file modules", <SmartToyOutlined sx={g14} />,
            [
              { id: "sol-6-2-medium", label: "Codex · 6.2 Sol Medium", short: "Sol Med" },
              { id: "sol-6-2-max", label: "Codex · 6.2 Sol Max", short: "Sol Max" },
              { id: "gemini-neon-high", label: "Antigravity · Neon High", short: "Neon High" },
            ], "sol-6-2-medium"),
          choice("agents.delegationConfig.complex", "Complex executor tier", "Concurrency, state machines, storage and cross-service flows", <PsychologyOutlined sx={g14} />,
            [
              { id: "sol-6-2-max", label: "Codex · 6.2 Sol Max", short: "Sol Max" },
              { id: "gemini-neon-high", label: "Antigravity · Neon High", short: "Neon High" },
            ], "sol-6-2-max"),
          choice("agents.delegationConfig.quotaMin", "Quota threshold for auto-selection", "Skip candidates whose tightest quota window is below this %", <DataUsageOutlined sx={g14} />,
            ["10", "15", "20", "30"].map((p) => ({ id: p, label: `${p}%` })), "15", { ordered: true }),
          choice("agents.delegationConfig.maxParallel", "Default max parallel tasks", "Concurrent delegated sessions per wave", <GroupsOutlined sx={g14} />,
            opts("1", "2", "3", "4", "6", "8"), "3", { ordered: true }),
          choice("agents.delegationConfig.fallback", "Availability fallback", "Behavior when primary tier preset is unavailable", <AltRouteOutlined sx={g14} />,
            [
              { id: "next_candidate", label: "Next candidate", short: "Next" },
              { id: "keep_in_planner", label: "Keep in planner", short: "Planner" },
              { id: "fail_closed", label: "Fail closed", short: "Fail" },
            ], "next_candidate"),
          choice("agents.delegationConfig.postReview", "Post-delivery review", "When delegated task commits trigger a managed review", <RateReviewOutlined sx={g14} />,
            [
              { id: "high_risk_only", label: "High risk only", short: "High risk" },
              { id: "always", label: "Always", short: "Always" },
              { id: "never", label: "Never", short: "Never" },
            ], "high_risk_only"),
          info("agents.delegationConfig.keepInPlanner", "Keep in planner", "Task shapes kept directly in the planner session", <LockOutlined sx={g14} />,
            <MonoValue>wave integration · deploys · approvals</MonoValue>),
          action("agents.delegationConfig.save", "Save delegation config", "Persist Delegation Skill Config to Controller skill dataset", <TaskAltOutlined sx={g14} />,
            "Save delegation", () => onNotify("Saved Delegation Skill Config"), { actionVariant: "primary" }),
        ],
      },
      {
        id: "agents.tools",
        label: "Agent Tools",
        description: `Per-provider calls, images and shared memory defaults · editing ${DEMO_PROVIDERS[k].manifest.display.name}`,
        glyph: <SmartToyOutlined sx={g14} />,
        kind: "panel",
        keywords: "agent tools calls memory recall images provider defaults",
        status: <MonoValue>{DEMO_PROVIDERS[k].manifest.display.name}</MonoValue>,
        children: [
          choice("agents.kind", "Agent kind", "Defaults for every session of this kind; a session can change them in its Tools", <SmartToyOutlined sx={g14} />,
            agentKinds, "claude-code", {
              read: () => agentKind,
              write: (v) => setAgentKind(String(v) as DemoProviderId),
              keywords: "provider select",
            }),
          action("agents.reset", "Reset to provider defaults", `Restores every row below for ${DEMO_PROVIDERS[k].manifest.display.name}`, <SettingsBackupRestoreOutlined sx={g14} />,
            "Reset", () => {
              setValues((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !key.endsWith(`@${k}`))));
              onNotify(`Reset agent tools for ${DEMO_PROVIDERS[k].manifest.display.name}`);
            }, {
              cacheImpact: "live",
              cacheScope: k,
              cacheReason: "restores the tool set of running sessions",
              confirm: {
                title: `Reset ${DEMO_PROVIDERS[k].manifest.display.name} to provider defaults?`,
                subject: "Agent Tools",
                stops: "Nothing running stops; new turns use the defaults.",
                lost: "Every customised row below for this agent kind.",
                keeps: "Other agent kinds and per-session overrides.",
                confirmLabel: "Reset",
              },
            }),
          toggle("agents.calls", "Allow calls", "Let this agent call other agents", <CallMadeOutlined sx={g14} />, true,
            { ...scoped("agents.calls"), cacheImpact: "live", cacheScope: k, cacheReason: "adds or removes the Cowboy calls tools" }),
          choice("agents.default", "Default agent", "Auto tries the allowed agents in order", <PersonOutlineOutlined sx={g14} />,
            [
              { id: "auto", label: "Auto" },
              ...DEMO_PROVIDER_IDS.map((id) => ({
                id,
                label: `${DEMO_PROVIDERS[id].manifest.display.name} · ${presetModel(id)}`,
                short: DEMO_PROVIDERS[id].manifest.display.name,
              })),
            ], "auto", { ...scoped("agents.default"), disabled: needsCalls }),
          choice("agents.concurrent", "Concurrent calls", "Running at once from one session", <ViewStreamOutlined sx={g14} />,
            opts("1", "2", "4", "8"), "2", { ...scoped("agents.concurrent"), ordered: true, disabled: needsCalls }),
          choice("agents.perTurn", "Calls per turn", "Calls allowed after each of your prompts; notices do not reset it", <RepeatOutlined sx={g14} />,
            opts("4", "8", "16", "32", "64", "128"), "16", { ...scoped("agents.perTurn"), ordered: true, disabled: needsCalls, key: "t" }),
          toggle("agents.images", "Images", "Let agents generate or edit images through a call", <ImageOutlined sx={g14} />, false,
            { ...scoped("agents.images"), disabled: needsCalls, cacheImpact: "live", cacheScope: k, cacheReason: "adds or removes the image tool" }),
          toggle("agents.ownAccount", "Use this agent's own account", "Image calls may also run on this agent's family, which spends its quota", <AccountBalanceWalletOutlined sx={g14} />, false,
            { ...scoped("agents.ownAccount"), disabled: needsCalls ?? (imagesOn ? undefined : "Turn on Images") }),
          toggle("agents.memory", "Memory tools", "Search and record shared memory", <PsychologyOutlined sx={g14} />, true,
            { ...scoped("agents.memory"), cacheImpact: "live", cacheScope: k, cacheReason: "adds or removes the memory tools" }),
          toggle("agents.recall", "Automatic recall", "Relevant memory before each turn", <ManageSearchOutlined sx={g14} />, true,
            { ...scoped("agents.recall"), disabled: memoryOn ? undefined : "Turn on Memory tools", cacheImpact: "live", cacheScope: k, cacheReason: "changes the memory injected before each turn" }),
        ],
      },
      {
        id: "agents.renewal",
        label: "Context Rollover",
        description: "Fresh context after the prompt cache expires",
        glyph: <AutorenewOutlined sx={g14} />,
        kind: "panel",
        keywords: "rollover renewal keepalive cache expiry",
        status: renewOn ? <StatusGlyph status="done" label="On" size={13} /> : <StatusGlyph status="waiting" label="Off" size={13} />,
        children: [
          toggle("agents.renewal.enabled", "Fresh context after cache expiry", "Master switch for all eligible providers below", <AutorenewOutlined sx={g14} />, true,
            { cacheImpact: "live" as const, cacheReason: "changes when sessions restart with fresh context" }),
          choice("agents.renewal.min", "Minimum context size", "Smaller contexts resume directly without renewal", <UnfoldMoreOutlined sx={g14} />,
            [{ id: "32000", label: "32k" }, { id: "64000", label: "64k" }, { id: "128000", label: "128k" }, { id: "200000", label: "200k" }],
            "64000", { ordered: true, disabled: renewOn ? undefined : "Turn on renewal", cacheImpact: "live" as const, cacheReason: "changes when sessions restart with fresh context" }),
          ...DEMO_PROVIDER_IDS.map((id) =>
            id === "deepseek-harness"
              ? info(`agents.renewal.${id}`, DEMO_PROVIDERS[id].manifest.display.name, "Disabled by policy · no prompt cache", <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={14} scaleWithFont="ui" />,
                  <MonoValue>—</MonoValue>)
              : choice(`agents.renewal.${id}`, DEMO_PROVIDERS[id].manifest.display.name, "Idle renewal threshold", <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={14} scaleWithFont="ui" />,
                  [
                    { id: "default", label: id === "claude-code" ? "Default (5 min)" : "Default (1 h)", short: "Default" },
                    { id: "off", label: "Off" },
                    { id: "5m", label: "5 min" },
                    { id: "1h", label: "1 h" },
                  ], "default", { disabled: renewOn ? undefined : "Turn on renewal", cacheScope: id, cacheImpact: "live" as const, cacheReason: "changes when sessions restart with fresh context" }),
          ),
        ],
      },
      {
        id: "agents.super",
        label: "Super-agent",
        description: "Coordinator sessions that watch whole projects",
        glyph: <HubOutlined sx={g14} />,
        kind: "panel",
        keywords: "coordinator superagent projects participation",
        status: <MonoValue>{superOn ? `${String(projects.length)} projects` : "Off"}</MonoValue>,
        children: [
          toggle("agents.super.enabled", "Enable super-agent", "Coordinators may propose follow-ups in enrolled projects", <HubOutlined sx={g14} />, true),
          ...projects.flatMap((proj) => {
            const sp = `agents.super.${proj.id}`;
            const off = superOn ? undefined : "Enable super-agent";
            return [
              choice(`${sp}.mode`, `${proj.id} · participation`, `${proj.preset} · ${proj.profile} · coordinator “${proj.coordinator}”`, <FolderSpecialOutlined sx={g14} />,
                [{ id: "off", label: "Off" }, { id: "observe", label: "Observe" }, { id: "coordinate", label: "Coordinate" }],
                proj.id === "columbus" ? "coordinate" : "observe", { disabled: off }),
              choice(`${sp}.followups`, `${proj.id} · follow-ups per task`, "Follow-ups per human task", <RepeatOutlined sx={g14} />,
                opts("1", "2", "3", "4", "5"), "2", { ordered: true, disabled: off }),
              toggle(`${sp}.learning`, `${proj.id} · propose improvements`, "Propose pattern improvements", <AutoAwesomeOutlined sx={g14} />, proj.id === "columbus", { disabled: off }),
            ];
          }),
          {
            id: "agents.super.add",
            label: "Add project",
            description: "Project ID; profile, model and coordinator default from the folder",
            glyph: <AddOutlined sx={g14} />,
            kind: "text" as const,
            defaultValue: "",
            placeholder: "project-id",
            disabled: superOn ? undefined : "Enable super-agent",
            onSubmit: (value: string) => {
              const id = value.trim();
              if (!id) return;
              setProjects((prev) => [...prev, { id, profile: `${id}-default`, preset: "Astra Max", coordinator: main?.title ?? "Main" }]);
              setValues((prev) => ({ ...prev, "agents.super.add": "" }));
              onNotify(`Enrolled ${id} in super-agent`);
            },
          },
        ],
      },
    ];

    return [
      { id: "appearance", title: "Appearance & Reading", shortTitle: "Appearance", caption: "Mode, themes, reading type, code font, density and web updates", glyph: <PaletteOutlined sx={g14} />, rows: appearance },
      { id: "editor", title: "Editor & Keys", shortTitle: "Editor", caption: "Vim, composer mode, shortcut guide and Code Review display", glyph: <KeyboardOutlined sx={g14} />, rows: editor },
      { id: "notifications", title: "Notifications", shortTitle: "Alerts", caption: "System alerts, categories and in-app delivery", glyph: <NotificationsOutlined sx={g14} />, rows: notifications },
      { id: "agents", title: "Agents & Skills", shortTitle: "Agents", caption: "Cowboy Skills, Review & Delegation routing, Agent Tools, Rollover and Super-agent", glyph: <SmartToyOutlined sx={g14} />, rows: agents },
      { id: "providers", title: "Providers & Accounts", shortTitle: "Providers", caption: "Installed providers, accounts, OAuth/API sign-in, admission and releases", glyph: <ExtensionOutlined sx={g14} />, rows: providers },
      { id: "machines", title: "Machines & Placement", shortTitle: "Machines", caption: "Inventory, rollout, admission and default placement", glyph: <ComputerOutlined sx={g14} />, rows: machines },
      { id: "usage", title: "Usage & Quotas", shortTitle: "Usage", caption: "Shared Service quota windows (Gemini → Claude → GPT), resets, credits, cache and logs", glyph: <DataUsageOutlined sx={g14} />, rows: usage },
      { id: "account", title: "Account, Security & Diagnostics", shortTitle: "Account", caption: "Identity, passkeys, capacity, devices, 3-scope sign-out and diagnostics", glyph: <SecurityOutlined sx={g14} />, rows: account },
    ];
  }

  // ---- navigation state ---------------------------------------------------
  const normalizedInitial: SettingsSectionId =
    initialSection === "themes"
      ? "appearance"
      : initialSection === "review"
        ? "editor"
        : initialSection;
  const [activeSectionId, setActiveSectionId] = useState<SettingsSectionId>(normalizedInitial);
  const [cursorId, setCursorId] = useState<string>("");
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const rowsScrollRef = useRef<HTMLDivElement | null>(null);
  // Every section header has the same geometry; measure the first one (the
  // one at the top of the scroller) and re-measure only when it changes.
  const [sectionHeaderEl, setSectionHeaderEl] = useState<HTMLDivElement | null>(null);
  const [sectionHeaderH, setSectionHeaderH] = useState(0);
  useLayoutEffect(() => {
    const el = sectionHeaderEl;
    if (!el) return;
    const ro = new ResizeObserver(() => setSectionHeaderH(el.offsetHeight));
    ro.observe(el);
    setSectionHeaderH(el.offsetHeight);
    return () => ro.disconnect();
  }, [sectionHeaderEl]);
  /**
   * Collapsing a group whose header is stuck keeps that header where the eye
   * is (scroll anchoring): after the rows close, the header sits right under
   * the section header instead of the view jumping to whatever followed.
   */
  const collapseAnchor = useRef<{ id: string } | null>(null);
  /** Set on an anchored frame so the cursor's `scrollIntoView` doesn't undo it. */
  const anchoredFrame = useRef(false);
  useLayoutEffect(() => {
    const pending = collapseAnchor.current;
    collapseAnchor.current = null;
    const scroller = rowsScrollRef.current;
    if (!pending || !scroller) return;
    const head = scroller.querySelector<HTMLElement>(`[data-settings-row="${CSS.escape(pending.id)}"]`);
    if (!head) return;
    // Both directions: rows closing above pull it up, scroll clamping at the
    // end of the list pushes it down; either way it returns under the header.
    const delta = head.getBoundingClientRect().top - scroller.getBoundingClientRect().top - sectionHeaderH;
    if (Math.abs(delta) >= 1) scroller.scrollTop += delta;
    anchoredFrame.current = true;
    requestAnimationFrame(() => {
      anchoredFrame.current = false;
    });
  }, [expanded, sectionHeaderH]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const pendingG = usePendingG();
  // Two-level cards: the open detail card (level 2) and the armed `'` labels.
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const [labelsArmed, setLabelsArmed] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    facts: ConfirmFacts;
    /** The explicit mnemonic that opened it (pressing it again confirms); never plain Enter. */
    triggerKey?: string | undefined;
    run: () => void;
  } | null>(null);

  const terms = searchTerms(query);
  // Card items take `'` labels instead of bare mnemonics.
  const mnemonicsBySection = new Map<SettingsSectionId, Map<string, string>>(
    sections.map((s) => [s.id, assignMnemonics(s.rows.filter((r) => !r.card))]),
  );
  const cardLabelsBySection = new Map<SettingsSectionId, Map<string, string>>(
    sections.map((s) => [
      s.id,
      assignCardLabels(s.rows.flatMap((r) => (r.card ? [{ id: r.id, name: r.card.name }] : []))),
    ]),
  );
  const activeSection = sections.find((s) => s.id === activeSectionId);
  const openCard: SettingDef | undefined =
    openCardId && !terms.length ? activeSection?.rows.find((r) => r.id === openCardId && r.card) : undefined;
  const sectionHasCards = Boolean(activeSection?.rows.some((r) => r.card));

  /** Open an item's detail card (also across sections: Provider ↔ Account). */
  function enterCard(sectionId: SettingsSectionId, cardId: string): void {
    const def = sections.find((s) => s.id === sectionId)?.rows.find((r) => r.id === cardId);
    if (!def?.card) return;
    setQuery("");
    setLabelsArmed(false);
    setActiveSectionId(sectionId);
    setOpenCardId(cardId);
    const first = def.children?.find((c) => c.kind !== "info");
    setCursorId(first?.id ?? cardId);
  }

  const closeCard = (): void => {
    if (openCardId) setCursorId(openCardId);
    setOpenCardId(null);
  };

  const haystack = (def: SettingDef, section: SettingsSection): string =>
    `${def.label} ${def.description ?? ""} ${def.keywords ?? ""} ${section.title} ${def.options?.map((o) => o.label).join(" ") ?? ""}${def.cacheImpact ? " prompt cache rebuild" : ""}`;

  const flat: FlatRow[] = [];
  const matchCount = new Map<SettingsSectionId, number>();
  for (const section of sections) {
    if (!terms.length && section.id !== activeSectionId) continue;
    if (openCard && section.id === activeSectionId) {
      // Level 2: only the open card's actions, keyed by their card mnemonics.
      for (const child of openCard.children ?? []) {
        if (child.kind !== "info")
          flat.push({ def: child, sectionId: section.id, depth: 0, parentId: openCard.id, mnemonic: child.cardKey });
      }
      matchCount.set(section.id, 0);
      continue;
    }
    const mn = mnemonicsBySection.get(section.id);
    let count = 0;
    for (const def of section.rows) {
      const selfMatch = !terms.length || matchesTerms(haystack(def, section), terms);
      const childMatches = terms.length
        ? (def.children ?? []).filter((c) => matchesTerms(`${haystack(c, section)} ${def.label}`, terms))
        : [];
      if (!selfMatch && !childMatches.length) continue;
      count += selfMatch ? 1 : 0;
      count += childMatches.length;
      flat.push({ def, sectionId: section.id, depth: 0, mnemonic: mn?.get(def.id), isMatch: terms.length > 0 && selfMatch });
      const showChildren = expanded.has(def.id) && !def.card
        ? (def.children ?? [])
        : terms.length
          ? childMatches
          : [];
      for (const child of showChildren)
        flat.push({ def: child, sectionId: section.id, depth: 1, parentId: def.id, isMatch: childMatches.includes(child) });
    }
    matchCount.set(section.id, count);
  }

  const cursorIndex = Math.max(0, flat.findIndex((r) => r.def.id === cursorId));
  const cursorRow: FlatRow | undefined = flat[cursorIndex];
  const matches = flat.filter((r) => r.isMatch);
  const matchPosition = matches.findIndex((r) => r.def.id === cursorRow?.def.id) + 1;
  const highlightedSectionId: SettingsSectionId = terms.length && cursorRow ? cursorRow.sectionId : activeSectionId;

  // ---- layout measurement -------------------------------------------------
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const editorRefs = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>());
  const bodyWidth = useDesignWidth(bodyRef, reading.fontScale);
  // Rail only when the rows column keeps a comfortable width beside it.
  const railMode = bodyWidth >= RAIL_DESIGN_PX + 600;
  const rowsWidth = railMode ? bodyWidth - RAIL_DESIGN_PX : bodyWidth;
  const stacked = rowsWidth < 560;
  // Narrow tab row: inactive tabs keep glyph + digit (label in the tooltip).
  const compactTabs = !railMode && bodyWidth < 1040;
  const compactFooter = bodyWidth < 900;

  // Keep the cursor on a visible row.
  useEffect(() => {
    if (!flat.some((r) => r.def.id === cursorId) && flat[0]) setCursorId(flat[0].def.id);
  }, [flat, cursorId]);

  useEffect(() => {
    if (!cursorId || anchoredFrame.current) return;
    rowRefs.current.get(cursorId)?.scrollIntoView({ block: "nearest" });
  }, [cursorId, activeSectionId, query]);

  useEffect(() => {
    document
      .querySelector(`[data-ui-settings-tab="${highlightedSectionId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [highlightedSectionId, railMode]);

  // Own the keys from the first frame: park focus on the dialog, not a field behind it.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  // ---- actions --------------------------------------------------------------
  const isDisabled = (def: SettingDef): boolean => Boolean(def.disabled);

  const modified = (def: SettingDef): boolean => {
    if (def.kind === "panel") return (def.children ?? []).some((c) => modified(c));
    if (def.kind === "info" || def.defaultValue === undefined) return false;
    // Actions count only when they read a real value (theme slots).
    if (def.kind === "action" && !def.read) return false;
    return get(def) !== def.defaultValue;
  };

  const valueLabel = (def: SettingDef, value: SettingValue | undefined): string =>
    def.kind === "toggle"
      ? value === true
        ? "On"
        : "Off"
      : (def.options?.find((o) => o.id === value)?.label ?? String(value ?? "—"));

  const cacheChange = (def: SettingDef, to: SettingValue): CacheImpactChange => ({
    label: def.label,
    from: valueLabel(def, get(def)),
    to: valueLabel(def, to),
    reason: def.cacheReason ?? "changes the tools sent with every turn",
  });

  /** Every user-driven value change goes through here (L56 confirm for live cache-breakers). */
  const commit = (def: SettingDef, value: SettingValue, triggerKey?: string): void => {
    if (value === get(def)) return;
    const apply = (): void => {
      if (def.cacheImpact === "live") confirmCache([cacheChange(def, value)], def.cacheScope ?? "all", () => set(def, value));
      else set(def, value);
    };
    // Interrupting changes (pause new sessions…) confirm first (L65).
    if (def.confirm && (def.confirmWhen === undefined || value === def.confirmWhen))
      setPendingConfirm({ facts: def.confirm, triggerKey, run: apply });
    else apply();
  };

  /** Confirm facts for a destructive action (explicit, or derived from the row). */
  const confirmFactsFor = (def: SettingDef): ConfirmFacts =>
    def.confirm ?? {
      title: `${def.actionLabel ?? "Run"} · ${def.label}?`,
      subject: def.description ?? def.label,
      stops: `${def.actionLabel ?? "Run"} ${def.label} now.`,
      lost: "This cannot be undone from Settings.",
      keeps: "Everything else keeps running.",
      confirmLabel: def.actionLabel ?? "Confirm",
    };

  const resetRow = (def: SettingDef): void => {
    const leaves = (def.kind === "panel" ? (def.children ?? []) : [def]).filter(
      (d) => d.kind !== "panel" && d.defaultValue !== undefined && get(d) !== d.defaultValue,
    );
    const live = leaves.filter((d) => d.cacheImpact === "live");
    const apply = (): void => {
      for (const d of leaves) set(d, d.defaultValue!);
      onNotify(`${def.label} reset to default`);
    };
    // The confirm covers every scope the reset reaches: one scope stays that
    // scope, two different ones (or any `all`) widen to every warm session.
    const scopes = new Set(live.map((d) => d.cacheScope ?? "all"));
    const scope: DemoProviderId | "all" = scopes.size === 1 ? [...scopes][0]! : "all";
    if (live.length) confirmCache(live.map((d) => cacheChange(d, d.defaultValue!)), scope, apply);
    else apply();
  };

  const step = (def: SettingDef, delta: -1 | 1, triggerKey?: string): void => {
    if (isDisabled(def)) return;
    if (def.kind === "toggle") {
      commit(def, !(get(def) === true), triggerKey);
      return;
    }
    if (def.kind === "choice" && def.options?.length) {
      const i = def.options.findIndex((o) => o.id === get(def));
      const n = def.options.length;
      const next = def.ordered ? Math.max(0, Math.min(n - 1, i + delta)) : (i + delta + n) % n;
      const option = def.options[next];
      if (option && option.id !== get(def)) commit(def, option.id, triggerKey);
    }
  };

  const toggleExpanded = (id: string, open?: boolean): void => {
    const scroller = rowsScrollRef.current;
    const group = scroller?.querySelector<HTMLElement>(`[data-settings-group="${CSS.escape(id)}"]`);
    if (scroller && group && (open === false || (open === undefined && expanded.has(id)))) {
      const stuck = group.getBoundingClientRect().top < scroller.getBoundingClientRect().top + sectionHeaderH;
      if (stuck) collapseAnchor.current = { id };
    }
    setExpanded((prev) => {
      const next = new Set(prev);
      const shouldOpen = open ?? !next.has(id);
      if (shouldOpen) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const activate = (row: FlatRow, triggerKey?: string): void => {
    const def = row.def;
    if (def.card && !terms.length) {
      enterCard(row.sectionId, def.id);
      return;
    }
    if (def.kind === "panel") {
      toggleExpanded(def.id);
      return;
    }
    if (isDisabled(def)) {
      onNotify(def.disabled ?? "Unavailable");
      return;
    }
    if (def.kind === "toggle") step(def, 1, triggerKey);
    else if (def.kind === "choice") {
      if (segmentsFit(def)) step(def, 1, triggerKey);
      else setMenuOpenId(def.id);
    } else if (def.kind === "text") {
      setEditingId(def.id);
      requestAnimationFrame(() => editorRefs.current.get(def.id)?.focus());
    } else if (def.kind === "action") {
      const run = (): void => def.onActivate?.();
      const warm = def.cacheImpact === "live" && warmSessions(def.cacheScope ?? "all").length > 0;
      // A warm cache-breaker confirms once, in CacheImpactConfirm (it carries
      // the interrupt facts too, L56); otherwise destructive and interrupting
      // actions confirm in the L65 modal, clicked or keyed, cache cold or not.
      if (warm)
        confirmCache(
          [{ label: def.label, from: "Current", to: def.actionLabel ?? "Run", reason: def.cacheReason ?? "the next turn writes the cache again" }],
          def.cacheScope ?? "all",
          run,
        );
      else if (def.danger || def.confirm) setPendingConfirm({ facts: confirmFactsFor(def), triggerKey, run });
      else run();
    }
  };

  const moveCursor = (index: number): void => {
    const row = flat[Math.max(0, Math.min(flat.length - 1, index))];
    if (!row) return;
    setCursorId(row.def.id);
    if (!terms.length) setActiveSectionId(row.sectionId);
  };

  const goSection = (index: number): void => {
    const section = sections[(index + sections.length) % sections.length];
    if (!section) return;
    setOpenCardId(null);
    setLabelsArmed(false);
    if (terms.length) {
      const first = flat.find((r) => r.sectionId === section.id);
      if (first) setCursorId(first.def.id);
      return;
    }
    setActiveSectionId(section.id);
    const first = section.rows[0];
    if (first) setCursorId(first.id);
  };

  const sectionIndex = Math.max(0, sections.findIndex((s) => s.id === highlightedSectionId));

  // ---- keyboard -------------------------------------------------------------
  const handlerRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  handlerRef.current = (event: KeyboardEvent): void => {
    // The own theme picker owns every key while it is open.
    if (event.isComposing || menuOpenId || ownPickerSlot) return;
    // Nested modals (cache impact, confirm, help) swallow plain keys only:
    // every ⌘/⌃/⌥ chord they do not bind stays with Chrome/macOS (R2-09).
    const chord = event.metaKey || event.ctrlKey || event.altKey;
    if (pendingCache) {
      // CacheImpactConfirm owns ⌘↵ / Esc; no plain key leaks behind (Tab
      // keeps moving focus inside the dialog).
      if (event.key === "Tab") return;
      const confirm =
        event.key === "Enter" &&
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey;
      if (chord && !confirm) return;
      if (event.key === "Escape") setPendingCache(null);
      else if (confirm && !event.repeat) {
        pendingCache.apply();
        setPendingCache(null);
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (pendingConfirm) {
      // L65/L79: ⌘↵ or the triggering mnemonic again confirms, Esc cancels.
      // Plain Enter never confirms (FOCUS: a confirmation must never also
      // accept plain Enter), and nothing else leaks behind.
      if (event.key === "Tab") return;
      const mod = event.metaKey || event.ctrlKey;
      const trigger = pendingConfirm.triggerKey;
      const again =
        !mod &&
        !event.repeat &&
        trigger !== undefined &&
        event.key.length === 1 &&
        event.key.toLowerCase() === trigger.toLowerCase();
      const confirm = event.key === "Enter" && mod && !event.shiftKey && !event.altKey;
      if (chord && !confirm) return;
      if (event.key === "Escape") setPendingConfirm(null);
      else if ((confirm && !event.repeat) || again) {
        pendingConfirm.run();
        setPendingConfirm(null);
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (helpOpen) {
      // The help sheet is modal: `?`/Esc close it, nothing leaks behind.
      if (event.key === "Tab" || chord) return;
      if (event.key === "?" || event.key === "Escape") setHelpOpen(false);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const target = event.target as HTMLElement | null;
    const inField =
      Boolean(target && (target === searchRef.current || rootRef.current?.contains(target))) &&
      (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA");
    const key = event.key;

    if (inField) {
      const isSearch = target === searchRef.current;
      if (key === "Escape" || (event.ctrlKey && key === "[")) {
        event.preventDefault();
        if (isSearch) setQuery("");
        (target as HTMLElement).blur();
        if (!isSearch) {
          if (cursorRow?.def.staged) dropDraft(cursorRow.def.id);
          setEditingId(null);
        }
        rootRef.current?.focus({ preventScroll: true });
        return;
      }
      if (key === "Enter" && (isSearch || !(target?.tagName === "TEXTAREA"))) {
        event.preventDefault();
        (target as HTMLElement).blur();
        rootRef.current?.focus({ preventScroll: true });
        if (isSearch) {
          const first = flat.find((r) => r.isMatch) ?? flat[0];
          if (first) setCursorId(first.def.id);
        } else if (cursorRow?.def.staged) {
          const draft = drafts[cursorRow.def.id];
          dropDraft(cursorRow.def.id);
          if (draft !== undefined) commit(cursorRow.def, draft);
          setEditingId(null);
        } else if (cursorRow?.def.onSubmit) {
          cursorRow.def.onSubmit(String(get(cursorRow.def) ?? ""));
          setEditingId(null);
        } else setEditingId(null);
      }
      return;
    }
    if (event.metaKey || event.altKey) return;
    if (event.ctrlKey) {
      if (key === "d" || key === "u") {
        event.preventDefault();
        moveCursor(cursorIndex + (key === "d" ? 8 : -8));
      }
      return;
    }

    const def = cursorRow?.def;

    // `'` labels (scheme a): the next letter opens that card; anything else disarms.
    if (labelsArmed) {
      setLabelsArmed(false);
      event.preventDefault();
      event.stopPropagation();
      if (/^[a-zA-Z]$/.test(key)) {
        const hit = [...(cardLabelsBySection.get(activeSectionId) ?? [])].find(([, l]) => l === key.toLowerCase());
        if (hit) enterCard(activeSectionId, hit[0]);
      }
      return;
    }
    if (key === "'" && sectionHasCards && !openCard && !terms.length) {
      setLabelsArmed(true);
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    // Level 2 (detail card): Esc/H back, letters run the card's actions, ⌫ resets.
    if (openCard) {
      let consumed = true;
      const letter = key.toLowerCase();
      const steppable = def !== undefined && (def.kind === "toggle" || def.kind === "choice");
      // h/←/H step a choice or toggle (L55); on other rows they close the card (L77).
      if ((key === "h" || key === "H" || key === "ArrowLeft") && steppable) step(def, -1);
      else if ((key === "l" || key === "L" || key === "ArrowRight") && steppable) step(def, 1);
      else if (key === "Escape" || key === "h" || key === "H" || key === "ArrowLeft") closeCard();
      else if (key === "Backspace") {
        if (def && modified(def)) resetRow(def);
      } else if (/^[a-zA-Z]$/.test(key) && !CARD_RESERVED.has(letter)) {
        const target = flat.find((r) => r.mnemonic === letter);
        if (target) {
          setCursorId(target.def.id);
          activate(target, key.toUpperCase());
        }
      } else consumed = false;
      if (consumed) {
        pendingG.clear();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    // A lone modifier (Shift on the way to `G`) is never a stroke.
    if (isBareModifierKey(key)) return;
    // `gg` within timeoutlen; any other continuation is consumed (K-09).
    const wasG = pendingG.take();
    if (wasG && key !== "g") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    let handled = true;
    const parentReorder =
      cursorRow?.parentId !== undefined
        ? sections.flatMap((s) => s.rows).find((r) => r.id === cursorRow.parentId)?.onReorder
        : undefined;

    if (key === "/") {
      searchRef.current?.focus();
      searchRef.current?.select();
    } else if (key === "?") setHelpOpen(true);
    else if (key === "Escape") {
      if (query) setQuery("");
      else if (cursorRow?.parentId) {
        setCursorId(cursorRow.parentId);
        toggleExpanded(cursorRow.parentId, false);
      } else onClose();
    } else if ((key === "J" || key === "K") && parentReorder && cursorRow) {
      parentReorder(cursorRow.def.id, key === "J" ? 1 : -1);
    } else if (key === "j" || key === "J" || key === "ArrowDown") moveCursor(cursorIndex + 1);
    else if (key === "k" || key === "K" || key === "ArrowUp") moveCursor(cursorIndex - 1);
    else if (key === "g") {
      if (wasG) moveCursor(0);
      else pendingG.arm();
    } else if (key === "G" || key === "End") moveCursor(flat.length - 1);
    else if (key === "Home") moveCursor(0);
    else if ((key === "h" || key === "H" || key === "ArrowLeft") && def && cursorRow) {
      if (def.kind === "panel" && expanded.has(def.id)) toggleExpanded(def.id, false);
      else if ((def.kind === "toggle" || def.kind === "choice")) step(def, -1);
      else if (cursorRow.parentId) {
        setCursorId(cursorRow.parentId);
        toggleExpanded(cursorRow.parentId, false);
      }
    } else if ((key === "l" || key === "L" || key === "ArrowRight") && def) {
      if (def.card && !terms.length && cursorRow) activate(cursorRow);
      else if (def.kind === "panel") {
        if (!expanded.has(def.id)) toggleExpanded(def.id, true);
        else {
          const firstChild = def.children?.[0];
          if (firstChild) setCursorId(firstChild.id);
        }
      } else step(def, 1);
    } else if (key === "Enter" && cursorRow) activate(cursorRow);
    else if ((key === "u" || key === "U") && def) {
      if (modified(def)) resetRow(def);
    } else if ((key === "n" || key === "N") && terms.length) {
      const n = flat.length;
      for (let i = 1; i <= n; i += 1) {
        const index = (cursorIndex + (key === "n" ? i : -i) + n * 2) % n;
        if (flat[index]?.isMatch) {
          moveCursor(index);
          break;
        }
      }
    } else if (key === "[" || key === "]") goSection(sectionIndex + (key === "]" ? 1 : -1));
    else if (/^[1-9]$/.test(key) && Number(key) <= sections.length) goSection(Number(key) - 1);
    else if (/^[a-zA-Z]$/.test(key)) {
      const sectionId = cursorRow?.sectionId ?? activeSectionId;
      const letter = key.toLowerCase();
      const target = flat.find((r) => r.sectionId === sectionId && r.mnemonic === letter);
      if (target) {
        moveCursor(flat.indexOf(target));
        // A panel's own letter toggles it: A opens, A again closes (L77).
        // While searching, matches hold panels open; the letter only moves.
        if (target.def.kind === "panel" && !target.def.card && !terms.length) toggleExpanded(target.def.id);
      } else handled = false;
    } else handled = false;

    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  useEffect(() => {
    const listener = (event: KeyboardEvent): void => handlerRef.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // ---- rendering helpers ----------------------------------------------------
  /** The dialog's own keys are live (no field, menu or nested confirm owns them). */
  const keysLive =
    !searchFocused && !editingId && !menuOpenId && !helpOpen && !pendingCache && !pendingConfirm && !ownPickerSlot;

  function segmentsFit(def: SettingDef): boolean {
    const options = def.options ?? [];
    const chars = options.reduce((sum, o) => sum + (o.short ?? o.label).length, 0);
    return options.length <= 4 && chars <= 22 && !options.some((o) => o.icon);
  }

  const renderControl = (row: FlatRow): ReactNode => {
    const def = row.def;
    const disabled = isDisabled(def);
    const isCursor = row.def.id === cursorRow?.def.id;
    if (def.kind === "toggle") {
      return (
        <SettingSwitch
          checked={get(def) === true}
          disabled={disabled}
          label={def.label}
          onToggle={() => {
            setCursorId(def.id);
            step(def, 1);
          }}
        />
      );
    }
    if (def.kind === "choice") {
      const value = String(get(def) ?? "");
      if (segmentsFit(def)) {
        return (
          <SegmentedChoice
            value={value}
            options={def.options ?? []}
            disabled={disabled}
            onChange={(next) => {
              setCursorId(def.id);
              commit(def, next);
            }}
          />
        );
      }
      return (
        <Box
          sx={{
            opacity: disabled ? 0.45 : 1,
            pointerEvents: disabled ? "none" : undefined,
            maxWidth: "100%",
            // The trigger's ↵ shows on the cursor row only (like row actions);
            // elsewhere it takes no room, so no blank gap at the right (D-11).
            "& [data-ui-keycap]": { display: isCursor || menuOpenId === def.id ? undefined : "none" },
          }}
        >
          <ChoiceMenu<string>
            label={def.label}
            value={value}
            options={(def.options ?? []).map((o) => ({
              id: o.id,
              title: o.label,
              short: o.short ?? o.label,
              detail: o.detail,
              icon: o.icon,
            }))}
            onChange={(next) => commit(def, next)}
            chord="↵"
            open={menuOpenId === def.id}
            onOpenChange={(open) => {
              setCursorId(def.id);
              setMenuOpenId(open ? def.id : null);
            }}
          />
        </Box>
      );
    }
    if (def.kind === "action" && def.status) {
      // A picker-style action shows its current value; Enter opens it.
      return (
        <Stack2>
          {def.status}
          {/* Same slot on every picker row; it reads inactive off the cursor row (L70). */}
          <Keycap keys="↵" size="xs" state={isCursor ? "active" : "inactive"} />
          {def.opens ? <OpensChevron /> : null}
        </Stack2>
      );
    }
    if (def.kind === "action") {
      // Destructive actions open their confirm modal, so they end with › too (L68).
      const opens = def.opens || def.danger || Boolean(def.confirm);
      return (
        <Action
          variant={def.danger ? "ghost" : (def.actionVariant ?? "secondary")}
          shortcut={isCursor ? "↵" : undefined}
          trailingIcon={opens ? <OpensChevron /> : undefined}
          disabled={disabled}
          onClick={() => {
            setCursorId(def.id);
            activate(row);
          }}
          sx={def.danger && !disabled ? { color: tokens.tones.error.fg } : undefined}
        >
          {def.actionLabel ?? "Run"}
        </Action>
      );
    }
    if (def.kind === "text") {
      const value = String(get(def) ?? "");
      const error = def.validate?.(value);
      const lines = value.split("\n").filter((l) => l.trim()).length;
      return (
        <Stack2>
          {def.validate ? (
            error ? (
              <ToneGlyph tone="error" label={error} icon={ErrorOutlineOutlined} />
            ) : (
              <StatusGlyph status="done" label="Valid" size={13} />
            )
          ) : null}
          <MonoValue>
            {def.masked
              ? value || "Not set"
              : def.multiline
                ? `${String(lines)} lines`
                : value
                  ? value.length > 34
                    ? `…${value.slice(-32)}`
                    : value
                  : (def.placeholder ?? "Empty")}
          </MonoValue>
        </Stack2>
      );
    }
    return def.status ?? null;
  };

  const setRowRef = (id: string) => (el: HTMLElement | null): void => {
    if (el) rowRefs.current.set(id, el);
    else rowRefs.current.delete(id);
  };

  /** Open panel rows with their children, for the sticky group header (L77). */
  const groupOpenPanels = (rows: readonly FlatRow[]): { head: FlatRow; children: FlatRow[] }[] => {
    const out: { head: FlatRow; children: FlatRow[] }[] = [];
    for (const row of rows) {
      const last = out[out.length - 1];
      if (row.parentId && last && last.head.def.id === row.parentId) last.children.push(row);
      else out.push({ head: row, children: [] });
    }
    return out;
  };

  const renderRow = (row: FlatRow): React.JSX.Element => {
    const def = row.def;
    const isCursor = row.def.id === cursorRow?.def.id;
    if (def.card && row.depth === 0 && !terms.length) {
      // Level 1 of a card section: the item card; `↵` / `'`+label opens it.
      return (
        <SettingsItemCard
          key={def.id}
          id={def.id}
          facts={def.card}
          isCursor={isCursor}
          label={cardLabelsBySection.get(row.sectionId)?.get(def.id)}
          armed={labelsArmed}
          keysLive={keysLive}
          rowRef={setRowRef(def.id)}
          onClick={() => enterCard(row.sectionId, def.id)}
        />
      );
    }
    const disabled = isDisabled(def);
    const isModified = modified(def);
    const markImpact =
      def.cacheImpact ??
      (def.kind === "panel"
        ? (def.children?.find((c) => c.cacheImpact === "live")?.cacheImpact ??
          def.children?.find((c) => c.cacheImpact)?.cacheImpact)
        : undefined);
    const editing = editingId === def.id && def.kind === "text";
    const isOpen = def.kind === "panel" && (expanded.has(def.id) || (terms.length > 0 && flat.some((r) => r.parentId === def.id)));
    const description = disabled && isCursor
        ? def.disabled
        : def.cacheImpact === "new"
          ? `${def.description ?? ""} · New sessions only`
          : def.cacheImpact === "live"
            ? `${def.description ?? ""} · Applies live`
            : def.description;
    return (
      <FocusFrame
        key={def.id}
        focused={isCursor}
        radius="control"
        sx={{
          ml: row.depth ? uiSize(22) : 0,
          scrollMarginTop: uiSize(56),
          scrollMarginBottom: uiSize(12),
          bgcolor: isCursor ? tokens.surface.hover : undefined,
        }}
      >
        <Box
          ref={setRowRef(def.id)}
          data-settings-row={def.id}
          data-settings-cursor={isCursor ? "true" : undefined}
          onClick={() => {
            setCursorId(def.id);
            if (!terms.length) setActiveSectionId(row.sectionId);
            if (def.kind === "panel") toggleExpanded(def.id);
          }}
          sx={{
            display: "grid",
            gridTemplateColumns: stacked ? `${uiSize(16)} minmax(0, 1fr) auto` : `${uiSize(16)} minmax(0, 1fr) auto auto`,
            gridTemplateAreas: stacked ? `"glyph text key" ". control control"` : `"glyph text control key"`,
            columnGap: uiSize(10),
            rowGap: uiSize(6),
            alignItems: "center",
            px: uiSize(10),
            py: uiSize(7),
            minHeight: uiSize(40),
            cursor: "default",
            borderRadius: `${String(UI_RADIUS.control)}px`,
          }}
        >
          <FirstLineGlyph
            linePx={12.5}
            lineHeight={1.48}
            sx={{
              gridArea: "glyph",
              alignSelf: "start",
              color: disabled ? tokens.text.muted : isCursor ? tokens.accent.fg : tokens.text.secondary,
            }}
          >
            {def.glyph}
          </FirstLineGlyph>
          <Box sx={{ gridArea: "text", minWidth: 0, display: "flex", flexDirection: "column", gap: "1px" }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(5), minWidth: 0 }}>
              {def.kind === "panel" ? (
                <ChevronRightRounded
                  sx={{
                    fontSize: uiSize(13),
                    color: tokens.text.muted,
                    ml: `calc(${uiSize(3)} * -1)`,
                    transform: isOpen ? "rotate(90deg)" : "none",
                    transition: "transform 120ms ease",
                    flexShrink: 0,
                  }}
                />
              ) : null}
              <Text
                role="body"
                weight={UI_WEIGHT.medium}
                tone={disabled ? "muted" : "primary"}
                truncate
              >
                <Highlight text={def.label} terms={terms} />
              </Text>
              {markImpact ? (
                <CacheImpactMark
                  label={
                    markImpact === "live"
                      ? "Applies live: rebuilds the prompt cache of warm sessions (confirmed)"
                      : "Rebuilds the prompt cache for new sessions only"
                  }
                />
              ) : null}
              <Tooltip title={isModified ? (openCard ? "Modified · ⌫ resets" : "Modified · u resets") : ""} disableInteractive>
                <Box
                  component="span"
                  aria-label={isModified ? "Modified" : undefined}
                  sx={{
                    width: uiSize(6),
                    height: uiSize(6),
                    borderRadius: "50%",
                    flexShrink: 0,
                    bgcolor: tokens.accent.main,
                    opacity: isModified ? 1 : 0,
                  }}
                />
              </Tooltip>
            </Box>
            {description ? (
              <Text role="caption" tone="muted" sx={{ overflowWrap: "anywhere" }}>
                <Highlight text={description} terms={terms} />
              </Text>
            ) : null}
          </Box>
          <Box
            sx={{
              gridArea: "control",
              display: "flex",
              justifyContent: stacked ? "flex-start" : "flex-end",
              alignItems: "center",
              minWidth: 0,
              maxWidth: stacked ? "100%" : uiSize(320),
            }}
          >
            {/* The cursor row's control keys are the dialog's (C-06). */}
            <KeyScope focused={keysLive}>{renderControl(row)}</KeyScope>
          </Box>
          <Box sx={{ gridArea: "key", display: "flex", justifyContent: "flex-end", minWidth: uiSize(12) }}>
            {row.mnemonic ? (
              // Mnemonics fire from anywhere in the list / card, so they scope to the dialog, not the row (L70).
              <KeyScope focused={keysLive}>
                <Keycap keys={row.mnemonic.toUpperCase()} size="xs" state={isCursor ? "active" : "available"} />
              </KeyScope>
            ) : null}
          </Box>
        </Box>
        {def.kind === "text" && (editing || def.multiline) && (isCursor || editing) ? (
          <Box sx={{ px: uiSize(10), pb: uiSize(9), pl: `calc(${uiSize(10)} + ${uiSize(16)} + ${uiSize(10)})` }}>
            {renderEditor(def, editing)}
          </Box>
        ) : null}
      </FocusFrame>
    );
  };

  const renderEditor = (def: SettingDef, editing: boolean): React.JSX.Element => {
    const staged = def.staged ? drafts[def.id] : undefined;
    const value = staged ?? String(get(def) ?? "");
    const error = def.validate?.(value);
    const fieldSx = {
      width: "100%",
      boxSizing: "border-box" as const,
      padding: `${uiSize(6)} ${uiSize(8)}`,
      borderRadius: `${String(UI_RADIUS.inset)}px`,
      border: `1px solid ${editing ? tokens.border.focus : tokens.border.subtle}`,
      background: tokens.surface.canvas,
      color: tokens.text.primary,
      fontFamily: UI_FONT_FAMILY.mono,
      fontSize: UI_TYPE.sm,
      lineHeight: 1.5,
      outline: "none",
      resize: "none" as const,
    };
    const common = {
      value,
      readOnly: !editing,
      placeholder: def.placeholder,
      // A click into a field moves the row cursor there too, so Esc / ↵ act
      // on the field being edited, not on a stale cursor row (L-02).
      onFocus: () => {
        setCursorId(def.id);
        setEditingId(def.id);
      },
      onBlur: () => {
        // Leaving a staged field (a click away) drops its unsaved draft: only
        // ↵ saves a credential, a stale masked draft never lingers (L-02).
        if (def.staged) dropDraft(def.id);
        setEditingId((cur) => (cur === def.id ? null : cur));
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const next = e.target.value;
        if (def.staged) setDrafts((prev) => ({ ...prev, [def.id]: next }));
        else set(def, next);
      },
      "data-desktop-vim": "off",
      "aria-label": def.label,
    };
    return (
      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(4) }}>
        {def.multiline ? (
          <textarea
            {...common}
            ref={(el) => {
              if (el) editorRefs.current.set(def.id, el);
            }}
            rows={Math.min(8, Math.max(3, value.split("\n").length))}
            style={fieldSx}
          />
        ) : (
          <input
            {...common}
            type={def.masked && !editing ? "password" : "text"}
            ref={(el) => {
              if (el) editorRefs.current.set(def.id, el);
            }}
            style={fieldSx}
          />
        )}
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), flexWrap: "wrap" }}>
          {error ? (
            <Text role="micro" tone="error">
              {error}
            </Text>
          ) : null}
          {/* While editing, the field owns Esc / ↵ (the dialog × shows inactive). */}
          <KeyClaim keys={["Esc", "↵"]} active={editing}>
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), ml: "auto" }}>
              <Keycap keys={editing ? (def.staged ? "↵" : "Esc") : "↵"} size="xs" state={editing ? "active" : "available"} />
              <Text role="micro" tone="muted">
                {editing ? (def.staged ? "saves" : "done") : "edit"}
              </Text>
              {/* Second keys are keycaps, not prose (C-05). */}
              {editing && (def.staged || def.onSubmit) ? (
                <>
                  <Keycap keys={def.staged ? "Esc" : "↵"} size="xs" state="active" />
                  <Text role="micro" tone="muted">
                    {/* An untouched staged field still has one live Esc (C-05). */}
                    {def.staged ? (staged !== undefined ? "discards" : "cancels") : "adds"}
                  </Text>
                </>
              ) : null}
            </Box>
          </KeyClaim>
        </Box>
      </Box>
    );
  };

  // ---- section list ---------------------------------------------------------
  const sectionAttention = (s: SettingsSection): number =>
    s.rows.reduce((sum, r) => sum + (r.attention ? 1 : 0) + (r.children ?? []).filter((c) => c.attention).length, 0);
  const totalRows = sections.reduce((sum, s) => sum + s.rows.length + s.rows.reduce((n, r) => n + (r.children?.length ?? 0), 0), 0);

  const renderSectionItem = (s: SettingsSection, index: number): React.JSX.Element => {
    const active = s.id === highlightedSectionId;
    const count = terms.length ? (matchCount.get(s.id) ?? 0) : s.rows.length;
    const dim = terms.length > 0 && count === 0;
    const attention = sectionAttention(s);
    const showLabel = railMode || !compactTabs || active;
    return (
      // One tooltip per tab (V-06: no nested Tooltip on the attention dot).
      <Tooltip
        key={s.id}
        title={[showLabel ? "" : s.title, attention > 0 && !terms.length ? `${String(attention)} need attention` : ""]
          .filter(Boolean)
          .join(" · ")}
        disableInteractive
      >
      <ButtonBase
        role="tab"
        aria-selected={active}
        data-ui-settings-tab={s.id}
        aria-label={s.title}
        tabIndex={-1}
        onClick={() => goSection(index)}
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(7),
          height: uiSize(railMode ? 30 : 26),
          px: uiSize(8),
          flexShrink: 0,
          width: railMode ? "100%" : "auto",
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: active ? tokens.accent.softBg : "transparent",
          color: active ? tokens.accent.fg : tokens.text.secondary,
          opacity: dim ? 0.45 : 1,
          fontFamily: UI_FONT_FAMILY.ui,
          fontSize: UI_TYPE.base,
          fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
          whiteSpace: "nowrap",
          "&:hover": { bgcolor: active ? tokens.accent.softBg : tokens.surface.hover },
        }}
      >
        <Box component="span" sx={{ display: "inline-flex", flexShrink: 0 }}>
          {s.glyph}
        </Box>
        {showLabel ? (
          <Box component="span" sx={{ flex: railMode ? 1 : "none", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", textAlign: "left" }}>
            {railMode ? s.title : s.shortTitle}
          </Box>
        ) : null}
        {attention > 0 && !terms.length ? (
          <Box
            component="span"
            role="img"
            aria-label={`${String(attention)} need attention`}
            sx={{ width: uiSize(6), height: uiSize(6), borderRadius: "50%", flexShrink: 0, bgcolor: tokens.tones.warning.solid }}
          />
        ) : null}
        {railMode || terms.length ? (
          <Text role="mono" tone={active ? "accent" : "muted"} tabular sx={{ fontSize: UI_TYPE.xs, minWidth: uiSize(12), textAlign: "right" }}>
            {count}
          </Text>
        ) : null}
        {/* Section digits are the dialog's keys (L70): dim while a field / layer owns them (C-06). */}
        <KeyScope focused={keysLive}>
          <Keycap keys={String(index + 1)} size="xs" state={active ? "active" : "available"} />
        </KeyScope>
      </ButtonBase>
      </Tooltip>
    );
  };

  // ---- rows column (grouped by section, sticky headers) --------------------
  const groups = sections
    .map((s) => ({ section: s, rows: flat.filter((r) => r.sectionId === s.id) }))
    .filter((g) => g.rows.length > 0);

  // L74: while the field is focused its Esc (clear / leave search) owns the
  // key, so the dialog's Close `Esc` shows inactive.
  const searchField = (
    <KeyClaim keys={["Esc"]} active={searchFocused}>
    <Box
      onClick={() => searchRef.current?.focus()}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(6),
        height: uiSize(26),
        width: uiSize(railMode ? 300 : 220),
        maxWidth: "40vw",
        px: uiSize(8),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${searchFocused ? tokens.border.focus : tokens.border.subtle}`,
      }}
    >
      <SearchRounded sx={{ fontSize: uiSize(14), color: tokens.text.muted, flexShrink: 0 }} />
      <Box
        component="input"
        ref={searchRef}
        value={query}
        placeholder={`Search ${String(totalRows)} settings`}
        aria-label="Search settings"
        data-desktop-vim="off"
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setSearchFocused(false)}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          setQuery(e.target.value);
          setOpenCardId(null);
          setLabelsArmed(false);
        }}
        sx={{
          flex: 1,
          minWidth: 0,
          border: 0,
          outline: "none",
          bgcolor: "transparent",
          color: tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.ui,
          fontSize: UI_TYPE.base,
          p: 0,
          "&::placeholder": { color: tokens.text.muted, opacity: 1 },
        }}
      />
      {terms.length ? (
        <Text role="mono" tone="muted" tabular sx={{ fontSize: UI_TYPE.xs, whiteSpace: "nowrap" }}>
          {matches.length
            ? `${matchPosition > 0 ? String(matchPosition) : "–"}/${String(matches.length)}`
            : "0"}
        </Text>
      ) : null}
      <Keycap keys={searchFocused ? "Esc" : "/"} size="xs" state={searchFocused ? "active" : "available"} />
    </Box>
    </KeyClaim>
  );

  const enterLabel = cursorRow?.def.card && !terms.length
    ? "Open"
    : { panel: cursorRow && expanded.has(cursorRow.def.id) && !terms.length ? "Collapse" : "Expand", choice: "Pick", toggle: "Toggle", text: "Edit", info: "—", action: cursorRow?.def.status ? "Open" : "Run" }[
        cursorRow?.def.kind ?? "info"
      ];
  const escLabel = labelsArmed ? "Cancel labels" : query ? "Clear search" : cursorRow?.parentId ? "Back" : "Close";
  const footerOwnsEsc = keysLive && (Boolean(openCard) || escLabel !== "Close");
  const cursorSteps = cursorRow?.def.kind === "choice" || cursorRow?.def.kind === "toggle";
  const footerHints: { keys: string; label: string; priority: number }[] = openCard
    ? [
        // Level 2: the detail card's own grammar.
        { keys: "J K", label: "Action", priority: 0 },
        { keys: "A–Z", label: "Run action", priority: 0 },
        { keys: "↵", label: enterLabel, priority: 0 },
        ...(cursorSteps ? [{ keys: "H L", label: "Change", priority: 0 }] : []),
        { keys: "⌫", label: "Reset", priority: 1 },
        { keys: "?", label: "Keys", priority: 0 },
        // `H` is the card's own Back action (one cap per key, C-07).
        { keys: "Esc", label: "Back to list", priority: 0 },
      ]
    : [
        { keys: "/", label: "Search", priority: 0 },
        ...(terms.length ? [{ keys: "n N", label: "Match", priority: 0 }] : []),
        { keys: "1–8", label: "Section", priority: 1 },
        { keys: "J K", label: "Row", priority: 0 },
        ...(sectionHasCards && !terms.length
          ? [{ keys: "' A–Z", label: labelsArmed ? "Press a letter" : "Open card", priority: 0 }]
          : [{ keys: "H L", label: "Change", priority: 0 }]),
        { keys: "↵", label: enterLabel, priority: 0 },
        { keys: "A–Z", label: "Jump", priority: 1 },
        { keys: "u", label: "Reset", priority: 1 },
        { keys: "?", label: "Keys", priority: 0 },
        // Plain Close is the header × (L79: one Esc); the footer names Esc only
        // when it means something else, and then claims it from the ×.
        ...(escLabel !== "Close" ? [{ keys: "Esc", label: escLabel, priority: 0 }] : []),
      ];

  return (
    <>
    <Overlay
      intent="inspector"
      size="workspace"
      surface="desktop"
      bodyPadding={false}
      title="Settings"
      subtitle={compactFooter ? undefined : "Changes apply immediately"}
      headerActions={searchField}
      onClose={onClose}
      shortcuts={[]}
      sx={{
        // Workspace size: the window minus a fixed, unscaled 24px margin (L55).
        width: "calc(100vw - 48px)",
        height: "calc(100vh - 48px)",
        maxWidth: "none",
        maxHeight: "none",
        flexShrink: 0,
        alignSelf: "center",
      }}
    >
      <Box
        ref={rootRef}
        tabIndex={-1}
        data-desktop-modal-keys="own"
        data-ui-settings-center="true"
        data-ui-settings-layout={railMode ? "rail" : "tabs"}
        sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, outline: "none", position: "relative" }}
      >
        <Box
          ref={bodyRef}
          sx={{ display: "flex", flexDirection: railMode ? "row" : "column", flex: 1, minHeight: 0 }}
        >
          <Box
            role="tablist"
            aria-orientation={railMode ? "vertical" : "horizontal"}
            sx={
              railMode
                ? {
                    width: uiSize(RAIL_DESIGN_PX),
                    flexShrink: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: "2px",
                    p: uiSize(8),
                    borderRight: `1px solid ${tokens.border.subtle}`,
                    bgcolor: tokens.surface.subtle,
                    overflowY: "auto",
                  }
                : {
                    display: "flex",
                    alignItems: "center",
                    gap: uiSize(2),
                    px: uiSize(10),
                    py: uiSize(5),
                    flexShrink: 0,
                    borderBottom: `1px solid ${tokens.border.subtle}`,
                    bgcolor: tokens.surface.subtle,
                    overflowX: "auto",
                    scrollbarWidth: "none",
                  }
            }
          >
            {sections.map(renderSectionItem)}
          </Box>

          <Box
            ref={rowsScrollRef}
            sx={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              overflowY: "auto",
              bgcolor: tokens.surface.canvas,
              // Sticky stack (L77): an open group's header sticks under the section header.
              "--settings-section-h": `${String(sectionHeaderH)}px`,
            }}
          >
            <Box sx={{ maxWidth: uiSize(ROWS_MAX_DESIGN_PX), mx: "auto", px: uiSize(stacked ? 10 : 18), pb: uiSize(18) }}>
              {groups.length === 0 ? (
                <Box sx={{ py: uiSize(40), textAlign: "center" }}>
                  <Text role="body" tone="muted">
                    {`No settings match “${query}”.`}
                  </Text>
                </Box>
              ) : (
                groups.map(({ section, rows }, groupIndex) => (
                  <Box key={section.id} component="section" aria-label={section.title}>
                    <Box
                      ref={groupIndex === 0 ? setSectionHeaderEl : undefined}
                      sx={{
                        position: "sticky",
                        top: 0,
                        zIndex: 3,
                        isolation: "isolate",
                        bgcolor: tokens.surface.canvas,
                        display: "flex",
                        alignItems: "baseline",
                        gap: uiSize(8),
                        pt: uiSize(14),
                        pb: uiSize(8),
                        px: uiSize(10),
                        borderBottom: `1px solid ${tokens.border.subtle}`,
                        mb: uiSize(6),
                      }}
                    >
                      {openCard && section.id === activeSectionId ? (
                        <>
                          <ButtonBase
                            tabIndex={-1}
                            onClick={closeCard}
                            sx={{ borderRadius: `${String(UI_RADIUS.tail)}px`, "&:hover": { color: tokens.text.primary } }}
                          >
                            <Text role="section" tone="muted" sx={{ whiteSpace: "nowrap" }}>
                              {section.title}
                            </Text>
                          </ButtonBase>
                          <ChevronRightRounded sx={{ fontSize: uiSize(13), color: tokens.text.muted, alignSelf: "center" }} />
                          <Text role="section" truncate sx={{ flex: 1, minWidth: 0 }}>
                            {openCard.card?.name ?? openCard.label}
                          </Text>
                        </>
                      ) : (
                        <>
                          <Text role="section" sx={{ whiteSpace: "nowrap" }}>
                            {section.title}
                          </Text>
                          <Text role="caption" tone="muted" truncate sx={{ flex: 1 }}>
                            {terms.length ? `${String(matchCount.get(section.id) ?? 0)} matches` : section.caption}
                          </Text>
                          {!terms.length && section.rows.some((r) => r.card) ? (
                            <KeyScope focused={keysLive}>
                              <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), alignSelf: "center", flexShrink: 0 }}>
                                <Keycap keys="'" size="xs" state={labelsArmed ? "active" : "available"} />
                                <Text role="micro" tone={labelsArmed ? "accent" : "muted"} sx={{ whiteSpace: "nowrap" }}>
                                  {labelsArmed ? "Press a card's letter" : "Labels"}
                                </Text>
                              </Box>
                            </KeyScope>
                          ) : null}
                        </>
                      )}
                      <KeyScope focused={keysLive}>
                        <Keycap
                          keys={String(sections.indexOf(section) + 1)}
                          size="xs"
                          state={section.id === highlightedSectionId ? "active" : "inactive"}
                        />
                      </KeyScope>
                    </Box>
                    {openCard?.card && section.id === activeSectionId ? (
                      <SettingsDetailCard
                        facts={openCard.card}
                        details={openCard.details ?? []}
                        keysLive={keysLive}
                        onBack={closeCard}
                        hStepsChoice={cursorRow?.def.kind === "toggle" || cursorRow?.def.kind === "choice"}
                      >
                        {rows.map(renderRow)}
                      </SettingsDetailCard>
                    ) : (
                      <Box
                        sx={{
                          display: "flex",
                          flexDirection: "column",
                          gap: !terms.length && section.rows.some((r) => r.card) ? uiSize(6) : "2px",
                          // Own stacking context: row focus frames (z 4) stay under the sticky header.
                          isolation: "isolate",
                        }}
                      >
                        {groupOpenPanels(rows).map((g) =>
                          g.children.length === 0 ? (
                            renderRow(g.head)
                          ) : (
                            <Box key={`group:${g.head.def.id}`} data-settings-group={g.head.def.id}>
                              {/* The open panel's header sticks under the section header while its rows scroll (L77). */}
                              <Box
                                sx={{
                                  position: "sticky",
                                  top: "var(--settings-section-h)",
                                  zIndex: 2,
                                  bgcolor: tokens.surface.canvas,
                                  boxShadow: `0 1px 0 ${tokens.border.subtle}`,
                                }}
                              >
                                {renderRow(g.head)}
                              </Box>
                              {/* Own stacking context: child focus frames (z 4) paint under the stuck header. */}
                              <Box
                                sx={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: "2px",
                                  pt: "2px",
                                  position: "relative",
                                  zIndex: 0,
                                  isolation: "isolate",
                                }}
                              >
                                {g.children.map(renderRow)}
                              </Box>
                            </Box>
                          ),
                        )}
                      </Box>
                    )}
                  </Box>
                ))
              )}
            </Box>
          </Box>
        </Box>

        {/* Footer key hints: one line, lower-priority hints shed when narrow. */}
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(12),
            px: uiSize(14),
            height: uiSize(30),
            flexShrink: 0,
            overflow: "hidden",
            borderTop: `1px solid ${tokens.border.subtle}`,
            bgcolor: tokens.surface.subtle,
          }}
        >
          {/* Dim while a field, menu or nested modal owns the keys (L70/L74). */}
          <KeyScope focused={keysLive}>
            <KeyClaim keys={["Esc"]} active={footerOwnsEsc}>
              {footerHints
                .filter((h) => !compactFooter || h.priority === 0)
                .map((hint) => (
                  <Box key={hint.keys} sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
                    <Keycap keys={hint.keys} size="xs" />
                    <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
                      {hint.label}
                    </Text>
                  </Box>
                ))}
            </KeyClaim>
          </KeyScope>
          <Box sx={{ flex: 1 }} />
          {!compactFooter ? (
            <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
              {`Synced · hawk · ${new Date(DEMO_NOW).toISOString().slice(11, 16)} UTC`}
            </Text>
          ) : null}
        </Box>

        {/* A nested modal's own × owns Esc; the Settings × shows inactive (L79). */}
        <KeyClaim keys={["Esc"]} active={helpOpen || Boolean(pendingConfirm) || Boolean(pendingCache)}>
        {helpOpen ? <KeyHelp onClose={() => setHelpOpen(false)} /> : null}
        {pendingConfirm ? (
          <ModalScrim onDismiss={() => setPendingConfirm(null)}>
            <SettingsConfirm
              facts={pendingConfirm.facts}
              triggerKey={pendingConfirm.triggerKey}
              onConfirm={() => {
                pendingConfirm.run();
                setPendingConfirm(null);
              }}
              onCancel={() => setPendingConfirm(null)}
            />
          </ModalScrim>
        ) : null}
        {pendingCache ? (
          <ModalScrim onDismiss={() => setPendingCache(null)}>
            <CacheImpactConfirm
              changes={pendingCache.changes}
              cache={pendingCache.cache}
              sessionLabel={pendingCache.sessionLabel}
              sessions={pendingCache.sessions}
              onApply={() => {
                pendingCache.apply();
                setPendingCache(null);
              }}
              onCancel={() => setPendingCache(null)}
            />
          </ModalScrim>
        ) : null}
        </KeyClaim>
      </Box>
    </Overlay>
    {/* Without a host picker (other stories), Settings opens the picker itself. */}
    <DesktopThemePicker
      open={ownPickerSlot !== null}
      initialSlot={ownPickerSlot ?? undefined}
      onClose={() => setOwnPickerSlot(null)}
    />
    </>
  );
}

/** Nested confirms sit in the shared scrim (L8), above the Settings rows. */
function ModalScrim({ onDismiss, children }: { onDismiss: () => void; children: ReactNode }): React.JSX.Element {
  return (
    <ModalLayer onDismiss={onDismiss} zIndex={6}>
      {children}
    </ModalLayer>
  );
}

function Stack2({ children }: { children: ReactNode }): React.JSX.Element {
  return <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(8), minWidth: 0 }}>{children}</Box>;
}

const HELP_GROUPS: readonly { title: string; rows: readonly (readonly [string, string])[] }[] = [
  {
    title: "Find",
    rows: [
      ["/", "Search every section (live filter)"],
      ["↵", "Leave search, cursor on first match"],
      ["n  N", "Next / previous match"],
      ["Esc", "Clear search"],
    ],
  },
  {
    title: "Move",
    rows: [
      ["1–8", "Section"],
      ["[  ]", "Previous / next section"],
      ["J  K", "Next / previous row"],
      ["gg  G", "First / last row"],
      ["Ctrl-D  Ctrl-U", "Half page"],
      ["A–Z", "Jump to the row with that key"],
    ],
  },
  {
    title: "Change",
    rows: [
      ["H  L", "Previous / next value now"],
      ["↵", "Toggle, open picker, run, expand"],
      ["L  H", "Expand / collapse a group"],
      ["Shift-J  K", "Reorder inside a layout list"],
      ["u", "Reset row to default (● marks modified)"],
      ["Esc", "Leave field · back to parent · close"],
    ],
  },
  {
    title: "Cards (Providers, Machines, Usage, Diagnostics)",
    rows: [
      ["'  A–Z", "Label the cards, then open one by its letter"],
      ["↵  L", "Open the card under the cursor"],
      ["A–Z", "Inside a card: run that action (› opens a confirm)"],
      ["⌫", "Inside a card: reset the row to default"],
      ["H  Esc", "Back to the list"],
      ["⌘↵", "Confirm; the action's key again also confirms"],
    ],
  },
];

function KeyHelp({ onClose }: { onClose: () => void }): React.JSX.Element {
  return (
    <ModalLayer onDismiss={onClose} zIndex={5}>
      <Overlay
        intent="inspector"
        size="wide"
        title="Settings keys"
        onClose={onClose}
        shortcuts={[{ keys: "?", label: "also closes" }]}
      >
        <Box
          role="document"
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fit, minmax(${uiSize(220)}, 1fr))`,
            gap: uiSize(16),
          }}
        >
          {HELP_GROUPS.map((group) => (
            <Box key={group.title} sx={{ display: "flex", flexDirection: "column", gap: uiSize(6) }}>
              <Text role="overline" tone="muted">
                {group.title}
              </Text>
              {group.rows.map(([keys, label]) => (
                <Box key={`${keys}${label}`} sx={{ display: "flex", alignItems: "center", gap: uiSize(8) }}>
                  <Box
                    data-shortcut-reference=""
                    sx={{ display: "inline-flex", gap: uiSize(3), minWidth: uiSize(84), flexShrink: 0 }}
                  >
                    {/* Reference content, not live keys: the sheet's only live
                        Esc is its own close (one live Esc, L74). */}
                    {keys.split("  ").map((k) => (
                      <Keycap key={k} keys={k} size="xs" state="inactive" />
                    ))}
                  </Box>
                  <Text role="caption" tone="secondary">
                    {label}
                  </Text>
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      </Overlay>
    </ModalLayer>
  );
}
