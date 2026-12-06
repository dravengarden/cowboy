/**
 * Desktop Settings & Control Center (requirement L55).
 *
 * A workspace-size modal (the window minus a fixed 24px margin): section list
 * left, setting rows right. One flat row model drives everything — search,
 * vim motions, mnemonics, reset and the modified dot — so every production
 * setting (parity doc §2) is reachable with the same grammar:
 *
 *   /  search all sections (n/N next/prev match, Esc clears)
 *   1–9, [ ]  sections        J/K  rows (gg/G ends, Ctrl-D/U half page)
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
  CachedOutlined,
  CallMadeOutlined,
  ChevronRightRounded,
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
  LabelOutlined,
  LaptopMacOutlined,
  LightModeOutlined,
  LockClockOutlined,
  LockOutlined,
  LoginOutlined,
  LogoutOutlined,
  ManageSearchOutlined,
  MeetingRoomOutlined,
  MemoryOutlined,
  NotesOutlined,
  NotificationsOutlined,
  OpenInBrowserOutlined,
  PaletteOutlined,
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
  TimerOutlined,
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
import { appearancePalette } from "@cowboy/web/appearanceThemes";
import { useThemeMode, type Mode as ThemeMode } from "@cowboy/web/theme";
import { ProviderMark } from "@cowboy/web/components";
import {
  Action,
  CacheImpactConfirm,
  CacheImpactMark,
  type CacheImpactSession,
  ChoiceMenu,
  DEFAULT_ACCENT_THEME_ID,
  FirstLineGlyph,
  FocusFrame,
  Keycap,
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
  resolveCowboyUiTokens,
  useUiTokens,
  type CacheImpactChange,
  type CacheImpactState,
  type UiTone,
} from "@cowboy/web/ui";
import { useTheme } from "@mui/material";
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

// ---------------------------------------------------------------------------
// Public contract (kept from the previous DesktopKeyboardModals settings modal)
// ---------------------------------------------------------------------------

export type SettingsSectionId =
  | "appearance"
  | "editor"
  | "notifications"
  | "providers"
  | "machines"
  | "usage"
  | "account"
  | "agents"
  | "review";

export interface DesktopWorkspaceModalProps {
  initialSection?: SettingsSectionId | "themes" | undefined;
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
  /** Destructive action: Enter arms, a second Enter runs. */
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
              color: active ? tokens.accent.main : tokens.text.secondary,
              boxShadow: active ? `inset 0 0 0 1px ${tokens.accent.softBorder}` : "none",
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.sm,
              fontWeight: 600,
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

