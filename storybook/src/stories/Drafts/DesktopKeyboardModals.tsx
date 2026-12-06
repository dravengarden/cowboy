import React, { useEffect, useState } from "react";
import { Box, ButtonBase, Switch, useTheme } from "@mui/material";
import {
  ComputerOutlined,
  DataUsageOutlined,
  ExtensionOutlined,
  KeyboardOutlined,
  NotificationsOutlined,
  PaletteOutlined,
  RefreshOutlined,
  SecurityOutlined,
  SystemUpdateAltOutlined,
} from "@mui/icons-material";
import { appearancePalette } from "@cowboy/web/appearanceThemes";
import {
  FONT_SCALE_PRESETS,
  LINE_HEIGHT_PRESETS,
  nearestPreset,
  setFontScale,
  setLineHeight,
  useReadingSettings,
} from "@cowboy/web/readingSettings";
import { ProviderMark } from "@cowboy/web/components";
import {
  Action,
  CURATED_ACCENT_THEMES,
  DEFAULT_ACCENT_THEME_ID,
  Divider,
  FocusFrame,
  Keycap,
  LoadingMark,
  Overlay,
  Progress,
  Row,
  Stack,
  StatusBadge,
  StatusDot,
  Surface,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
  uiSize,
  StatusGlyph,
  glyphStatusFromWord,
  UI_TYPE,
} from "@cowboy/web/ui";
import { ALL_PROVIDER_MANIFESTS } from "../../fixtures/providers";
import {
  DEMO_PROVIDERS,
  DEMO_PROVIDER_IDS,
  modelLabel,
  isDemoProvider,
} from "../../fixtures/providerFacts";
import { DEMO_NOW } from "../../runtime/mockCowboyFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { projectQuotas, sessionModel, sessionAccount } from "./desktopCockpitData";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";

export type DesktopModalKind =
  | "none"
  | "picker"
  | "palette"
  | "workspace"
  | "usage"
  | "providers"
  | "runconfig"
  | "confirm";

