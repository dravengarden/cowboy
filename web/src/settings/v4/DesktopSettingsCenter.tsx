import {
  ComputerOutlined,
  DataUsageOutlined,
  ExtensionOutlined,
  KeyboardOutlined,
  NotificationsOutlined,
  PaletteOutlined,
  SearchRounded,
  SecurityOutlined,
  SmartToyOutlined,
} from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import FocusTrap from "@mui/material/Unstable_TrapFocus";
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  SETTINGS_V4_SECTIONS,
  settingsV4Section,
  type ControlCenterTab,
} from "../../desktop/controlCenterTabs";
import { useProductAuth } from "../../auth/ProductAuthGate";
import { isModalEditableTarget } from "../../desktop/commands/modalGuard";
import { desktopScrollbarSx } from "../../desktop/desktopScrollbar";
import { CloseAction } from "../../ui/workbench/CloseAction";
import { Keycap, KeyLayerGate, KeyScope, Text, useUiTokens } from "../../ui/primitives";
import {
  DesktopModalHostContext,
  useDesktopFocusLayer,
} from "../../desktop/desktopLayerFocusStore";
import {
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "../../ui/tokens/designTokens";
import type { SettingsProductFocus } from "../../appSettings";
import type { Mode } from "../../theme";
import type { ThemeAppearance } from "../../ui/themes/types";
import type { ProviderSettingsIntent } from "../../SettingsShell";
import { SettingsSearchScope } from "../DesktopSettingsPrimitives";
import { matchingSettingsRows, useSettingsSearch } from "./settingsSearch";
import { useSettingsKeys } from "./useSettingsKeys";
import { Appearance } from "./Appearance";
import { EditorKeys } from "./EditorKeys";
import {
  AccountDiagnostics,
  AgentsSkills,
  MachinesPlacement,
  Notifications,
  UsageQuotas,
} from "./OperationalSections";
import { Section5ProvidersAccounts } from "./Section5ProvidersAccounts";

const sectionMeta = [
  { icon: PaletteOutlined, description: "Mode, themes, reading type, density and web updates" },
  { icon: KeyboardOutlined, description: "Vim, composer behavior and code review" },
  { icon: NotificationsOutlined, description: "System alerts, categories and in-app delivery" },
  { icon: SmartToyOutlined, description: "Skills, agent tools, context and review routing" },
  { icon: ExtensionOutlined, description: "Provider sign-in, releases and installations" },
  { icon: ComputerOutlined, description: "Inventory, rollout and default placement" },
  { icon: DataUsageOutlined, description: "Provider usage, quota windows, cache and logs" },
  {
    icon: SecurityOutlined,
    description: "Identity, session protection, devices and Service diagnostics",
  },
] as const;

type CenterProps = {
  initialTab: ControlCenterTab;
  initialSection: SettingsProductFocus;
  themeMode: Mode;
  onSetThemeMode: (m: Mode) => void;
  onOpenThemePicker: (appearance: ThemeAppearance) => void;
  providerIntent?: ProviderSettingsIntent | undefined;
  onClose: () => void;
};

function SettingsHeader({
  search,
  query,
  setQuery,
  onClose,
  closeKeyLive,
}: {
  search: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (value: string) => void;
  onClose: () => void;
  closeKeyLive: boolean;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: uiSize(12),
        px: uiSize(16),
        py: uiSize(10),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        flexShrink: 0,
      }}
    >
      <Box sx={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
        <Text role="title" as="h1" sx={{ m: 0 }}>
          Settings
        </Text>
        <Text role="micro" tone="muted" truncate>
          Changes apply immediately
        </Text>
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(10), minWidth: 0 }}>
        <Box
          onClick={() => search.current?.focus()}
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(6),
            height: uiSize(26),
            width: uiSize(300),
            maxWidth: "40vw",
            minWidth: 0,
            px: uiSize(8),
            borderRadius: `${UI_RADIUS.control}px`,
            bgcolor: tokens.surface.subtle,
            border: `1px solid ${tokens.border.subtle}`,
            "&:focus-within": { borderColor: tokens.border.focus },
          }}
        >
          <SearchRounded sx={{ fontSize: UI_ICON.sm, color: tokens.text.muted, flexShrink: 0 }} />
          <Box
            component="input"
            ref={search}
            value={query}
            placeholder="Search settings"
            {...{ "aria-label": "Search settings" }}
            data-desktop-vim="off"
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)}
            sx={{
              flex: 1,
              minWidth: 0,
              border: 0,
              outline: "none",
              p: 0,
              bgcolor: "transparent",
              color: tokens.text.primary,
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.base,
              "&::placeholder": { color: tokens.text.muted, opacity: 1 },
            }}
          />
          <Keycap keys="/" size="xs" state={closeKeyLive ? "available" : "inactive"} />
        </Box>
        <CloseAction subject="settings" onClick={onClose} inScope={closeKeyLive && !query} />
      </Box>
    </Box>
  );
}