/** Seven-colour strip: canvas, panel, text, accent, success, warning, error. */
function ThemeSwatches({ dark }: { dark: boolean }): React.JSX.Element {
  const tokens = useUiTokens();
  const pal = appearancePalette(DEFAULT_ACCENT_THEME_ID, dark);
  const slot = resolveCowboyUiTokens({
    mode: dark ? "dark" : "light",
    canvas: pal.background.default,
    paper: pal.background.paper,
    primary: pal.primary.main,
    secondary: pal.secondary.main,
    primaryContrastText: pal.primary.contrastText,
    textPrimary: pal.text.primary,
    textSecondary: pal.text.secondary,
  });
  const colours = [
    slot.surface.canvas,
    slot.surface.panel,
    slot.text.primary,
    slot.accent.main,
    slot.tones.success.solid,
    slot.tones.warning.solid,
    slot.tones.error.solid,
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
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const { snapshot } = useDesktopCockpitData();
  const reading = useReadingSettings();
  // Theme is the app's real persisted mode (the same store production Settings write).
  const themeControls = useThemeMode();

  // ---- local mock state (non-wired rows) ---------------------------------
  const [values, setValues] = useState<Record<string, SettingValue>>({});
  const [updateApplied, setUpdateApplied] = useState(false);
  const [clientReloaded, setClientReloaded] = useState(false);
  const [agentKind, setAgentKind] = useState<DemoProviderId>("claude-code");
  const [layoutOrder, setLayoutOrder] = useState(["usage", "machines", "cache", "runtime", "logs"]);
  const [projects, setProjects] = useState([
    { id: "columbus", profile: "columbus-fleet", preset: "Astra Max", coordinator: "Columbus planning" },
    { id: "cowboy", profile: "cowboy-desktop", preset: "Fable Max", coordinator: "Cockpit v4 design" },
  ]);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());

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
    const themeSlot = (slot: "dark" | "light", name: string): SettingDef =>
      action(`appearance.theme.${slot}`, slot === "dark" ? "Dark theme" : "Light theme",
        `Used when Mode resolves to ${slot}${isDark === (slot === "dark") ? " · active now" : ""} · ␣UT opens the picker`,
        slot === "dark" ? <DarkModeOutlined sx={g14} /> : <LightModeOutlined sx={g14} />,
        "Choose",
        () => (onOpenThemePicker ? onOpenThemePicker(slot) : onNotify(`Theme picker (${slot}) · ␣UT`)),
        {
          keywords: `theme colour color scheme ${name} picker swatch`,
          status: (
            <Stack2>
              <ThemeSwatches dark={slot === "dark"} />
              <Text role="body" tone="secondary" sx={{ whiteSpace: "nowrap", fontSize: UI_TYPE.sm }}>
                {name}
              </Text>
            </Stack2>
          ),
        });
    const appearance: SettingDef[] = [
      choice("appearance.mode", "Mode", "Follow the system or pin dark or light", <ContrastOutlined sx={g14} />,
        [
          { id: "system", label: "System" },
          { id: "dark", label: "Dark" },
          { id: "light", label: "Light" },
        ], "system", {
          key: "m",
          keywords: "theme color colour mode palette dark light appearance",
          read: () => themeControls.mode,
          write: (v) => themeControls.setMode(String(v) as ThemeMode),
        }),
      themeSlot("dark", "Draven Garden Dark"),
      themeSlot("light", "Draven Garden Light"),
      choice("appearance.iconFamily", "App icon", "Flat or Flow style; its colour follows the theme", <AppsOutlined sx={g14} />,
        opts("Flat", "Flow"), "Flow", { keywords: "app icon style" }),
      choice("appearance.font", "Reading font", "Typeface used for transcript prose", <FontDownloadOutlined sx={g14} />,
        FONT_PRESETS.map((p) => ({ id: p.id, label: p.label })),
        DEFAULT_FONT_ID,
        {
          keywords: "typeface serif sans",
          read: () => getFontPreset(reading.fontVariant).id,
          write: (v) => {
            setFontVariant(String(v));
            onNotify(`Reading font → ${getFontPreset(String(v)).label}`);
          },
        }),
      choice("appearance.fontSize", "Font size", "Scales all text and chrome together (50–100%)", <FormatSizeOutlined sx={g14} />,
        FONT_SCALE_PRESETS.map((s) => ({ id: String(s), label: `${String(Math.round(s * 100))}%` })),
        String(FONT_SCALE_DEFAULT),
        {
          ordered: true,
          key: "s",
          keywords: "scale zoom density text size",
          read: () => String(nearestPreset(reading.fontScale, FONT_SCALE_PRESETS)),
          write: (v) => setFontScale(Number(v)),
        }),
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
          { id: "fd", label: "fd" },
          { id: "none", label: "Esc only" },
        ], "jj", { disabled: local("editor.vim", true) ? undefined : "Needs Vim keybindings" }),
      {
        id: "editor.vimConfig",
        label: "Vim config",
        description: "map / noremap lines and set timeoutlen=ms",
        glyph: <DescriptionOutlined sx={g14} />,
        kind: "text",
        multiline: true,
        defaultValue: "inoremap jj <Esc>\nnnoremap ; :\nset timeoutlen=300",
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
        "Open", () => onNotify("Opened the shortcut guide (⌘/)"), { keywords: "keys help keymap" }),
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

    // 4 Providers & Updates -------------------------------------------------
    const providerRows: SettingDef[] = DEMO_PROVIDER_IDS.map((pid) => {
      const facts = DEMO_PROVIDERS[pid];
      const manifest = facts.manifest;
      const sub = DEMO_SUBSCRIPTIONS.accounts.find((a) => a.provider_id === pid);
      const updatable = hasProviderUpdate && main?.provider === pid && Boolean(main.provider_update_available);
      const running = updatable ? (main?.provider_version ?? manifest.version) : manifest.version;
      const latest = main?.provider_update_available?.version ?? manifest.version;
      const p = `providers.${pid}`;
      const apiDefault = pid === "deepseek-harness" ? "api" : "login";
      const method = local(`${p}.method`, apiDefault);
      const signedOut = removed.has(`${p}.signout`);
      return {
        id: p,
        label: manifest.display.name,
        description: `${manifest.display.vendor} · ${facts.accountLabel}`,
        glyph: <ProviderMark manifest={manifest} size={14} />,
        kind: "panel" as const,
        attention: updatable,
        keywords: `${facts.brand} ${pid} account login plugin`,
        status: (
          <Stack2>
            <MonoValue>{`v${running}`}</MonoValue>
            {updatable ? (
              <ToneGlyph tone="warning" label={`Update available → v${latest}`} icon={ArrowCircleUpOutlined} />
            ) : signedOut ? (
              <StatusGlyph status="waiting" label="Signed out" size={13} />
            ) : (
              <StatusGlyph status="done" label="Authenticated · ready" size={13} />
            )}
          </Stack2>
        ),
        children: [
          ...(updatable
            ? [
                action(`${p}.update`, `Update to v${latest}`, `Installs the exact release; running sessions keep v${running} until reload`, <SystemUpdateAltOutlined sx={g14} />,
                  "Update", () => {
                    setUpdateApplied(true);
                    onApplyProviderUpdate?.();
                    onNotify(`Updated ${manifest.display.name} → v${latest} on hawk`);
                  }, { actionVariant: "primary", attention: true, cacheImpact: "new" }),
              ]
            : []),
          info(`${p}.versions`, "Installed versions", "hawk, falcon and OVH · lifecycle history", <HistoryOutlined sx={g14} />,
            <MonoValue>{`v${running} · gen-20261203`}</MonoValue>),
          info(`${p}.account`, "Default account", "Named accounts for this provider", <AccountCircleOutlined sx={g14} />,
            <MonoValue>{sub?.label ?? facts.accountLabel}</MonoValue>),
          choice(`${p}.method`, "Authorization", "How Cowboy signs in to this provider", <VpnKeyOutlined sx={g14} />,
            [
              { id: "login", label: "Subscription login", short: "Login" },
              { id: "api", label: "API key", short: "API key" },
            ], apiDefault, { cacheImpact: "live", cacheScope: pid, cacheReason: "switches the credential running sessions use" }),
          {
            id: `${p}.apiKey`,
            label: "API key",
            description: "Stored on the controller, never sent to the browser again",
            glyph: <KeyOutlined sx={g14} />,
            kind: "text" as const,
            masked: true,
            defaultValue: pid === "deepseek-harness" ? "sk-ds-••••••••••••4f2a" : "",
            placeholder: "Paste a key",
            disabled: method === "api" ? undefined : "Only with API key authorization",
          },
          action(`${p}.login`, "Sign in again", "Recover an expired or revoked login", <LoginOutlined sx={g14} />,
            "Sign in", () => onNotify(`Started ${manifest.display.name} login for ${facts.accountLabel}`)),
          action(`${p}.browser`, "Manage account", "Open the provider's account page in a remote browser", <OpenInBrowserOutlined sx={g14} />,
            "Open", () => onNotify(`Opened ${facts.brand} account management`),
            { disabled: sub?.browser_enabled === false ? "No browser management for API accounts" : undefined }),
          toggle(`${p}.admission`, "Admit new sessions", "Off fences this account from new work; running sessions continue", <MeetingRoomOutlined sx={g14} />, true),
          action(`${p}.stop`, "Stop units", "Stop every running unit on this account", <StopCircleOutlined sx={g14} />,
            "Stop", () => onNotify(`Stopped ${manifest.display.name} units on hawk`), { danger: true }),
          action(`${p}.clear`, "Clear state", "Clear retry fences and cached auth state", <ClearAllOutlined sx={g14} />,
            "Clear", () => onNotify(`Cleared ${manifest.display.name} account state`), { danger: true }),
          action(`${p}.signout`, "Sign out", "Revoke the login and clear stored credentials", <LogoutOutlined sx={g14} />,
            "Sign out", () => {
              setRemoved((prev) => new Set(prev).add(`${p}.signout`));
              onNotify(`Signed out of ${facts.accountLabel}`);
            }, { danger: true, disabled: signedOut ? "Already signed out" : undefined }),
          action(`${p}.remove`, "Remove provider", "Uninstall the plugin from every machine", <DeleteOutlineOutlined sx={g14} />,
            "Remove", () => onNotify(`Removal of ${manifest.display.name} queued`), { danger: true }),
        ],
      };
    });
    const providers: SettingDef[] = [
      ...providerRows,
      action("providers.catalog", "Provider catalog", `${String(DEMO_PROVIDER_IDS.length)} installed · catalog synced 12 min ago`, <StorefrontOutlined sx={g14} />,
        "Browse", () => onNotify("Opened the provider catalog"), { keywords: "install discover plugin" }),
    ];

    // 5 Machines & Placement ------------------------------------------------
    const machineRows: SettingDef[] = snapshot.machines.map((m) => {
      const r = m.resources;
      const ramPct = r ? Math.round(100 * (1 - r.memory_available_bytes / r.memory_total_bytes)) : 0;
      const mk = `machines.${m.id}`;
      const draining = local(`${mk}.admit`, true) === false;
      const glyph =
        m.platform === "macos" ? <LaptopMacOutlined sx={g14} /> : m.id === "ovh" ? <CloudOutlined sx={g14} /> : <ComputerOutlined sx={g14} />;
      const intel =
        m.platform === "macos" ? "sourcekit-lsp · rust-analyzer · tsgo" : "rust-analyzer · gopls · tsgo · nil";
      return {
        id: mk,
        label: m.display_name,
        description: `${m.platform} / ${m.architecture}${r ? ` · ${gib(r.memory_total_bytes - r.memory_available_bytes)} / ${gib(r.memory_total_bytes)} GiB` : ""} · ${String(m.active_sessions)} / ${String(m.capacity.max_sessions)} sessions${m.local ? " · this controller" : ""}`,
        glyph,
        kind: "panel" as const,
        keywords: "machine inventory resources host",
        status: (
          <Stack2>
            {r ? <Meter label="RAM" value={ramPct} /> : null}
            {draining ? (
              <StatusGlyph status="interrupted" label="Draining" size={13} />
            ) : (
              <StatusGlyph status="done" label={m.status === "online" ? "Online" : m.status} size={13} />
            )}
          </Stack2>
        ),
        children: [
          info(`${mk}.projects`, "Projects", m.workspaces.map((w) => w.display_name).join(" · "), <FolderOutlined sx={g14} />,
            <MonoValue>{m.workspaces.length}</MonoValue>),
          info(`${mk}.intel`, "Code intelligence", intel, <DataObjectOutlined sx={g14} />,
            <StatusGlyph status="done" label="Adapters ready" size={13} />),
          info(`${mk}.components`, "Component rollout", `${String(m.components.length)} providers converged · ${m.workspace_revision}`, <SyncOutlined sx={g14} />,
            <StatusGlyph status="done" label="Converged" size={13} />),
          toggle(`${mk}.admit`, "Accept new sessions", "Off drains the machine; live sessions finish", <MeetingRoomOutlined sx={g14} />, true),
          action(`${mk}.refresh`, "Refresh inventory", "Recheck projects and versions", <RefreshOutlined sx={g14} />,
            "Refresh", () => onNotify(`Rechecked projects and versions on ${m.display_name}`)),
          action(`${mk}.delete`, "Delete registration", "Delete from this Cowboy Service", <DeleteOutlineOutlined sx={g14} />,
            "Delete", () => onNotify(`Deleted ${m.display_name} registration`),
            { danger: true, disabled: m.local ? "The controller cannot remove itself" : undefined }),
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
        { keywords: "␣TL restart", cacheImpact: "live", cacheScope: main && main.provider in DEMO_PROVIDERS ? (main.provider as DemoProviderId) : "all", cacheReason: "restarts the runtime; the next turn writes the cache again" }),
    ];

    // 6 Usage & Quotas ------------------------------------------------------
    const accountRows: SettingDef[] = quotaAccounts.map((acc) => {
      const pid = DEMO_PROVIDER_IDS.find((id) => DEMO_PROVIDERS[id].account === acc.id);
      const facts = pid ? DEMO_PROVIDERS[pid] : undefined;
      const windows = acc.groups
        ? acc.groups.flatMap((g) => g.windows.map((w) => ({ ...w, label: `${g.label} · ${w.windowLabel}` })))
        : acc.summary
          ? [{ ...acc.summary, label: acc.summary.windowLabel }]
          : [];
      const tightest = windows.reduce<(typeof windows)[number] | undefined>(
        (min, w) => (!min || w.remaining < min.remaining ? w : min),
        undefined,
      );
      const toneFor = (remaining: number): UiTone =>
        remaining <= 10 ? "error" : remaining <= 30 ? "warning" : "success";
      const tone: UiTone | undefined = tightest ? toneFor(tightest.remaining) : undefined;
      const u = `usage.${acc.id}`;
      return {
        id: u,
        label: acc.accountName,
        description: facts?.accountLabel ?? acc.id,
        glyph: facts ? <ProviderMark manifest={facts.manifest} size={14} /> : <DataUsageOutlined sx={g14} />,
        kind: "panel" as const,
        attention: tone === "warning" || tone === "error",
        keywords: "quota limit reset window credits",
        status: tightest ? (
          <Meter label={tightest.windowLabel} value={tightest.remaining} tone={tone} />
        ) : acc.balance ? (
          <MonoValue>{acc.balance}</MonoValue>
        ) : null,
        children: [
          ...windows.map((w, i) =>
            info(`${u}.w${String(i)}`, w.label, w.resetIn ? `Resets in ${w.resetIn}` : "No reset scheduled", <ScheduleOutlined sx={g14} />,
              <Meter label="left" value={w.remaining} tone={toneFor(w.remaining)} />),
          ),
          ...(acc.balance
            ? [info(`${u}.credits`, "Credits", "Metered API balance", <PaymentsOutlined sx={g14} />, <MonoValue>{acc.balance}</MonoValue>)]
            : [
                action(`${u}.reset`, "Reset now", "Spend a reset on the tightest window, or schedule one", <RestartAltOutlined sx={g14} />,
                  "Reset", () => onNotify(`Reset requested for ${acc.accountName}`), { danger: true }),
              ]),
          info(`${u}.details`, "Account activity", "Turns, tokens and spend over the last 24 h", <InsightsOutlined sx={g14} />,
            <MonoValue>{pid === "codex" ? "212 turns · 9.4M tok" : pid === "claude-code" ? "148 turns · 6.1M tok" : "37 turns · 1.2M tok"}</MonoValue>),
        ],
      };
    });
    const cardLabel: Record<string, string> = {
      usage: "Usage limits",
      machines: "Machines",
      cache: "Cache metrics",
      runtime: "Runtime metrics",
      logs: "Usage history",
    };
    const usage: SettingDef[] = [
      ...accountRows,
      action("usage.refresh", "Refresh usage", "All accounts · updated 2 min ago", <RefreshOutlined sx={g14} />,
        "Refresh", () => onNotify("Refreshed usage for all accounts")),
      info("usage.cache", "Cache metrics", inputTokens ? `${(cacheTokens / 1000).toFixed(1)}k of ${(inputTokens / 1000).toFixed(1)}k input tokens served from cache` : "No observed turns", <CachedOutlined sx={g14} />,
        <Meter label="hit" value={cachePct} tone="success" />, { keywords: "prompt cache tokens" }),
      {
        id: "usage.layout",
        label: "Customize layout",
        description: "Reorder or hide the Info cards (Shift-J/K moves)",
        glyph: <DashboardCustomizeOutlined sx={g14} />,
        kind: "panel",
        keywords: "about info cards order",
        status: <MonoValue>{`${String(layoutOrder.filter((c) => local(`usage.layout.${c}`, true)).length)} shown`}</MonoValue>,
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
        children: layoutOrder.map((card, i) =>
          toggle(`usage.layout.${card}`, cardLabel[card] ?? card, `Position ${String(i + 1)}`, <ViewStreamOutlined sx={g14} />, true),
        ),
      },
      {
        id: "usage.runtime",
        label: "Runtime metrics",
        description: "Controller resources and maintenance",
        glyph: <MemoryOutlined sx={g14} />,
        kind: "panel",
        status: <MonoValue>{`${String(activeSessions)} live`}</MonoValue>,
        children: snapshot.machines.map((m) =>
          info(`usage.runtime.${m.id}`, m.display_name,
            m.resources ? `${String(m.resources.cpu_count)} CPU · load ${(m.resources.load_1m_milli / 1000).toFixed(2)} · up ${String(Math.round(m.resources.uptime_seconds / 86400))} d` : "No reading",
            <MemoryOutlined sx={g14} />,
            m.resources ? <Meter label="disk" value={Math.round(100 * (1 - m.resources.disk_available_bytes / m.resources.disk_total_bytes))} /> : null),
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
            "Open", () => onNotify("Opened usage logs · last 24 h")),
        ],
      },
    ];

    // 7 Account & Security --------------------------------------------------
    const devices = [
      { id: "mba", label: "MacBook Air · Chrome", detail: "This device · last used now" },
      { id: "iphone", label: "iPhone 16 Pro · Cowboy app", detail: "Native app · last used 14 min ago" },
      { id: "ipad", label: "iPad Pro · Safari", detail: "Browser · last used 3 d ago" },
    ].filter((d) => !removed.has(`device.${d.id}`));
    const passkeys = [
      { id: "touchid", label: "MacBook Air · Touch ID", detail: "Last step-up 14 min ago" },
      { id: "faceid", label: "iPhone 16 Pro · Face ID", detail: "Added Nov 2" },
    ].filter((k) => !removed.has(`passkey.${k.id}`));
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
            }, { danger: true, disabled: passkeys.length <= 1 ? "Keep at least one passkey" : undefined }),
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
        label: "Devices",
        description: "Authorized clients",
        glyph: <DevicesOutlined sx={g14} />,
        kind: "panel",
        status: <MonoValue>{devices.length}</MonoValue>,
        children: devices.map((d) =>
          action(`account.devices.${d.id}`, d.label, d.detail, <DevicesOutlined sx={g14} />, "Revoke", () => {
            setRemoved((prev) => new Set(prev).add(`device.${d.id}`));
            onNotify(`Revoked ${d.label}`);
          }, { danger: true, disabled: d.id === "mba" ? "Use Sign out for this device" : undefined }),
        ),
      },
      action("account.signout", "Sign out", "Ends this session; other devices stay signed in", <LogoutOutlined sx={g14} />,
        "Sign out", () => onNotify("Signed out (passkey confirmation required)"), { danger: true }),
    ];

    // 8 Agents & Tools ------------------------------------------------------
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
      icon: <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={12} />,
    }));
    const agents: SettingDef[] = [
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
        }, { cacheImpact: "live", cacheScope: k, cacheReason: "restores the tool set of running sessions" }),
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
      toggle("agents.preferSol", "Prefer Sol for planning", "Delegated planning starts on 6.2 Sol unless a plan names another agent", <AccountTreeOutlined sx={g14} />, true,
        { keywords: "delegation plan default" }),
      {
        id: "agents.renewal",
        label: "Context renewal",
        description: "Fresh context after the prompt cache expires",
        glyph: <AutorenewOutlined sx={g14} />,
        kind: "panel",
        keywords: "rollover keepalive cache expiry",
        status: renewOn ? <StatusGlyph status="done" label="On" size={13} /> : <StatusGlyph status="waiting" label="Off" size={13} />,
        children: [
          toggle("agents.renewal.enabled", "Fresh context after cache expiry", "Master switch for all eligible providers below", <AutorenewOutlined sx={g14} />, true,
            { cacheImpact: "live" as const, cacheReason: "changes when sessions restart with fresh context" }),
          choice("agents.renewal.min", "Minimum context size", "Smaller contexts resume directly without renewal", <UnfoldMoreOutlined sx={g14} />,
            [{ id: "32000", label: "32k" }, { id: "64000", label: "64k" }, { id: "128000", label: "128k" }, { id: "200000", label: "200k" }],
            "64000", { ordered: true, disabled: renewOn ? undefined : "Turn on renewal", cacheImpact: "live" as const, cacheReason: "changes when sessions restart with fresh context" }),
          ...DEMO_PROVIDER_IDS.map((id) =>
            id === "deepseek-harness"
              ? info(`agents.renewal.${id}`, DEMO_PROVIDERS[id].manifest.display.name, "Disabled by policy · no prompt cache", <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={14} />,
                  <MonoValue>—</MonoValue>)
              : choice(`agents.renewal.${id}`, DEMO_PROVIDERS[id].manifest.display.name, "Idle renewal threshold", <ProviderMark manifest={DEMO_PROVIDERS[id].manifest} size={14} />,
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
      {
        id: "agents.experiments",
        label: "Experiments",
        description: "Session A/B experiments and proposals",
        glyph: <ScienceOutlined sx={g14} />,
        kind: "panel",
        keywords: "a/b policy proposals",
        status: <MonoValue>2 running</MonoValue>,
        attention: true,
        children: [
          toggle("agents.experiments.enabled", "Run experiments", "Sessions may be assigned to experiment arms", <ScienceOutlined sx={g14} />, true, { cacheImpact: "new" }),
          choice("agents.experiments.ai", "AI policy", "Who may propose new experiments", <AutoAwesomeOutlined sx={g14} />,
            [{ id: "off", label: "Off" }, { id: "propose", label: "Propose only" }, { id: "auto", label: "Auto-start safe arms", short: "Auto" }],
            "propose"),
          action("agents.experiments.cache", "prompt-cache-ttl-v3", "Running · 50/50 · 1,284 sessions · SRM ok", <BiotechOutlined sx={g14} />,
            "Inspect", () => onNotify("Opened prompt-cache-ttl-v3")),
          action("agents.experiments.proposal", "recall-depth-v2 proposal", "Awaiting your decision · proposed by Matrix", <BiotechOutlined sx={g14} />,
            "Decide", () => onNotify("Opened proposal recall-depth-v2"), { attention: true }),
        ],
      },
    ];

    // 9 Review ---------------------------------------------------------------
    const review: SettingDef[] = [
      {
        id: "review.directory",
        label: "Review directory",
        description: "Inherited from folder Cockpit v4 · empty restores inheritance",
        glyph: <FolderOpenOutlined sx={g14} />,
        kind: "text",
        defaultValue: "/srv/storage/fast0/agent/worktrees/cowboy/storybook-11",
        keywords: "root path worktree",
      },
      {
        id: "review.routing",
        label: "Review routing",
        description: "Who reviews each tier · read-only, from Cowboy review_routing",
        glyph: <AltRouteOutlined sx={g14} />,
        kind: "panel",
        keywords: "reviewer preset sol opus",
        children: [
          info("review.routing.high", "High risk", "182k tokens, 14 min (n=41) · pilot 9/10", <AltRouteOutlined sx={g14} />, <MonoValue>6.2 Sol · max</MonoValue>),
          info("review.routing.routine", "Routine", "96k tokens, 6 min (n=118) · pilot 8/10", <AltRouteOutlined sx={g14} />, <MonoValue>Opus · high</MonoValue>),
          info("review.routing.economy", "Economy routine", "41k tokens, 3 min (n=27)", <AltRouteOutlined sx={g14} />, <MonoValue>Gemini Neon · high</MonoValue>),
        ],
      },
      toggle("review.softWrap", "Soft wrap", "Wrap long code lines to the pane width", <WrapTextOutlined sx={g14} />, false),
      toggle("review.wrapMarkdown", "Wrap Markdown preview", "Fit code blocks and tables instead of scrolling sideways", <NotesOutlined sx={g14} />, true),
      choice("review.context", "Context", "Unchanged lines around each hunk", <UnfoldMoreOutlined sx={g14} />,
        [{ id: "3", label: "3" }, { id: "6", label: "6" }, { id: "12", label: "12" }, { id: "all", label: "All" }], "3", { ordered: true, key: "x" }),
      toggle("review.whitespace", "Whitespace changes", "Include whitespace-only edits in diffs", <SpaceBarOutlined sx={g14} />, false),
      toggle("review.diagnostics", "Diagnostics", "Show LSP errors and warnings", <ReportProblemOutlined sx={g14} />, true),
      toggle("review.inlay", "Inlay hints", "Show inferred types and parameter names", <LabelOutlined sx={g14} />, false),
      toggle("review.semantic", "Semantic highlighting", "Overlay LSP semantic tokens on syntax colours", <ColorLensOutlined sx={g14} />, true),
    ];

    return [
      { id: "appearance", title: "Appearance & Reading", shortTitle: "Appearance", caption: "Mode, themes, reading type, density and web updates", glyph: <PaletteOutlined sx={g14} />, rows: appearance },
      { id: "editor", title: "Editor & Keys", shortTitle: "Editor", caption: "Vim, composer mode and the shortcut guide", glyph: <KeyboardOutlined sx={g14} />, rows: editor },
      { id: "notifications", title: "Notifications", shortTitle: "Alerts", caption: "System alerts, categories and in-app delivery", glyph: <NotificationsOutlined sx={g14} />, rows: notifications },
      { id: "providers", title: "Providers & Updates", shortTitle: "Providers", caption: "Installed providers, accounts, login and releases", glyph: <ExtensionOutlined sx={g14} />, rows: providers },
      { id: "machines", title: "Machines & Placement", shortTitle: "Machines", caption: "Inventory, rollout, admission and default placement", glyph: <ComputerOutlined sx={g14} />, rows: machines },
      { id: "usage", title: "Usage & Quotas", shortTitle: "Usage", caption: "Quota windows, resets, credits, cache and logs", glyph: <DataUsageOutlined sx={g14} />, rows: usage },
      { id: "account", title: "Account & Security", shortTitle: "Security", caption: "Identity, passkeys, devices and session protection", glyph: <SecurityOutlined sx={g14} />, rows: account },
      { id: "agents", title: "Agents & Tools", shortTitle: "Agents", caption: `Call, memory and coordination defaults · editing ${DEMO_PROVIDERS[k].manifest.display.name}`, glyph: <SmartToyOutlined sx={g14} />, rows: agents },
      { id: "review", title: "Review", shortTitle: "Review", caption: "Review directory, routing and diff display", glyph: <RateReviewOutlined sx={g14} />, rows: review },
    ];
  }

  // ---- navigation state ---------------------------------------------------
  const normalizedInitial: SettingsSectionId = initialSection === "themes" ? "appearance" : initialSection;
  const [activeSectionId, setActiveSectionId] = useState<SettingsSectionId>(normalizedInitial);
  const [cursorId, setCursorId] = useState<string>("");
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const pendingG = useRef(false);

  const terms = searchTerms(query);
  const mnemonicsBySection = new Map<SettingsSectionId, Map<string, string>>(
    sections.map((s) => [s.id, assignMnemonics(s.rows)]),
  );

  const haystack = (def: SettingDef, section: SettingsSection): string =>
    `${def.label} ${def.description ?? ""} ${def.keywords ?? ""} ${section.title} ${def.options?.map((o) => o.label).join(" ") ?? ""}${def.cacheImpact ? " prompt cache rebuild" : ""}`;

  const flat: FlatRow[] = [];
  const matchCount = new Map<SettingsSectionId, number>();
  for (const section of sections) {
    if (!terms.length && section.id !== activeSectionId) continue;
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
      const showChildren = expanded.has(def.id)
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
  });

  useEffect(() => {
    if (!cursorId) return;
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
    if (def.kind === "action" || def.kind === "info" || def.defaultValue === undefined) return false;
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
  const commit = (def: SettingDef, value: SettingValue): void => {
    if (value === get(def)) return;
    if (def.cacheImpact === "live") confirmCache([cacheChange(def, value)], def.cacheScope ?? "all", () => set(def, value));
    else set(def, value);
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
    if (live.length)
      confirmCache(live.map((d) => cacheChange(d, d.defaultValue!)), live[0]?.cacheScope ?? "all", apply);
    else apply();
  };

  const step = (def: SettingDef, delta: -1 | 1): void => {
    if (isDisabled(def)) return;
    if (def.kind === "toggle") {
      commit(def, !(get(def) === true));
      return;
    }
    if (def.kind === "choice" && def.options?.length) {
      const i = def.options.findIndex((o) => o.id === get(def));
      const n = def.options.length;
      const next = def.ordered ? Math.max(0, Math.min(n - 1, i + delta)) : (i + delta + n) % n;
      const option = def.options[next];
      if (option && option.id !== get(def)) commit(def, option.id);
    }
  };

  const toggleExpanded = (id: string, open?: boolean): void =>
    setExpanded((prev) => {
      const next = new Set(prev);
      const shouldOpen = open ?? !next.has(id);
      if (shouldOpen) next.add(id);
      else next.delete(id);
      return next;
    });

  const activate = (row: FlatRow): void => {
    const def = row.def;
    if (def.kind === "panel") {
      toggleExpanded(def.id);
      return;
    }
    if (isDisabled(def)) {
      onNotify(def.disabled ?? "Unavailable");
      return;
    }
    if (def.kind === "toggle") step(def, 1);
    else if (def.kind === "choice") {
      if (segmentsFit(def)) step(def, 1);
      else setMenuOpenId(def.id);
    } else if (def.kind === "text") {
      setEditingId(def.id);
      requestAnimationFrame(() => editorRefs.current.get(def.id)?.focus());
    } else if (def.kind === "action") {
      if (def.danger && armedId !== def.id) {
        setArmedId(def.id);
        return;
      }
      setArmedId(null);
      if (def.cacheImpact === "live")
        confirmCache(
          [{ label: def.label, from: "Current", to: def.actionLabel ?? "Run", reason: def.cacheReason ?? "the next turn writes the cache again" }],
          def.cacheScope ?? "all",
          () => def.onActivate?.(),
        );
      else def.onActivate?.();
    }
  };

  const moveCursor = (index: number): void => {
    const row = flat[Math.max(0, Math.min(flat.length - 1, index))];
    if (!row) return;
    setArmedId(null);
    setCursorId(row.def.id);
    if (!terms.length) setActiveSectionId(row.sectionId);
  };

  const goSection = (index: number): void => {
    const section = sections[(index + sections.length) % sections.length];
    if (!section) return;
    setArmedId(null);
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
    if (event.isComposing || menuOpenId) return;
    if (pendingCache) {
      if (event.key === "Escape") setPendingCache(null);
      else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        pendingCache.apply();
        setPendingCache(null);
      } else return;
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
        if (!isSearch) setEditingId(null);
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

    if (helpOpen) {
      if (key === "?" || key === "Escape") {
        event.preventDefault();
        setHelpOpen(false);
      }
      return;
    }

    const wasG = pendingG.current;
    pendingG.current = false;
    let handled = true;
    const def = cursorRow?.def;
    const parentReorder =
      cursorRow?.parentId !== undefined
        ? sections.flatMap((s) => s.rows).find((r) => r.id === cursorRow.parentId)?.onReorder
        : undefined;

    if (key === "/") {
      searchRef.current?.focus();
      searchRef.current?.select();
    } else if (key === "?") setHelpOpen(true);
    else if (key === "Escape") {
      if (armedId) setArmedId(null);
      else if (query) setQuery("");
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
      else pendingG.current = true;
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
      if (def.kind === "panel") {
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
      if (target) moveCursor(flat.indexOf(target));
      else handled = false;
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
            // The trigger's ↵ slot paints on the cursor row only (like row actions).
            "& [data-ui-keycap]": { visibility: isCursor || menuOpenId === def.id ? "visible" : "hidden" },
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
          <Box sx={{ visibility: isCursor ? "visible" : "hidden", display: "inline-flex" }}>
            <Keycap keys="↵" size="xs" state="active" />
          </Box>
        </Stack2>
      );
    }
    if (def.kind === "action") {
      const armed = armedId === def.id;
      return (
        <Action
          variant={armed || def.danger ? (armed ? "danger" : "ghost") : (def.actionVariant ?? "secondary")}
          shortcut={isCursor ? "↵" : undefined}
          disabled={disabled}
          onClick={() => {
            setCursorId(def.id);
            activate(row);
          }}
        >
          {armed ? `Confirm ${def.actionLabel?.toLowerCase() ?? ""}`.trim() : (def.actionLabel ?? "Run")}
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

  const renderRow = (row: FlatRow): React.JSX.Element => {
    const def = row.def;
    const isCursor = row.def.id === cursorRow?.def.id;
    const disabled = isDisabled(def);
    const isModified = modified(def);
    const markImpact =
      def.cacheImpact ??
      (def.kind === "panel"
        ? (def.children?.find((c) => c.cacheImpact === "live")?.cacheImpact ??
          def.children?.find((c) => c.cacheImpact)?.cacheImpact)
        : undefined);
    const armed = armedId === def.id;
    const editing = editingId === def.id && def.kind === "text";
    const isOpen = def.kind === "panel" && (expanded.has(def.id) || (terms.length > 0 && flat.some((r) => r.parentId === def.id)));
    const description = armed
      ? `Press ↵ again to ${def.actionLabel?.toLowerCase() ?? "confirm"} · Esc cancels`
      : disabled && isCursor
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
          bgcolor: armed ? tokens.tones.error.bg : isCursor ? tokens.surface.hover : undefined,
        }}
      >
        <Box
          ref={(el: HTMLDivElement | null) => {
            if (el) rowRefs.current.set(def.id, el);
            else rowRefs.current.delete(def.id);
          }}
          data-settings-row={def.id}
          data-settings-cursor={isCursor ? "true" : undefined}
          onClick={() => {
            setArmedId(null);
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
              color: disabled ? tokens.text.muted : isCursor ? tokens.accent.main : tokens.text.secondary,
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
                weight={560}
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
              <Tooltip title={isModified ? "Modified · u resets" : ""} disableInteractive>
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
              <Text role="caption" tone={armed ? "error" : "muted"} sx={{ overflowWrap: "anywhere" }}>
                <Highlight text={description} terms={armed ? [] : terms} />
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
            {renderControl(row)}
          </Box>
          <Box sx={{ gridArea: "key", display: "flex", justifyContent: "flex-end", minWidth: "1.1rem" }}>
            {row.mnemonic ? (
              <Keycap keys={row.mnemonic.toUpperCase()} size="xs" state={isCursor ? "active" : "available"} />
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
    const value = String(get(def) ?? "");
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
      onFocus: () => setEditingId(def.id),
      onBlur: () => setEditingId((cur) => (cur === def.id ? null : cur)),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(def, e.target.value),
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
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), ml: "auto" }}>
            <Keycap keys={editing ? "Esc" : "↵"} size="xs" />
            <Text role="micro" tone="muted">
              {editing ? (def.onSubmit ? "done · ↵ adds" : "done") : "edit"}
            </Text>
          </Box>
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
      <Tooltip key={s.id} title={showLabel ? "" : s.title} disableInteractive>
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
          color: active ? tokens.accent.main : tokens.text.secondary,
          opacity: dim ? 0.45 : 1,
          fontFamily: UI_FONT_FAMILY.ui,
          fontSize: UI_TYPE.base,
          fontWeight: active ? 640 : 520,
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
          <Tooltip title={`${String(attention)} need attention`} disableInteractive>
            <Box
              component="span"
              role="img"
              aria-label={`${String(attention)} need attention`}
              sx={{ width: uiSize(6), height: uiSize(6), borderRadius: "50%", flexShrink: 0, bgcolor: tokens.tones.warning.solid }}
            />
          </Tooltip>
        ) : null}
        {railMode || terms.length ? (
          <Text role="mono" tone={active ? "accent" : "muted"} tabular sx={{ fontSize: UI_TYPE.xs, minWidth: uiSize(12), textAlign: "right" }}>
            {count}
          </Text>
        ) : null}
        <Keycap keys={String(index + 1)} size="xs" state={active ? "active" : "available"} />
      </ButtonBase>
      </Tooltip>
    );
  };

  // ---- rows column (grouped by section, sticky headers) --------------------
  const groups = sections
    .map((s) => ({ section: s, rows: flat.filter((r) => r.sectionId === s.id) }))
    .filter((g) => g.rows.length > 0);

  const searchField = (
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
          setArmedId(null);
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
  );

  const footerHints: { keys: string; label: string; priority: number }[] = [
    { keys: "/", label: "Search", priority: 0 },
    ...(terms.length ? [{ keys: "n N", label: "Match", priority: 0 }] : []),
    { keys: "1–9", label: "Section", priority: 1 },
    { keys: "J K", label: "Row", priority: 0 },
    { keys: "H L", label: "Change", priority: 0 },
    {
      keys: "↵",
      label:
        { panel: "Expand", choice: "Pick", toggle: "Toggle", text: "Edit", info: "—", action: cursorRow?.def.status ? "Open" : "Run" }[
          cursorRow?.def.kind ?? "info"
        ],
      priority: 0,
    },
    { keys: "A–Z", label: "Jump", priority: 1 },
    { keys: "u", label: "Reset", priority: 1 },
    { keys: "?", label: "Keys", priority: 0 },
    { keys: "Esc", label: query ? "Clear search" : cursorRow?.parentId ? "Back" : "Close", priority: 0 },
  ];

  return (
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

          <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: "auto", bgcolor: tokens.surface.canvas }}>
            <Box sx={{ maxWidth: uiSize(ROWS_MAX_DESIGN_PX), mx: "auto", px: uiSize(stacked ? 10 : 18), pb: uiSize(18) }}>
              {groups.length === 0 ? (
                <Box sx={{ py: uiSize(40), textAlign: "center" }}>
                  <Text role="body" tone="muted">
                    {`No settings match “${query}”.`}
                  </Text>
                </Box>
              ) : (
                groups.map(({ section, rows }) => (
                  <Box key={section.id} component="section" aria-label={section.title}>
                    <Box
                      sx={{
                        position: "sticky",
                        top: 0,
                        zIndex: 2,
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
                      <Text role="section" sx={{ whiteSpace: "nowrap" }}>
                        {section.title}
                      </Text>
                      <Text role="caption" tone="muted" truncate sx={{ flex: 1 }}>
                        {terms.length ? `${String(matchCount.get(section.id) ?? 0)} matches` : section.caption}
                      </Text>
                      <Keycap
                        keys={String(sections.indexOf(section) + 1)}
                        size="xs"
                        state={section.id === highlightedSectionId ? "active" : "inactive"}
                      />
                    </Box>
                    <Box sx={{ display: "flex", flexDirection: "column", gap: "2px" }}>{rows.map(renderRow)}</Box>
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
          <Box sx={{ flex: 1 }} />
          {!compactFooter ? (
            <Text role="micro" tone="muted" sx={{ whiteSpace: "nowrap" }}>
              {`Synced · hawk · ${new Date(DEMO_NOW).toISOString().slice(11, 16)} UTC`}
            </Text>
          ) : null}
        </Box>

        {helpOpen ? <KeyHelp onClose={() => setHelpOpen(false)} /> : null}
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
      </Box>
    </Overlay>
  );
}

/** In-dialog scrim for a nested confirm or help layer (centred, scrolls inside). */
function ModalScrim({ onDismiss, children }: { onDismiss: () => void; children: ReactNode }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      onClick={onDismiss}
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 6,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: uiSize(16),
        bgcolor: tokens.surface.scrim,
      }}
    >
      <Box onClick={(e) => e.stopPropagation()} sx={{ display: "flex", maxWidth: "100%", maxHeight: "100%", minHeight: 0 }}>
        {children}
      </Box>
    </Box>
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
      ["1–9", "Section"],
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
];

function KeyHelp({ onClose }: { onClose: () => void }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      onClick={onClose}
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 5,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: uiSize(16),
        bgcolor: tokens.surface.scrim,
      }}
    >
      <Box
        role="dialog"
        aria-label="Settings keys"
        onClick={(e) => e.stopPropagation()}
        sx={{
          maxWidth: "100%",
          maxHeight: "100%",
          overflow: "auto",
          bgcolor: tokens.surface.elevated,
          border: `1px solid ${tokens.border.strong}`,
          borderRadius: `${String(UI_RADIUS.panel)}px`,
          boxShadow: tokens.shadow.overlay,
          p: uiSize(16),
          display: "grid",
          gridTemplateColumns: `repeat(auto-fit, minmax(${uiSize(220)}, 1fr))`,
          width: uiSize(760),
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
                <Box sx={{ display: "inline-flex", gap: uiSize(3), minWidth: uiSize(84), flexShrink: 0 }}>
                  {keys.split("  ").map((k) => (
                    <Keycap key={k} keys={k} size="xs" />
                  ))}
                </Box>
                <Text role="caption" tone="secondary">
                  {label}
                </Text>
              </Box>
            ))}
          </Box>
        ))}
        <Box sx={{ gridColumn: "1 / -1", display: "flex", alignItems: "center", gap: uiSize(6), justifyContent: "flex-end" }}>
          <Keycap keys="?" size="xs" />
          <Text role="micro" tone="muted">
            or
          </Text>
          <Keycap keys="Esc" size="xs" />
          <Text role="micro" tone="muted">
            closes this help
          </Text>
        </Box>
      </Box>
    </Box>
  );
}