const CONTROL_SECTIONS = [
  {
    id: "appearance",
    key: "1",
    title: "Appearance & Reading",
    shortTitle: "Appearance",
    icon: <PaletteOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
  {
    id: "editor",
    key: "2",
    title: "Editor & Keys",
    shortTitle: "Editor",
    icon: <KeyboardOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
  {
    id: "notifications",
    key: "3",
    title: "Notifications",
    shortTitle: "Alerts",
    icon: <NotificationsOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
  {
    id: "providers",
    key: "4",
    title: "Providers & Updates",
    shortTitle: "Providers",
    icon: <ExtensionOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
  {
    id: "machines",
    key: "5",
    title: "Machines & Placement",
    shortTitle: "Machines",
    icon: <ComputerOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
  {
    id: "usage",
    key: "6",
    title: "Usage & Quotas",
    shortTitle: "Usage",
    icon: <DataUsageOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
  {
    id: "account",
    key: "7",
    title: "Account & Security",
    shortTitle: "Security",
    icon: <SecurityOutlined sx={{ fontSize: uiSize(13.5) }} />,
  },
] as const;

export type SettingsSectionId = (typeof CONTROL_SECTIONS)[number]["id"];

export interface DesktopWorkspaceModalProps {
  initialSection?: SettingsSectionId | "themes" | undefined;
  navLayout?: "tabs" | "rail" | undefined;
  selectedThemeId?: string | undefined;
  providerUpdateAvailable?: boolean | undefined;
  onSelectTheme?: ((themeId: string) => void) | undefined;
  onApplyProviderUpdate?: (() => void) | undefined;
  onReloadRuntime?: (() => void) | undefined;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

function SegmentedChoice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "inline-flex",
        alignItems: "center",
        p: "2px",
        borderRadius: `${String(UI_RADIUS.inset)}px`,
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${tokens.border.subtle}`,
      }}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <ButtonBase
            key={opt.value}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            sx={{
              height: uiSize(22),
              px: uiSize(8),
              borderRadius: `${String(UI_RADIUS.tail)}px`,
              bgcolor: active ? tokens.accent.softBg : "transparent",
              color: active ? tokens.accent.main : tokens.text.secondary,
              border: `1px solid ${active ? tokens.accent.softBorder : "transparent"}`,
              fontSize: UI_TYPE.sm,
              fontWeight: active ? 660 : 520,
              whiteSpace: "nowrap",
              "&:hover": { color: tokens.text.primary },
            }}
          >
            {opt.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

const PROVIDER_ACCOUNT_BINDINGS: Record<
  string,
  { accounts: string; state: string; latestVersion?: string }
> = Object.fromEntries(
  DEMO_PROVIDER_IDS.map((id) => [
    id,
    {
      accounts: DEMO_PROVIDERS[id].accountLabel,
      state: "Ready",
    },
  ]),
);

/**
 * Full 7-Section Production Cowboy Settings & Control Center:
 * 1 Appearance & Reading · 2 Editor & Keys · 3 Notifications · 4 Providers & Updates ·
 * 5 Machines & Placement · 6 Usage & Quotas · 7 Account & Security.
 */
export function DesktopWorkspaceModal({
  initialSection = "appearance",
  navLayout = "tabs",
  selectedThemeId: controlledThemeId,
  providerUpdateAvailable = true,
  onSelectTheme,
  onApplyProviderUpdate,
  onReloadRuntime,
  onClose,
  onNotify,
}: DesktopWorkspaceModalProps): React.JSX.Element {
  const tokens = useUiTokens();
  const { snapshot, metas, rootId } = useDesktopCockpitData();
  const quotaAccounts = projectQuotas(snapshot);
  const main = snapshot.sessions.find((s) => s.id === COCKPIT_IDS.main);
  const hawk = snapshot.machines.find((m) => m.id === "hawk")!;
  const falcon = snapshot.machines.find((m) => m.id === "falcon")!;
  const ovh = snapshot.machines.find((m) => m.id === "ovh")!;
  const memoryPct = (m: typeof hawk) =>
    m.resources
      ? Math.round(100 * (1 - m.resources.memory_available_bytes / m.resources.memory_total_bytes))
      : 0;
  const machineReading = (m: typeof hawk) => {
    const gib = (n: number) => (n / 1024 ** 3).toFixed(1);
    const r = m.resources;
    return `${m.platform} / ${m.architecture} · ${r ? `${gib(r.memory_total_bytes - r.memory_available_bytes)} / ${gib(r.memory_total_bytes)} GiB RAM · ` : ""}${m.active_sessions} / ${m.capacity.max_sessions} sessions`;
  };
  const allUsage = [...snapshot.timelines.values()].flatMap((events) =>
    events.flatMap((event) => (event.kind === "turn_end" && event.usage ? [event.usage] : [])),
  );
  const inputTokens = allUsage.reduce((sum, row) => sum + row.input_tokens, 0);
  const cacheTokens = allUsage.reduce((sum, row) => sum + (row.cached_input_tokens ?? 0), 0);
  const cacheReading = inputTokens
    ? `${((100 * cacheTokens) / inputTokens).toFixed(1)}% · ${(cacheTokens / 1000).toFixed(1)}k cached tokens`
    : "No observed turns";
  const activeSessions = snapshot.machines.reduce((sum, m) => sum + m.active_sessions, 0);
  const capacity = snapshot.machines.reduce((sum, m) => sum + m.capacity.max_sessions, 0);
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";

  const normalizedInitial: SettingsSectionId =
    initialSection === "themes" ? "appearance" : initialSection;
  const initialIdx = Math.max(
    0,
    CONTROL_SECTIONS.findIndex((s) => s.id === normalizedInitial),
  );

  const [sectionIdx, setSectionIdx] = useState(initialIdx);
  const [focusCol, setFocusCol] = useState<"rail" | "detail">("detail");
  const [internalThemeId, setInternalThemeId] = useState<string>(DEFAULT_ACCENT_THEME_ID);
  const [selectedCallIdx, setSelectedCallIdx] = useState(0);

  const [readingFont, setReadingFont] = useState<"inter" | "serif" | "atkinson" | "plex">("serif");
  // Font size and line height are the app's real persisted reading settings
  // (the same store production Settings write), so the whole cockpit rescales.
  const reading = useReadingSettings();
  const fontScaleValue = String(nearestPreset(reading.fontScale, FONT_SCALE_PRESETS));
  const lineHeightValue = String(nearestPreset(reading.lineHeight, LINE_HEIGHT_PRESETS));
  const [autoCompact, setAutoCompact] = useState<"75%" | "85%" | "Off">("85%");
  const [clientReloaded, setClientReloaded] = useState(false);

  const [vimEnabled, setVimEnabled] = useState(true);
  const [leaveInsertKey, setLeaveInsertKey] = useState<"jj" | "jk" | "fd" | "Esc">("jj");
  const [defaultComposer, setDefaultComposer] = useState<"Rich" | "Raw">("Rich");
  const [defaultDelivery, setDefaultDelivery] = useState<"Steer" | "Queue">("Steer");
  const [vimrc, setVimrc] = useState(
    "inoremap jj <Esc>\nset relativenumber\nset ignorecase smartcase",
  );

  const [notifDesktop, setNotifDesktop] = useState(true);
  const [notifIosPush, setNotifIosPush] = useState(true);
  const [notifFocusSuppress, setNotifFocusSuppress] = useState(true);
  const [notifApprovalsOnly, setNotifApprovalsOnly] = useState(true);
  const [notifSound, setNotifSound] = useState(false);
  const [quietHours, setQuietHours] = useState<"Off" | "23:00–07:00">("23:00–07:00");

  const [localUpdateAvailable, setLocalUpdateAvailable] = useState(providerUpdateAvailable);

  const selectedThemeId = controlledThemeId ?? internalThemeId;
  const applyThemeImmediate = (id: string) => {
    setInternalThemeId(id);
    onSelectTheme?.(id);
  };

  const activeSection: SettingsSectionId = CONTROL_SECTIONS[sectionIdx]?.id ?? "appearance";
  const hasUpdate = providerUpdateAvailable && localUpdateAvailable;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (event.key >= "1" && event.key <= "7") {
        event.preventDefault();
        setSectionIdx(Number(event.key) - 1);
        return;
      }
      if (event.key === "h" || event.key === "ArrowLeft") {
        event.preventDefault();
        if (navLayout === "tabs") {
          setSectionIdx((prev) => (prev - 1 + CONTROL_SECTIONS.length) % CONTROL_SECTIONS.length);
        } else {
          setFocusCol("rail");
        }
        return;
      }
      if (event.key === "l" || event.key === "ArrowRight") {
        event.preventDefault();
        if (navLayout === "tabs") {
          setSectionIdx((prev) => (prev + 1) % CONTROL_SECTIONS.length);
        } else {
          setFocusCol("detail");
        }
        return;
      }
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        if (navLayout === "rail" && focusCol === "rail") {
          setSectionIdx((prev) => Math.min(CONTROL_SECTIONS.length - 1, prev + 1));
        } else if (activeSection === "appearance") {
          const idx = CURATED_ACCENT_THEMES.findIndex((t) => t.id === selectedThemeId);
          const next =
            CURATED_ACCENT_THEMES[Math.min(CURATED_ACCENT_THEMES.length - 1, Math.max(0, idx) + 1)];
          if (next) applyThemeImmediate(next.id);
        } else if (activeSection === "usage") {
          setSelectedCallIdx((prev) =>
            Math.max(0, Math.min((snapshot.managedCalls?.length ?? 0) - 1, prev + 1)),
          );
        }
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        if (navLayout === "rail" && focusCol === "rail") {
          setSectionIdx((prev) => Math.max(0, prev - 1));
        } else if (activeSection === "appearance") {
          const idx = CURATED_ACCENT_THEMES.findIndex((t) => t.id === selectedThemeId);
          const prevTheme = CURATED_ACCENT_THEMES[Math.max(0, idx - 1)];
          if (prevTheme) applyThemeImmediate(prevTheme.id);
        } else if (activeSection === "usage") {
          setSelectedCallIdx((prev) => Math.max(0, prev - 1));
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSection, focusCol, navLayout, onClose, onSelectTheme, selectedThemeId]);

  const CALL_ITEMS = (snapshot.managedCalls ?? []).map((call) => {
    const elapsed = Math.max(
      0,
      ((call.finished_at_ms ?? DEMO_NOW) - (call.started_at_ms ?? call.created_at_ms)) / 1000,
    );
    const provider = isDemoProvider(call.provider) ? call.provider : "codex";
    return {
      id: call.call_id,
      title: `Call · ${call.labels.task ?? call.purpose}`,
      status: call.state === "completed" ? "Done" : call.state === "failed" ? "Failed" : "Running",
      tone:
        call.state === "completed"
          ? ("success" as const)
          : call.state === "failed"
            ? ("error" as const)
            : ("info" as const),
      model: `${modelLabel(provider, call.configuration?.model)} · ${call.configuration?.reasoning_effort ?? call.configuration?.effort ?? "default"}`,
      tokens: call.usage ? (call.usage.total_tokens / 1000).toFixed(1) + "k" : "—",
      duration: `${Math.floor(elapsed / 60)}m ${Math.floor(elapsed % 60)}s`,
      detail: call.result?.text ?? call.error?.detail ?? "Awaiting the child result.",
    };
  });
  const activeCall = CALL_ITEMS[selectedCallIdx] ??
    CALL_ITEMS[0] ?? {
      title: "No managed calls",
      status: "Ready",
      tone: "neutral" as const,
      model: "—",
      tokens: "—",
      duration: "—",
      detail: "This scenario has no managed call ledger entries.",
    };

  return (
    <Overlay
      intent="inspector"
      size="workspace"
      surface="desktop"
      bodyPadding={false}
      title="Settings & Control Center"
      subtitle={
        navLayout === "tabs"
          ? "Press 1–7 or h/l to switch sections · j/k to move · Changes take effect immediately"
          : "Compact 168px rail · h/l focus · 1–7 jump · Changes take effect immediately"
      }
      onClose={onClose}
      shortcuts={[
        { keys: "1–7", label: "Jump section" },
        { keys: "h/l", label: navLayout === "tabs" ? "Prev/Next tab" : "Focus pane" },
        { keys: "j/k", label: "Move" },
        { keys: "Esc", label: "Close" },
      ]}
      footer={
        <Stack direction="row" justify="space-between" align="center" sx={{ width: "100%" }}>
          <Stack direction="row" gap="xs" align="center">
            <StatusDot tone="success" size={6} />
            <Text role="micro" tone="muted">
              Cowboy Control Center · instant apply · synced across hawk &amp; OVH
            </Text>
          </Stack>
        </Stack>
      }
    >
      <Box
        data-ui-settings-layout={navLayout}
        sx={{
          display: "flex",
          flexDirection: navLayout === "tabs" ? "column" : "row",
          flex: 1,
          minHeight: 0,
          overflow: "hidden",
        }}
      >
        {navLayout === "tabs" ? (
          /* Single-Row Full-Width Top Navigation Tabs (Zero 248px Sidebar Void) */
          <Box
            role="tablist"
            data-ui-settings-top-tabs="true"
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(4),
              px: uiSize(14),
              height: uiSize(38),
              borderBottom: `1px solid ${tokens.border.subtle}`,
              bgcolor: tokens.surface.subtle,
              overflowX: "auto",
              flexShrink: 0,
            }}
          >
            {CONTROL_SECTIONS.map((sec, idx) => {
              const active = idx === sectionIdx;
              const showBadge = sec.id === "providers" && hasUpdate;
              return (
                <ButtonBase
                  key={sec.id}
                  role="tab"
                  aria-selected={active}
                  data-ui-settings-tab={sec.id}
                  onClick={() => setSectionIdx(idx)}
                  sx={{
                    height: uiSize(28),
                    px: uiSize(9),
                    gap: uiSize(5),
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    bgcolor: active ? tokens.accent.softBg : "transparent",
                    border: `1px solid ${active ? tokens.accent.softBorder : "transparent"}`,
                    color: active ? tokens.accent.main : tokens.text.secondary,
                    fontSize: UI_TYPE.sm,
                    fontWeight: active ? 660 : 530,
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                    "&:hover": {
                      bgcolor: active ? tokens.accent.softBg : tokens.surface.hover,
                      color: active ? tokens.accent.main : tokens.text.primary,
                    },
                  }}
                >
                  {sec.icon}
                  <span>{sec.shortTitle}</span>
                  {showBadge ? <StatusDot tone="warning" size={6} /> : null}
                  <Keycap keys={sec.key} size="xs" state={active ? "active" : "available"} />
                </ButtonBase>
              );
            })}
          </Box>
        ) : (
          /* Ultra-Compact 168px Single-Line Rail (A/B comparison option) */
          <FocusFrame
            focused={focusCol === "rail"}
            tinted
            onClick={() => setFocusCol("rail")}
            sx={{
              width: uiSize(168),
              flexShrink: 0,
              borderRight: `1px solid ${tokens.border.subtle}`,
              bgcolor: tokens.surface.subtle,
              p: `${uiSize(8)} ${uiSize(6)}`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: uiSize(8),
              overflowY: "auto",
            }}
          >
            <Box sx={{ display: "flex", flexDirection: "column", gap: "2px" }}>
              {CONTROL_SECTIONS.map((sec, idx) => {
                const active = idx === sectionIdx;
                return (
                  <ButtonBase
                    key={sec.id}
                    data-ui-settings-tab={sec.id}
                    onClick={() => {
                      setSectionIdx(idx);
                      setFocusCol("rail");
                    }}
                    sx={{
                      height: uiSize(30),
                      px: uiSize(8),
                      gap: uiSize(7),
                      justifyContent: "space-between",
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      bgcolor: active ? tokens.accent.softBg : "transparent",
                      border: `1px solid ${active && focusCol === "rail" ? tokens.accent.softBorder : "transparent"}`,
                      color: active ? tokens.accent.main : tokens.text.secondary,
                      fontSize: UI_TYPE.sm,
                      fontWeight: active ? 650 : 520,
                      "&:hover": { bgcolor: active ? tokens.accent.softBg : tokens.surface.hover },
                    }}
                  >
                    <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
                      {sec.icon}
                      <Box
                        component="span"
                        sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                      >
                        {sec.shortTitle}
                      </Box>
                    </Stack>
                    <Keycap keys={sec.key} size="xs" state={active ? "active" : "available"} />
                  </ButtonBase>
                );
              })}
            </Box>
            <Box
              sx={{ px: uiSize(6), pt: uiSize(8), borderTop: `1px solid ${tokens.border.subtle}` }}
            >
              <Text role="micro" tone="muted" as="div">
                Host · {metas.conv.host}
              </Text>
              <Text role="micro" tone="muted" as="div" truncate>
                {`Theme · ${CURATED_ACCENT_THEMES.find((t) => t.id === selectedThemeId)?.name ?? "Lilac Flow"}`}
              </Text>
            </Box>
          </FocusFrame>
        )}

        {/* Full-Width Detail Workspace */}
        <FocusFrame
          focused={navLayout === "tabs" || focusCol === "detail"}
          onClick={() => setFocusCol("detail")}
          sx={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            overflowY: "auto",
            p: `${uiSize(16)} ${uiSize(20)}`,
            display: "flex",
            flexDirection: "column",
            gap: uiSize(12),
            bgcolor: tokens.surface.canvas,
          }}
        >
          <Stack direction="row" justify="space-between" align="center" wrap>
            <Stack gap="xxs">
              <Text role="section">{CONTROL_SECTIONS[sectionIdx]?.title}</Text>
              <Text role="caption" tone="muted">
                {activeSection === "appearance"
                  ? "Colorway, reading typography, context thresholds, and web client build status."
                  : activeSection === "editor"
                    ? "Vim keybindings, custom .vimrc, default composer behavior, and full shortcut grammar."
                    : activeSection === "notifications"
                      ? "Desktop alerts, iOS APNs push delivery, Focus-aware suppression, and registered devices."
                      : activeSection === "providers"
                        ? "Installed provider plugins, multi-account bindings, auth status, and one-click updates."
                        : activeSection === "machines"
                          ? "Controller and execution machine topology, runtime health, and live component reload."
                          : activeSection === "usage"
                            ? "Account quota windows (Gemini → Claude → Codex), prompt cache hit rate, and active calls."
                            : "Hardware Passkeys, session capacity, and 80/20 Remote Browser fail-closed policy."}
              </Text>
            </Stack>
            {activeSection === "appearance" ? (
              <StatusBadge
                label={`Active · ${CURATED_ACCENT_THEMES.find((t) => t.id === selectedThemeId)?.name ?? "Lilac Flow"}`}
                tone="accent"
                dot
              />
            ) : activeSection === "providers" && hasUpdate ? (
              <StatusBadge label="1 update available" tone="warning" dot />
            ) : null}
          </Stack>

          <Divider />

          {activeSection === "appearance" ? (
            <Stack gap="md">
              <Surface variant="panel" radius="control" padding="sm">
                <Row
                  kind="kv"
                  divided
                  title="Color Mode"
                  subtitle="Synced with Storybook toolbar / OS preference"
                  trailing={
                    <StatusBadge
                      label={isDark ? "Dark · Curlseal" : "Light · Curlseal"}
                      tone="accent"
                      size="xs"
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Reading Font"
                  subtitle="Used in Assistant replies, Plan docs, and Reply Docs"
                  trailing={
                    <SegmentedChoice
                      value={readingFont}
                      onChange={(v) => {
                        setReadingFont(v);
                        onNotify(`Reading font → ${v}`);
                      }}
                      options={[
                        { value: "inter", label: "Inter" },
                        { value: "serif", label: "Source Serif 4" },
                        { value: "atkinson", label: "Atkinson" },
                        { value: "plex", label: "IBM Plex" },
                      ]}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Font Size"
                  subtitle="Scales all application text and chrome together"
                  trailing={
                    <SegmentedChoice
                      value={fontScaleValue}
                      onChange={(v) => {
                        setFontScale(Number(v));
                        onNotify(`Font size → ${String(Math.round(Number(v) * 100))}%`);
                      }}
                      options={FONT_SCALE_PRESETS.map((scale) => ({
                        value: String(scale),
                        label: `${String(Math.round(scale * 100))}%`,
                      }))}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Line Height"
                  subtitle="Leading of reading prose and the Prompt"
                  trailing={
                    <SegmentedChoice
                      value={lineHeightValue}
                      onChange={(v) => setLineHeight(Number(v))}
                      options={LINE_HEIGHT_PRESETS.map((value) => ({
                        value: String(value),
                        label: value.toFixed(1),
                      }))}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Auto-Compact Context Threshold"
                  subtitle="Triggers background summary before hitting model limit"
                  trailing={
                    <SegmentedChoice
                      value={autoCompact}
                      onChange={(v) => {
                        setAutoCompact(v);
                        onNotify(`Auto-compact threshold → ${v}`);
                      }}
                      options={[
                        { value: "75%", label: "75%" },
                        { value: "85%", label: "85%" },
                        { value: "Off", label: "Off" },
                      ]}
                    />
                  }
                />
                <Row
                  kind="kv"
                  title="Web Client Build"
                  subtitle={
                    clientReloaded
                      ? "Running latest Cowboy Web v0.48.3"
                      : "v0.48.2 active · v0.48.3 staged on OVH controller"
                  }
                  trailing={
                    clientReloaded ? (
                      <StatusBadge label="v0.48.3 · Up to date" tone="success" dot size="xs" />
                    ) : (
                      <Action
                        variant="secondary"
                        shortcut="⌘R"
                        icon={<RefreshOutlined sx={{ fontSize: uiSize(12.5) }} />}
                        onClick={() => {
                          setClientReloaded(true);
                          onNotify("Reloaded Cowboy Web client → v0.48.3");
                        }}
                      >
                        Reload Update
                      </Action>
                    )
                  }
                />
              </Surface>

              <Stack gap="xs">
                <Text role="overline" tone="muted">
                  Accent Colorway (12 Curated Palettes · j/k live preview)
                </Text>
                <Box
                  data-ui-theme-grid="true"
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))",
                    gap: uiSize(8),
                  }}
                >
                  {CURATED_ACCENT_THEMES.map((item) => {
                    const pal = appearancePalette(item.id, isDark);
                    const selected = item.id === selectedThemeId;
                    return (
                      <ButtonBase
                        key={item.id}
                        data-ui-theme-card={item.id}
                        aria-pressed={selected}
                        onClick={() => {
                          applyThemeImmediate(item.id);
                          setFocusCol("detail");
                        }}
                        sx={{
                          p: `${uiSize(9)} ${uiSize(11)}`,
                          borderRadius: `${String(UI_RADIUS.control)}px`,
                          bgcolor: selected ? tokens.surface.elevated : tokens.surface.panel,
                          border: `1px solid ${selected ? pal.primary.main : tokens.border.subtle}`,
                          boxShadow: selected ? `0 0 0 1px ${pal.primary.main}` : "none",
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "stretch",
                          gap: uiSize(3),
                          textAlign: "left",
                          transition: "border-color 120ms ease, background-color 120ms ease",
                          "&:hover": { borderColor: pal.primary.main },
                        }}
                      >
                        <Stack direction="row" justify="space-between" align="center">
                          <Stack direction="row" gap="xs" align="center">
                            <Text role="caption" weight={650}>
                              {item.name}
                            </Text>
                            {selected ? (
                              <StatusBadge label="Active" tone="accent" size="xs" />
                            ) : item.isDefault ? (
                              <StatusBadge label="Default" tone="neutral" size="xs" />
                            ) : null}
                          </Stack>
                          <Box
                            sx={{
                              width: uiSize(15),
                              height: uiSize(15),
                              borderRadius: `${String(UI_RADIUS.inset)}px`,
                              bgcolor: pal.primary.main,
                            }}
                          />
                        </Stack>
                        <Text role="micro" tone="muted" truncate>
                          {item.reference}
                        </Text>
                      </ButtonBase>
                    );
                  })}
                </Box>
              </Stack>
            </Stack>
          ) : activeSection === "editor" ? (
            <Stack gap="md">
              <Surface variant="panel" radius="control" padding="sm">
                <Row
                  kind="kv"
                  divided
                  title="Vim Keybindings"
                  subtitle="Modal Normal / Insert navigation across prompt, panes, and lists (IME-safe)"
                  trailing={
                    <Switch
                      size="small"
                      checked={vimEnabled}
                      onChange={(_, checked) => {
                        setVimEnabled(checked);
                        onNotify(`Vim keybindings ${checked ? "enabled" : "disabled"}`);
                      }}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Leave Insert Sequence"
                  subtitle="Waits for complete two-key sequence; first 'j' never triggers Escape"
                  trailing={
                    <SegmentedChoice
                      value={leaveInsertKey}
                      onChange={setLeaveInsertKey}
                      options={[
                        { value: "jj", label: "jj" },
                        { value: "jk", label: "jk" },
                        { value: "fd", label: "fd" },
                        { value: "Esc", label: "Esc only" },
                      ]}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Default Composer & Delivery"
                  trailing={
                    <Stack direction="row" gap="xs" align="center">
                      <SegmentedChoice
                        value={defaultComposer}
                        onChange={setDefaultComposer}
                        options={[
                          { value: "Rich", label: "Rich" },
                          { value: "Raw", label: "Raw" },
                        ]}
                      />
                      <SegmentedChoice
                        value={defaultDelivery}
                        onChange={setDefaultDelivery}
                        options={[
                          { value: "Steer", label: "Steer" },
                          { value: "Queue", label: "Queue" },
                        ]}
                      />
                    </Stack>
                  }
                />
                <Box
                  sx={{
                    px: uiSize(10),
                    py: uiSize(8),
                    display: "flex",
                    flexDirection: "column",
                    gap: uiSize(6),
                  }}
                >
                  <Stack direction="row" justify="space-between" align="center">
                    <Text role="caption" weight={600}>
                      Custom .vimrc Excerpt
                    </Text>
                    <Text role="micro" tone="muted">
                      Applied live to Prompt CodeMirror buffer
                    </Text>
                  </Stack>
                  <textarea
                    value={vimrc}
                    onChange={(e) => setVimrc(e.target.value)}
                    rows={3}
                    style={{
                      width: "100%",
                      boxSizing: "border-box",
                      padding: `${uiSize(8)} ${uiSize(10)}`,
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      border: `1px solid ${tokens.border.subtle}`,
                      background: tokens.surface.canvas,
                      color: tokens.text.primary,
                      fontFamily: UI_FONT_FAMILY.mono,
                      fontSize: UI_TYPE.sm,
                      lineHeight: 1.5,
                      resize: "vertical",
                      outline: "none",
                    }}
                  />
                </Box>
              </Surface>

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: uiSize(12),
                }}
              >
                {[
                  {
                    group: "Tiling Stage, Splitters & Chrome",
                    rows: [
                      ["Space", "Open Which-Key Leader HUD"],
                      ["␣W=", "Cycle Grid (1 → 1×2 → 1+2 → 2×2)"],
                      ["␣WV / ␣WS", "Split Vertical (1×2) / Horizontal (2×1)"],
                      ["␣WR", "Resize Mode (h/l/j/k · ⇧Fast · 0 Reset · Tab)"],
                      ["[ / ] · ⌥⇧H/J/K/L", "Quick-resize focused pane width / row split"],
                      ["␣WZ / ␣UZ", "Zoom Focused Pane / Stage Zen"],
                      ["␣B / ␣TT / ␣S", "Toggle Sidebar / TopBar / StatusBar"],
                    ],
                  },
                  {
                    group: "Prompt, Session & Runtime Actions",
                    rows: [
                      ["⌘⇧. / ⌘⇧L", "Compact conversation / Clear conversation"],
                      ["⌥↵ / ␣H", "Toggle Steer ↔ Queue / Schedule send"],
                      ["␣TL / ␣TN", "Reload session runtime / Provider updates"],
                      ["⌥1 – ⌥4 / ␣L", "Switch Prompt target / Pin target"],
                      ["␣?", "Open ephemeral BTW side question"],
                      ["⌘B / ⌘I / ⌘⇧E / ⌘⇧K", "Bold / Italic / Code / Link in Prompt"],
                      ["⌘↵ / ⌘,", "Send to bound target / Open Settings"],
                    ],
                  },
                ].map((block) => (
                  <Surface key={block.group} variant="panel" radius="control" padding="sm">
                    <Stack gap="xs">
                      <Text role="overline" tone="muted">
                        {block.group}
                      </Text>
                      {block.rows.map(([keys, desc], i) => (
                        <Row
                          key={keys}
                          kind="kv"
                          divided={i < block.rows.length - 1}
                          title={desc}
                          trailing={<Keycap keys={keys!} size="xs" />}
                        />
                      ))}
                    </Stack>
                  </Surface>
                ))}
              </Box>
            </Stack>
          ) : activeSection === "notifications" ? (
            <Stack gap="md">
              <Surface variant="panel" radius="control" padding="sm">
                <Row
                  kind="kv"
                  divided
                  title="Desktop Notifications"
                  subtitle="Show native alerts when a long-running session finishes or awaits approval"
                  trailing={
                    <Switch
                      size="small"
                      checked={notifDesktop}
                      onChange={(_, v) => setNotifDesktop(v)}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="iOS / iPadOS Push (APNs)"
                  subtitle="Deliver badge sync and urgent approvals via Cardea APNs outbox"
                  trailing={
                    <Switch
                      size="small"
                      checked={notifIosPush}
                      onChange={(_, v) => setNotifIosPush(v)}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Focus-Aware Suppression"
                  subtitle="Suppress push alerts while the active session window is focused on Desktop"
                  trailing={
                    <Switch
                      size="small"
                      checked={notifFocusSuppress}
                      onChange={(_, v) => setNotifFocusSuppress(v)}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Critical & Approval Alerts Only"
                  subtitle="Notify only on permission requests, turn failures, or completed calls"
                  trailing={
                    <Switch
                      size="small"
                      checked={notifApprovalsOnly}
                      onChange={(_, v) => setNotifApprovalsOnly(v)}
                    />
                  }
                />
                <Row
                  kind="kv"
                  divided
                  title="Notification Sound"
                  trailing={
                    <Switch
                      size="small"
                      checked={notifSound}
                      onChange={(_, v) => setNotifSound(v)}
                    />
                  }
                />
                <Row
                  kind="kv"
                  title="Quiet Hours (UTC)"
                  trailing={
                    <SegmentedChoice
                      value={quietHours}
                      onChange={setQuietHours}
                      options={[
                        { value: "Off", label: "Off" },
                        { value: "23:00–07:00", label: "23:00–07:00" },
                      ]}
                    />
                  }
                />
              </Surface>

              <Surface variant="panel" radius="control" padding="sm">
                <Stack gap="xs">
                  <Text role="overline" tone="muted" sx={{ px: uiSize(8), pt: uiSize(4) }}>
                    Registered Push Endpoints
                  </Text>
                  <Row
                    kind="kv"
                    divided
                    title="iPhone 16 Pro · Installed PWA (iOS 26)"
                    subtitle="APNs v3 CBOR · last badge sync 2m ago"
                    trailing={<StatusBadge label="Active" tone="success" dot size="xs" />}
                  />
                  <Row
                    kind="kv"
                    title="MacBook Air · Desktop Web Push"
                    subtitle="Chrome profile · Focus-aware active"
                    trailing={<StatusBadge label="Active" tone="success" dot size="xs" />}
                  />
                </Stack>
              </Surface>
            </Stack>
          ) : activeSection === "providers" ? (
            <Stack gap="md">
              <Box
                data-ui-providers-list="true"
                sx={{ display: "flex", flexDirection: "column", gap: uiSize(8) }}
              >
                {ALL_PROVIDER_MANIFESTS.map((manifest) => {
                  const binding = {
                    ...(PROVIDER_ACCOUNT_BINDINGS[manifest.id] ?? {
                      accounts: "Default",
                      state: "Ready",
                    }),
                    ...(main?.provider === manifest.id && main.provider_update_available
                      ? { latestVersion: main.provider_update_available.version }
                      : {}),
                  };
                  const canUpdate = Boolean(binding.latestVersion && hasUpdate);
                  const effectiveVersion = canUpdate
                    ? (main?.provider_version ?? manifest.version)
                    : manifest.version;
                  return (
                    <Surface
                      key={manifest.id}
                      variant="panel"
                      radius="control"
                      padding="sm"
                      sx={{
                        borderColor: canUpdate ? tokens.tones.warning.border : tokens.border.subtle,
                      }}
                    >
                      <Box
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: uiSize(12),
                          flexWrap: "wrap",
                        }}
                      >
                        <Stack direction="row" gap="sm" align="center" sx={{ minWidth: 0 }}>
                          <Box
                            data-ui-provider-logo={manifest.id}
                            sx={{
                              width: uiSize(34),
                              height: uiSize(34),
                              borderRadius: `${String(UI_RADIUS.inset)}px`,
                              bgcolor: tokens.surface.subtle,
                              border: `1px solid ${tokens.border.subtle}`,
                              display: "grid",
                              placeItems: "center",
                              flexShrink: 0,
                            }}
                          >
                            <ProviderMark manifest={manifest} size={20} />
                          </Box>
                          <Box sx={{ minWidth: 0 }}>
                            <Stack direction="row" gap="xs" align="center">
                              <Text role="caption" weight={680}>
                                {manifest.display.name}
                              </Text>
                              <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs }}>
                                {`v${effectiveVersion}`}
                              </Text>
                              <StatusGlyph
                                status={glyphStatusFromWord(binding.state) ?? "done"}
                                label={binding.state}
                                size={12}
                              />
                              {canUpdate ? (
                                <StatusBadge
                                  label={`→ v${binding.latestVersion ?? "next"}`}
                                  tone="warning"
                                  size="xs"
                                />
                              ) : null}
                            </Stack>
                            <Text role="micro" tone="muted">
                              {`${manifest.display.vendor} · Account: ${binding.accounts}`}
                            </Text>
                          </Box>
                        </Stack>

                        <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
                          {canUpdate ? (
                            <Box
                              component="span"
                              data-ui-apply-provider-update="true"
                              sx={{ display: "inline-flex" }}
                            >
                              <Action
                                variant="primary"
                                icon={<SystemUpdateAltOutlined sx={{ fontSize: uiSize(12.5) }} />}
                                onClick={() => {
                                  setLocalUpdateAvailable(false);
                                  onApplyProviderUpdate?.();
                                  onNotify(
                                    `Updated ${manifest.display.name} → v${binding.latestVersion ?? "latest"} on hawk`,
                                  );
                                }}
                              >
                                {`Update → ${binding.latestVersion ?? "latest"}`}
                              </Action>
                            </Box>
                          ) : null}
                          <Action
                            variant="ghost"
                            onClick={() =>
                              onNotify(
                                `Verified auth token for ${manifest.display.name} (${binding.accounts})`,
                              )
                            }
                          >
                            Re-auth
                          </Action>
                        </Stack>
                      </Box>
                    </Surface>
                  );
                })}
              </Box>
            </Stack>
          ) : activeSection === "machines" ? (
            <Stack gap="md">
              <Surface variant="panel" radius="control" padding="sm">
                {[
                  { m: ovh, title: "OVH · Linux Machine" },
                  { m: hawk, title: "Hawk (Primary Linux Build & Exec)" },
                  { m: falcon, title: "Falcon (macOS / arm64)" },
                ].map(({ m, title }, idx, rows) => (
                  <Row
                    key={m.id}
                    kind="kv"
                    divided={idx < rows.length - 1}
                    title={title}
                    subtitle={machineReading(m)}
                    trailing={
                      // Every machine row answers the same two questions in the
                      // same slots: how loaded (labelled RAM meter) and is it up.
                      <Stack direction="row" gap="sm" align="center">
                        {m.resources ? (
                          <Box sx={{ width: uiSize(92) }}>
                            <Progress value={memoryPct(m)} label="RAM" showPercent />
                          </Box>
                        ) : null}
                        <StatusBadge
                          label={m.status.charAt(0).toUpperCase() + m.status.slice(1)}
                          tone={
                            m.status === "online"
                              ? "success"
                              : m.status === "offline"
                                ? "error"
                                : "neutral"
                          }
                          dot
                          size="xs"
                        />
                      </Stack>
                    }
                  />
                ))}
              </Surface>

              <Stack direction="row" gap="xs" align="center">
                <Action
                  variant="secondary"
                  shortcut="␣TL"
                  icon={<RefreshOutlined sx={{ fontSize: uiSize(12.5) }} />}
                  onClick={() =>
                    onReloadRuntime
                      ? onReloadRuntime()
                      : onNotify("Reloaded active session runtime on hawk")
                  }
                >
                  Reload Active Runtime
                </Action>
                <Action
                  variant="ghost"
                  onClick={() =>
                    onNotify("Checked component closure versions across OVH, hawk, and falcon")
                  }
                >
                  Check Machine Closures
                </Action>
              </Stack>
            </Stack>
          ) : activeSection === "usage" ? (
            <Stack gap="md">
              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                  gap: uiSize(10),
                }}
              >
                {quotaAccounts.map((acc) => (
                  <Surface key={acc.id} variant="panel" radius="control" padding="md">
                    <Stack gap="sm">
                      <Stack direction="row" justify="space-between" align="center">
                        <Text role="section">{acc.accountName}</Text>
                        <StatusBadge
                          label={
                            (acc.groups?.length ?? 0) > 1
                              ? "Multi-provider"
                              : (acc.summary?.windowLabel ?? "Quota")
                          }
                          tone={
                            acc.groups?.some((g) => g.windows.some((w) => w.remaining <= 30))
                              ? "warning"
                              : "success"
                          }
                          dot
                          size="xs"
                        />
                      </Stack>
                      {acc.groups ? (
                        acc.groups.map((g) => (
                          <Stack key={g.label} gap="xs">
                            <Text role="overline" tone="muted">
                              {g.label}
                            </Text>
                            {g.windows.map((w) => (
                              <Progress
                                key={`${g.label}-${w.windowLabel}`}
                                label={`${w.windowLabel}${w.resetIn ? ` · resets in ${w.resetIn}` : ""}`}
                                value={w.remaining}
                                tone={
                                  w.remaining <= 10
                                    ? "error"
                                    : w.remaining <= 30
                                      ? "warning"
                                      : "success"
                                }
                                showPercent
                              />
                            ))}
                          </Stack>
                        ))
                      ) : acc.summary ? (
                        <Progress
                          label={`${acc.summary.windowLabel}${acc.summary.resetIn ? ` · resets in ${acc.summary.resetIn}` : ""}`}
                          value={acc.summary.remaining}
                          tone={acc.summary.remaining <= 30 ? "warning" : "success"}
                          showPercent
                        />
                      ) : null}
                    </Stack>
                  </Surface>
                ))}
              </Box>

              <Surface variant="panel" radius="control" padding="sm">
                <Row
                  kind="kv"
                  divided
                  title="Prompt Cache Hit Rate (observed turns)"
                  trailing={<StatusBadge label={cacheReading} tone="success" size="xs" />}
                />
                <Row
                  kind="kv"
                  title="Active Sessions & Managed Calls"
                  trailing={
                    <Text role="mono">{`${activeSessions} sessions · ${snapshot.managedCalls?.filter((c) => c.state === "completed").length ?? 0} done calls`}</Text>
                  }
                />
              </Surface>

              <Box sx={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: uiSize(10) }}>
                <Surface
                  variant="subtle"
                  radius="control"
                  padding="xs"
                  sx={{ display: "flex", flexDirection: "column", gap: uiSize(4) }}
                >
                  {CALL_ITEMS.map((c, idx) => (
                    <Row
                      key={c.id}
                      selected={idx === selectedCallIdx}
                      focused={focusCol === "detail" && idx === selectedCallIdx}
                      leading={
                        <StatusGlyph
                          status={glyphStatusFromWord(c.status) ?? "waiting"}
                          label={c.status}
                        />
                      }
                      title={c.title}
                      subtitle={`${c.model} · ${c.duration}`}
                      onClick={() => {
                        setSelectedCallIdx(idx);
                        setFocusCol("detail");
                      }}
                    />
                  ))}
                </Surface>
                <Surface variant="panel" radius="control" padding="md">
                  <Stack gap="xs">
                    <Stack direction="row" justify="space-between" align="center">
                      <Text role="caption" weight={660}>
                        {activeCall.title}
                      </Text>
                      <StatusGlyph
                        status={glyphStatusFromWord(activeCall.status) ?? "waiting"}
                        label={activeCall.status}
                      />
                    </Stack>
                    <Text
                      role="micro"
                      tone="muted"
                    >{`${activeCall.model} · ${activeCall.tokens} tokens · ${activeCall.duration}`}</Text>
                    <Text role="caption" tone="secondary">
                      {activeCall.detail}
                    </Text>
                  </Stack>
                </Surface>
              </Box>
            </Stack>
          ) : (
            <Stack gap="md">
              <Surface variant="panel" radius="control" padding="sm">
                <Row
                  kind="kv"
                  divided
                  title="Passkey · MacBook Air (Touch ID)"
                  subtitle="WebAuthn Resident Key · last step-up 14m ago"
                  trailing={<StatusBadge label="Verified" tone="success" dot size="xs" />}
                />
                <Row
                  kind="kv"
                  divided
                  title="Passkey · iPhone 16 Pro (Face ID)"
                  subtitle="Cardea hardware attestation · active"
                  trailing={<StatusBadge label="Verified" tone="success" dot size="xs" />}
                />
                <Row
                  kind="kv"
                  title="Session Capacity"
                  subtitle="Concurrent live sessions across hawk & falcon"
                  trailing={<Text role="mono">{`${activeSessions} / ${capacity}`}</Text>}
                />
              </Surface>

              <Surface variant="panel" radius="control" padding="sm">
                <Row
                  kind="kv"
                  divided
                  title="Remote Browser Architecture"
                  trailing={<Text role="mono">80% Core Keeper / 20% Provider Bridge</Text>}
                />
                <Row
                  kind="kv"
                  divided
                  title="Anti-Geo-Leak & Fail-Closed"
                  trailing={<StatusBadge label="Enforced" tone="success" dot size="xs" />}
                />
                <Row
                  kind="kv"
                  title="Host-Reserved Input Release"
                  trailing={<Keycap keys="⌘⇧Esc" size="xs" />}
                />
              </Surface>

              <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                <Action
                  variant="danger"
                  onClick={() => onNotify("Sign-out requires Passkey confirmation")}
                >
                  Sign Out of All Devices
                </Action>
              </Box>
            </Stack>
          )}
        </FocusFrame>
      </Box>
    </Overlay>
  );
}

export function DesktopConfirmModal({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}): React.JSX.Element {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if (event.key === "Escape" || event.key.toLowerCase() === "n") {
        event.preventDefault();
        onCancel();
      } else if (event.key === "Enter" || event.key.toLowerCase() === "y") {
        event.preventDefault();
        onConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, onConfirm]);

  return (
    <Overlay
      intent="confirm"
      surface="desktop"
      title="Move session to Trash?"
      subtitle="Atomic retention for 30 days — recoverable even if the provider plugin is uninstalled."
      onClose={onCancel}
      shortcuts={[
        { keys: "Y / ↵", label: "Confirm" },
        { keys: "N / Esc", label: "Cancel" },
      ]}
      footer={
        <>
          <Action variant="secondary" shortcut="N" onClick={onCancel}>
            Cancel
          </Action>
          <Action variant="danger" shortcut="Y" onClick={onConfirm}>
            Move to Trash
          </Action>
        </>
      }
    >
      <Surface variant="subtle" radius="control">
        <Row
          kind="kv"
          divided
          title="Session"
          trailing={<Text role="mono">cardea-v3-cutover</Text>}
        />
        <Row
          kind="kv"
          title="Retention"
          trailing={<StatusBadge label="30 days · recoverable" tone="info" size="xs" />}
        />
      </Surface>
    </Overlay>
  );
}

export function DesktopLeaderHud({
  onSelect,
  onClose,
}: {
  onSelect: (action: string) => void;
  onClose: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const entries = [
    { keys: "?", label: "Side question (BTW)", action: "btw" },
    { keys: "L", label: "Plan panel", action: "companion-plan" },
    { keys: "Q", label: "Queue list", action: "companion-queue" },
    { keys: "D", label: "Drafts list", action: "companion-drafts" },
    { keys: "WL", label: "Layout menu", action: "layout-menu" },
    { keys: "W=", label: "Cycle grid", action: "layout-cycle" },
    { keys: "WV", label: "Split left / right", action: "split-v" },
    { keys: "WS", label: "Split top / bottom", action: "split-h" },
    { keys: "WN", label: "New work-pane tab", action: "new-tab" },
    { keys: "WZ", label: "Zoom Focused Pane", action: "zoom" },
    { keys: "WR", label: "Resize panes", action: "resize" },
    { keys: "TR", label: "Run Configuration", action: "runconfig" },
    { keys: "TF", label: "Fork session", action: "fork" },
    { keys: "TU", label: "Usage & Quotas", action: "usage" },
    { keys: "TL", label: "Reload Runtime", action: "reload" },
    { keys: "TN", label: "Provider Updates", action: "updates" },
    { keys: "H", label: "Schedule Send", action: "schedule" },
    { keys: "WT", label: "Prompt target", action: "target-menu" },
    { keys: "N", label: "New…", action: "create" },
    { keys: "B", label: "Toggle Sidebar", action: "sidebar" },
    { keys: "S1", label: "Workspace view", action: "view-workspaces" },
    { keys: "S2", label: "Automations view", action: "view-automations" },
    { keys: "S3", label: "Trash view", action: "view-trash" },
    { keys: "TT", label: "Toggle TopBar", action: "topbar" },
    { keys: "UZ", label: "Stage Zen", action: "zen" },
    { keys: ",", label: "Settings & Control", action: "workspace" },
  ];

  return (
    <Surface
      variant="elevated"
      radius="panel"
      padding="sm"
      sx={{
        position: "absolute",
        bottom: uiSize(36),
        left: uiSize(12),
        right: uiSize(12),
        maxWidth: uiSize(740),
        zIndex: 35,
        borderColor: tokens.accent.softBorder,
        boxShadow: tokens.shadow.overlay,
      }}
    >
      <Stack gap="xs">
        <Stack direction="row" justify="space-between" align="center">
          <Stack direction="row" gap="xs" align="center">
            <StatusBadge label="LEADER ARMED" tone="accent" size="xs" />
            <Keycap keys="␣" size="xs" state="active" />
            <Text role="caption" tone="secondary">
              Press a chord key or click an entry
            </Text>
          </Stack>
          <Action variant="ghost" shortcut="Esc" onClick={onClose}>
            Dismiss
          </Action>
        </Stack>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: `repeat(auto-fill, minmax(${uiSize(168)}, 1fr))`,
            gap: uiSize(4),
          }}
        >
          {entries.map((entry) => (
            <ButtonBase
              key={entry.action}
              onClick={() => onSelect(entry.action)}
              sx={{
                // Fixed keycap column: every label starts on the same x.
                display: "grid",
                gridTemplateColumns: `${uiSize(26)} minmax(0, 1fr)`,
                alignItems: "center",
                justifyItems: "start",
                gap: uiSize(8),
                px: uiSize(8),
                py: uiSize(5),
                textAlign: "left",
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor: tokens.surface.subtle,
                border: `1px solid ${tokens.border.subtle}`,
                justifyContent: "flex-start",
                "&:hover": { bgcolor: tokens.accent.softBg, borderColor: tokens.accent.softBorder },
              }}
            >
              <Keycap keys={entry.keys} size="xs" state="active" />
              <Text role="caption" truncate sx={{ width: "100%" }}>
                {entry.label}
              </Text>
            </ButtonBase>
          ))}
        </Box>
      </Stack>
    </Surface>
  );
}