function SectionNavigation({
  matches,
  query,
  section,
  setSection,
  localOwner,
}: {
  matches: number[];
  query: string;
  section: number;
  localOwner: boolean;
  setSection: (value: number) => void;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      component="nav"
      aria-label="Settings sections"
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: "2px",
        width: uiSize(224),
        flexShrink: 0,
        p: uiSize(8),
        minHeight: 0,
        overflowY: "auto",
        bgcolor: tokens.surface.subtle,
        borderRight: `1px solid ${tokens.border.subtle}`,
        ...desktopScrollbarSx,
      }}
    >
      {SETTINGS_V4_SECTIONS.map((label, index) => {
        if (!matches.includes(index)) return null;
        const active = section === index;
        const Icon = sectionMeta[index]!.icon;
        return (
          <ButtonBase
            key={label}
            aria-label={label}
            title={label}
            aria-current={active ? "page" : undefined}
            data-settings-section={index + 1}
            onClick={() => setSection(index)}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(5),
              minHeight: uiSize(36),
              px: uiSize(6),
              py: uiSize(2),
              textAlign: "left",
              borderRadius: `${UI_RADIUS.inset}px`,
              justifyContent: "flex-start",
              bgcolor: active ? tokens.accent.softBg : "transparent",
              color: active ? tokens.accent.fg : tokens.text.secondary,
              "&:hover": { bgcolor: active ? tokens.accent.softBg : tokens.surface.hover },
              "&.Mui-focusVisible": { boxShadow: `inset 0 0 0 1px ${tokens.border.focusItem}` },
            }}
          >
            <Icon sx={{ fontSize: UI_ICON.sm, flexShrink: 0 }} />
            <Text
              role="caption"
              weight={active ? UI_WEIGHT.strong : UI_WEIGHT.medium}
              sx={{ flex: 1, minWidth: 0, color: "inherit" }}
            >
              {label}
            </Text>
            <Text role="mono" tone="muted" tabular sx={{ fontSize: UI_TYPE.xs, flexShrink: 0 }}>
              {matchingSettingsRows(index, query, localOwner).length}
            </Text>
            <Keycap keys={String(index + 1)} size="xs" state={active ? "active" : "available"} />
          </ButtonBase>
        );
      })}
      {matches.length === 0 && (
        <Text role="caption" tone="muted">
          No matching sections
        </Text>
      )}
    </Box>
  );
}

function SectionHeader({
  section,
  breadcrumb,
  query,
  localOwner,
}: {
  section: number;
  breadcrumb: string;
  query: string;
  localOwner: boolean;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        height: 42,
        position: "sticky",
        top: 0,
        zIndex: 3,
        display: "flex",
        alignItems: "center",
        gap: uiSize(10),
        px: uiSize(10),
        borderBottom: `1px solid ${tokens.border.subtle}`,
        bgcolor: tokens.surface.canvas,
      }}
    >
      <Text role="section" truncate>
        {SETTINGS_V4_SECTIONS[section]}
        {breadcrumb && ` › ${breadcrumb}`}
      </Text>
      <Text role="micro" tone="muted" truncate sx={{ flex: 1 }}>
        {query
          ? `${matchingSettingsRows(section, query, localOwner).length} matches`
          : sectionMeta[section]?.description}
      </Text>
      <Keycap keys={String(section + 1)} size="xs" />
    </Box>
  );
}

function SettingsHelp({ onClose }: { onClose: () => void }) {
  const tokens = useUiTokens();
  const layerId = useId();
  useDesktopFocusLayer(
    {
      id: layerId,
      kind: "popup",
      label: "Settings keys",
      hints: [{ keys: "Esc", label: "Close" }],
    },
    true,
  );
  const rows = [
    ["1–8", "Section"],
    ["[ ]", "Previous / next section"],
    ["/", "Search all settings"],
    ["n N", "Next / previous match"],
    ["J K", "Next / previous row"],
    ["H L", "Change value or group"],
    ["A–Z", "Jump to row or toggle group"],
    ["↵", "Activate"],
    ["u", "Reset row to default"],
    ["Esc", "Leave field, back, close"],
  ];
  return (
    <KeyLayerGate layerId={layerId} live>
      <Box
        data-desktop-focus-layer={layerId}
        sx={{
          position: "absolute",
          inset: 0,
          zIndex: 5,
          bgcolor: tokens.surface.scrim,
          display: "grid",
          placeItems: "center",
        }}
        onClick={onClose}
      >
        <FocusTrap open>
          <Box
            role="region"
            aria-label="Settings keys"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
            sx={{
              outline: "none",
              width: "min(100%, 440px)",
              maxHeight: "100%",
              overflow: "auto",
              p: uiSize(16),
              borderRadius: `${UI_RADIUS.panel}px`,
              bgcolor: tokens.surface.elevated,
              boxShadow: tokens.shadow.overlay,
              border: `1px solid ${tokens.border.strong}`,
            }}
          >
            <Box
              sx={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                mb: uiSize(10),
              }}
            >
              <Text role="section">Settings keys</Text>
              <CloseAction subject="settings keys" onClick={onClose} />
            </Box>
            {rows.map(([key, title]) => (
              <Box
                key={key}
                sx={{ display: "flex", alignItems: "center", gap: uiSize(8), mb: uiSize(5) }}
              >
                <Box sx={{ width: uiSize(70) }}>
                  <Keycap keys={key!} size="xs" />
                </Box>
                <Text role="caption" tone="secondary">
                  {title}
                </Text>
              </Box>
            ))}
          </Box>
        </FocusTrap>
      </Box>
    </KeyLayerGate>
  );
}

function SettingsPanel(props: CenterProps & { section: number }) {
  const { section, themeMode, onSetThemeMode, providerIntent, initialTab, onOpenThemePicker } =
    props;
  switch (section) {
    case 0:
      return (
        <Appearance
          themeMode={themeMode}
          onSetThemeMode={onSetThemeMode}
          onOpenThemePicker={onOpenThemePicker}
        />
      );
    case 1:
      return <EditorKeys />;
    case 2:
      return <Notifications />;
    case 3:
      return <AgentsSkills />;
    case 4:
      return <Section5ProvidersAccounts providerIntent={providerIntent} />;
    case 5:
      return <MachinesPlacement />;
    case 6:
      return <UsageQuotas logs={initialTab === "logs"} />;
    case 7:
      return <AccountDiagnostics experiments={initialTab === "experiments"} />;
    default:
      return null;
  }
}

function SettingsSectionContent({
  props,
  section,
  breadcrumb,
  query,
  localOwner,
  matches,
}: {
  props: CenterProps;
  section: number;
  breadcrumb: string;
  query: string;
  localOwner: boolean;
  matches: boolean;
}) {
  if (!matches) {
    return (
      <Box sx={{ py: uiSize(40), textAlign: "center" }}>
        <Text role="body" tone="muted">
          No settings match “{query}”.
        </Text>
      </Box>
    );
  }
  return (
    <>
      <SectionHeader
        section={section}
        breadcrumb={breadcrumb}
        query={query}
        localOwner={localOwner}
      />
      <SettingsSearchScope.Provider value={{ section, query, localOwner }}>
        <Box key={section} sx={{ pt: uiSize(6), minWidth: 0 }}>
          <SettingsPanel {...props} section={section} />
        </Box>
      </SettingsSearchScope.Provider>
    </>
  );
}

function useSettingsFocusLayer(
  section: number,
  breadcrumb: string,
  editing: boolean,
  query: string,
): string {
  const hostId = useContext(DesktopModalHostContext);
  const ownId = useId();
  const layerId = hostId ?? ownId;
  useDesktopFocusLayer(
    {
      id: layerId,
      kind: "modal",
      label: "Settings",
      subLabel: [SETTINGS_V4_SECTIONS[section], breadcrumb].filter(Boolean).join(" › "),
      mode: editing ? "INSERT" : "NORMAL",
      hints: editing
        ? [{ keys: "Esc", label: "Normal" }]
        : [
            { keys: "j/k", label: "Row" },
            { keys: "h/l", label: "Change" },
            { keys: "[/]", label: "Section" },
            { keys: "/", label: "Search" },
            { keys: "Esc", label: query ? "Clear" : breadcrumb ? "Back" : "Close" },
          ],
    },
    true,
  );
  return layerId;
}

export function DesktopSettingsCenter(props: CenterProps) {
  const { initialTab, initialSection, providerIntent, onClose } = props;
  const tokens = useUiTokens();
  const { me } = useProductAuth();
  const localOwner = me.auth_enabled === false;
  const [section, setSection] = useState(settingsV4Section(initialTab, initialSection));
  const { query, setQuery, matches, sectionMatches, changeQuery } = useSettingsSearch(
    section,
    setSection,
    localOwner,
  );
  const [help, setHelp] = useState(false);
  const [breadcrumb, setBreadcrumb] = useState("");
  const [editing, setEditing] = useState(false);
  const [covered, setCovered] = useState(false);
  const layerId = useSettingsFocusLayer(section, breadcrumb, editing, query);
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setSection(settingsV4Section(initialTab, initialSection));
    setQuery("");
  }, [initialTab, initialSection, providerIntent?.requestId]);
  useLayoutEffect(() => {
    scroll.current?.scrollTo(0, 0);
    setBreadcrumb("");
  }, [section]);
  useSettingsKeys({
    root,
    scroll,
    search,
    help,
    setHelp,
    query,
    setQuery,
    section,
    setSection,
    localOwner,
    onClose,
  });

  return (
    <DesktopModalHostContext.Provider value={null}>
      <KeyLayerGate layerId={layerId} live>
        <Box
          ref={root}
          data-desktop-focus-layer={layerId}
          tabIndex={-1}
          data-desktop-modal-keys="own"
          data-desktop-keys="own"
          data-desktop-settings-workbench
          onFocusCapture={(event) => {
            const target = event.target as HTMLElement;
            const nested = !root.current?.contains(target) || !!target.closest("[role='menu']");
            setCovered(nested);
            if (nested) return;
            const row = target.closest<HTMLElement>("[data-settings-row]");
            const card = target.closest<HTMLElement>("[data-settings-card]");
            scroll.current
              ?.querySelector("[data-settings-cursor]")
              ?.removeAttribute("data-settings-cursor");
            row?.setAttribute("data-settings-cursor", "true");
            setBreadcrumb(
              card?.querySelector("[aria-expanded='true']")
                ? (card.dataset.settingsCard ?? "")
                : "",
            );
            setEditing(isModalEditableTarget(target));
          }}
          sx={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            minHeight: 0,
            outline: "none",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <SettingsHeader
            search={search}
            query={query}
            setQuery={changeQuery}
            onClose={onClose}
            closeKeyLive={!editing && !help && !covered}
          />
          <KeyScope focused={!editing && !help && !covered}>
            <Box sx={{ display: "flex", flex: 1, minWidth: 0, minHeight: 0 }}>
              <SectionNavigation
                matches={matches}
                query={query}
                section={section}
                setSection={setSection}
                localOwner={localOwner}
              />
              <Box
                ref={scroll}
                role="region"
                aria-label={SETTINGS_V4_SECTIONS[section]}
                data-settings-scroll
                sx={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 0,
                  overflowY: "auto",
                  bgcolor: tokens.surface.canvas,
                  scrollPaddingTop: 85,
                  scrollPaddingBlockStart: `max(85px, calc(42px + ${uiSize(44)}))`,
                  ...desktopScrollbarSx,
                }}
              >
                <Box
                  sx={{
                    maxWidth: uiSize(760),
                    mx: "auto",
                    px: uiSize(18),
                    pb: uiSize(24),
                    containerType: "inline-size",
                    containerName: "settings-canvas",
                  }}
                >
                  <SettingsSectionContent
                    props={props}
                    section={section}
                    breadcrumb={breadcrumb}
                    query={query}
                    localOwner={localOwner}
                    matches={sectionMatches}
                  />
                </Box>
              </Box>
            </Box>
          </KeyScope>
          {help && <SettingsHelp onClose={() => setHelp(false)} />}
        </Box>
      </KeyLayerGate>
    </DesktopModalHostContext.Provider>
  );
}
