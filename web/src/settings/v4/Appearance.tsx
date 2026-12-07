import {
  AppsOutlined,
  ContrastOutlined,
  DarkModeOutlined,
  FontDownloadOutlined,
  FormatIndentIncreaseOutlined,
  FormatSizeOutlined,
  KeyboardOutlined,
  LightModeOutlined,
  SystemUpdateAltOutlined,
  TimerOutlined,
} from "@mui/icons-material";
import { Box, ButtonBase, Menu, MenuItem, Stack } from "@mui/material";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { AppIconSettings } from "../../AppIconSettings";
import {
  APP_ICON_GROUPS,
  DEFAULT_APP_ICON,
  currentAppIcon,
  isNativeIconSurface,
  nativeAppIconState,
  selectAppIcon,
  subscribeAppIcon,
} from "../../appIcons";
import {
  setClientUpdateDelay,
  setClientUpdateMode,
  useClientUpdateSettings,
} from "../../clientUpdatePreferences";
import { DEFAULT_FONT_ID, FONT_PRESETS, getFontPreset } from "../../fonts";
import {
  FONT_SCALE_DEFAULT,
  FONT_SCALE_PRESETS,
  PADDING_DEFAULT,
  PADDING_PRESETS,
  setFontScale,
  setFontVariant,
  setPadding,
  useReadingSettings,
} from "../../readingSettings";
import { useReviewSettings, updateReviewSettings } from "../../review/reviewSettings";
import { DEFAULT_REVIEW_SETTINGS, REVIEW_CODE_FONT_SIZES } from "../../review/reviewSettingsModel";
import { setThemeForAppearance, useThemeSettings } from "../../ui/themes/runtime";
import { defaultThemeId, themeForAppearance } from "../../ui/themes/registry";
import type { ThemeAppearance } from "../../ui/themes/types";
import type { Mode } from "../../theme";
import {
  DropdownCaret,
  Keycap,
  KeyScope,
  OpensChevron,
  Notice,
  Text,
  useUiTokens,
} from "../../ui/primitives";
import {
  UI_CHIP_LABEL,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
} from "../../ui/tokens/designTokens";
import {
  DesktopSettingsChoice,
  DesktopSettingsRow,
  useSettingsRowVisible,
} from "../DesktopSettingsPrimitives";
import { choiceMenuIntent } from "../../ui/workbench/ChoiceMenu";
import { desktopImeOwnsKey } from "../../desktop/commands/imeShortcut";
import { SettingsCard, SettingsGroup } from "./SettingsCard";
import {
  LEADER_PANEL_PLACEMENTS,
  setLeaderPanelPlacement,
  useLeaderPanelPlacement,
} from "./leaderPanelPlacement";
import { ThemeSwatches } from "./ThemePicker";

export function Choices<T extends string | number>({
  values,
  value,
  change,
  label = String,
  disabled = false,
}: {
  values: readonly T[];
  value: T;
  change: (v: T) => void;
  label?: (v: T) => string;
  disabled?: boolean;
}) {
  const tokens = useUiTokens();
  return (
    <Box
      role="group"
      data-settings-segments
      sx={{
        display: "inline-flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "2px",
        p: "2px",
        borderRadius: `${UI_RADIUS.control}px`,
        bgcolor: tokens.surface.canvas,
        border: `1px solid ${tokens.border.subtle}`,
      }}
    >
      {values.map((v) => (
        <DesktopSettingsChoice
          key={v}
          active={v === value}
          onClick={() => change(v)}
          ariaLabel={label(v)}
          disabled={disabled}
        >
          {label(v)}
        </DesktopSettingsChoice>
      ))}
    </Box>
  );
}

/** Reuse the workbench ChoiceMenu grammar on the native MenuList. Native
 * options remain ordinary buttons/ARIA menu items and keep their callbacks. */
function useSettingsSelectKeys(open: boolean, close: () => void) {
  const pendingG = useRef(0);
  useEffect(() => {
    pendingG.current = 0;
  }, [open]);
  return (event: React.KeyboardEvent<HTMLElement>): void => {
    if (desktopImeOwnsKey(event.nativeEvent) || event.metaKey || event.ctrlKey || event.altKey)
      return;
    if (event.key === "Escape" && (event.shiftKey || event.repeat)) {
      // Modified/held Escape must not pop another layer.
      event.stopPropagation();
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-settings-choice]")];
    const cursor = Math.max(0, items.indexOf(document.activeElement as HTMLElement));
    const wasG = pendingG.current;
    pendingG.current = 0;
    const intent = choiceMenuIntent(event.key, {
      optionKeys: items.map(() => undefined),
      actionKeys: [],
      cursor,
      gArmed: wasG > 0 && event.timeStamp - wasG < 1000,
    });
    if (intent.kind === "none") return;
    event.preventDefault();
    event.stopPropagation();
    if (intent.kind === "close" && !event.repeat) close();
    else if (intent.kind === "choose" && !event.repeat) items[intent.index]?.click();
    else if (intent.kind === "pending-g" && !event.repeat) pendingG.current = event.timeStamp;
    else if (intent.kind === "move") {
      const index =
        intent.to === "first"
          ? 0
          : intent.to === "last"
            ? items.length - 1
            : Math.max(0, Math.min(items.length - 1, cursor + (intent.to === "next" ? 1 : -1)));
      items[index]?.focus();
    }
  };
}

/** A value takes one compact chip, regardless of the number of choices.
 * The options stay mounted in the Settings workbench: pointer, keyboard
 * stepping and native menu activation all use the same callbacks. */
export function SettingsSelect<T extends string | number>({
  name,
  values,
  value,
  change,
  label = String,
}: {
  name: string;
  values: readonly T[];
  value: T;
  change: (v: T) => void;
  label?: (v: T) => string;
}) {
  const tokens = useUiTokens();
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const menuKeys = useSettingsSelectKeys(open, () => setOpen(false));
  return (
    <>
      <ButtonBase
        ref={trigger}
        data-settings-select-trigger
        aria-label={`${name}: ${label(value)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen(!open)}
        sx={{
          height: uiSize(24),
          px: uiSize(7),
          gap: uiSize(6),
          maxWidth: "100%",
          borderRadius: `${UI_RADIUS.control}px`,
          border: `1px solid ${open ? tokens.accent.softBorder : tokens.border.subtle}`,
          bgcolor: open ? tokens.accent.softBg : tokens.surface.panel,
          color: tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.ui,
          ...UI_CHIP_LABEL,
          "&:hover": { borderColor: tokens.border.strong },
          "&.Mui-focusVisible": { boxShadow: `inset 0 0 0 1px ${tokens.border.focusItem}` },
        }}
      >
        <Text role="chip" truncate>
          {label(value)}
        </Text>
        <DropdownCaret open={open} />
      </ButtonBase>
      <Menu
        open={open}
        anchorEl={() => trigger.current}
        onClose={() => setOpen(false)}
        container={() =>
          trigger.current?.closest<HTMLElement>("[data-desktop-settings-workbench]") ??
          document.body
        }
        keepMounted
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{
          list: {
            id: menuId,
            "aria-label": name,
            onKeyDownCapture: menuKeys,
            sx: { p: uiSize(4) },
          },
          paper: {
            sx: {
              maxHeight: uiSize(360),
              minWidth: uiSize(124),
              mt: uiSize(3),
              borderRadius: `${UI_RADIUS.panel}px`,
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              boxShadow: tokens.shadow.overlay,
            },
          },
        }}
      >
        {values.map((option, index) => (
          <MenuItem
            key={option}
            role="menuitemradio"
            aria-label={label(option)}
            aria-checked={option === value}
            aria-pressed={option === value}
            data-settings-choice
            selected={option === value}
            onClick={() => {
              change(option);
              setOpen(false);
            }}
            sx={{
              minHeight: uiSize(26),
              px: uiSize(9),
              py: uiSize(3),
              borderRadius: `${UI_RADIUS.inset}px`,
              fontFamily: UI_FONT_FAMILY.ui,
              fontSize: UI_TYPE.md,
              justifyContent: "space-between",
              gap: uiSize(12),
              "&.Mui-selected": { bgcolor: tokens.accent.softBg, color: tokens.accent.fg },
            }}
          >
            {label(option)}
            {index < 9 && (
              <KeyScope focused>
                <Keycap keys={String(index + 1)} size="xs" />
              </KeyScope>
            )}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

const capitalized = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const pixels = (value: number) => `${value} px`;
const percent = (value: number) => `${Math.round(value * 100)}%`;

function ThemeRows({
  themeMode,
  onSetThemeMode,
  onOpenThemePicker,
}: {
  themeMode: Mode;
  onSetThemeMode: (mode: Mode) => void;
  onOpenThemePicker: (appearance: ThemeAppearance) => void;
}) {
  const tokens = useUiTokens();
  const theme = useThemeSettings();
  return (
    <SettingsGroup title="Appearance" shortcuts="tbcai">
      <DesktopSettingsRow
        shortcut="T"
        label="Mode"
        description="Follow the system or pin dark or light"
        icon={<ContrastOutlined />}
        onReset={() => onSetThemeMode("system")}
        modified={themeMode !== "system"}
      >
        <Choices
          values={["system", "dark", "light"] as const}
          value={themeMode}
          change={onSetThemeMode}
          label={capitalized}
        />
      </DesktopSettingsRow>
      {(["dark", "light"] as const).map((group) => {
        const selected = themeForAppearance(
          group,
          group === "dark" ? theme.darkThemeId : theme.lightThemeId,
        );
        return (
          <DesktopSettingsRow
            key={group}
            shortcut={group === "dark" ? "B" : "C"}
            label={group === "dark" ? "Dark theme" : "Light theme"}
            description="Preview and select a palette"
            icon={group === "dark" ? <DarkModeOutlined /> : <LightModeOutlined />}
            modified={selected.id !== defaultThemeId(group)}
            onReset={() => setThemeForAppearance(group, defaultThemeId(group))}
          >
            <ButtonBase
              data-settings-choice
              aria-label={`Choose ${group} theme: ${selected.name}`}
              onClick={() => onOpenThemePicker(group)}
              sx={{
                display: "inline-flex",
                alignItems: "center",
                gap: uiSize(6),
                maxWidth: "100%",
                minHeight: uiSize(24),
                px: uiSize(6),
                borderRadius: `${UI_RADIUS.control}px`,
                bgcolor: tokens.surface.panel,
                border: `1px solid ${tokens.border.subtle}`,
                "&:hover": { borderColor: tokens.border.strong },
                "&.Mui-focusVisible": { boxShadow: `inset 0 0 0 1px ${tokens.border.focusItem}` },
              }}
            >
              <ThemeSwatches theme={selected} />
              <Text role="chip" truncate>
                {selected.name}
              </Text>
              <OpensChevron />
            </ButtonBase>
          </DesktopSettingsRow>
        );
      })}
      <AppIconRows />
    </SettingsGroup>
  );
}

function AppIconRows() {
  const selected = useSyncExternalStore(subscribeAppIcon, currentAppIcon, () => DEFAULT_APP_ICON);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const group = APP_ICON_GROUPS.find((g) => g.styles.some((style) => style.id === selected));
  const family = group?.id ?? "flow";

  async function apply(id: string) {
    if (busy || id === selected) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const native = isNativeIconSurface() ? await nativeAppIconState().catch(() => null) : null;
      const themeOnly =
        isNativeIconSurface() && (!native?.supported || !native.available.includes(id));
      await selectAppIcon(id, { themeOnly });
      if (themeOnly)
        setMessage("Icon style saved. Use the icon download for your system's icon controls.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not apply this style.");
    } finally {
      setBusy(false);
    }
  }

  const selectFamily = (id: string) => {
    const index = Math.max(0, group?.styles.findIndex((style) => style.id === selected) ?? 0);
    const paired = APP_ICON_GROUPS.find((g) => g.id === id)?.styles[index];
    if (paired) void apply(paired.id);
  };

  return (
    <>
      <DesktopSettingsRow
        shortcut="A"
        label="App icon style"
        description="Flat or Flow artwork, independent of the UI theme"
        icon={<AppsOutlined />}
        modified={selected !== DEFAULT_APP_ICON}
        onReset={busy ? undefined : () => void apply(DEFAULT_APP_ICON)}
      >
        <Choices
          values={APP_ICON_GROUPS.map((g) => g.id)}
          value={family}
          change={selectFamily}
          label={capitalized}
          disabled={busy}
        />
      </DesktopSettingsRow>
      {error && (
        <Notice tone="error" compact>
          {error}
        </Notice>
      )}
      {message && (
        <Notice tone="neutral" compact>
          {message}
        </Notice>
      )}
      <SettingsCard
        title="App icon"
        shortcut="I"
        description="Choose a color, preview or download artwork"
        icon={<AppsOutlined />}
      >
        <AppIconSettings />
      </SettingsCard>
    </>
  );
}

function ReadingRows() {
  const tokens = useUiTokens();
  const reading = useReadingSettings();
  const review = useReviewSettings();
  const fontVisible = useSettingsRowVisible("F");
  return (
    <SettingsGroup title="Reading & density" shortcuts="fzsp">
      <DesktopSettingsRow
        shortcut="F"
        label="Reading font"
        description="Typeface used for transcript prose"
        icon={<FontDownloadOutlined />}
        onReset={() => setFontVariant(DEFAULT_FONT_ID)}
        modified={reading.fontVariant !== DEFAULT_FONT_ID}
      >
        <SettingsSelect
          name="Reading font"
          values={FONT_PRESETS.map((p) => p.id)}
          value={reading.fontVariant}
          change={setFontVariant}
          label={(id) => getFontPreset(id).label}
        />
      </DesktopSettingsRow>
      {fontVisible && (
        <Box
          sx={{
            ml: uiSize(32),
            mr: uiSize(10),
            px: uiSize(9),
            py: uiSize(7),
            bgcolor: tokens.surface.subtle,
            borderRadius: `${UI_RADIUS.control}px`,
          }}
        >
          <Text role="micro" tone="muted" as="div">
            Live preview
          </Text>
          <Box
            sx={{
              fontFamily: getFontPreset(reading.fontVariant).stack,
              fontSize: UI_TYPE.lg,
              lineHeight: reading.lineHeight,
              px: `${reading.padding}px`,
              overflowWrap: "anywhere",
            }}
          >
            Make the common path fast. 阅读输出时，密度、节奏和字形会立即反映在这里。
          </Box>
        </Box>
      )}
      <DesktopSettingsRow
        shortcut="Z"
        label="Font scale"
        description="Scale application text and chrome"
        icon={<FormatSizeOutlined />}
        onReset={() => setFontScale(FONT_SCALE_DEFAULT)}
        modified={reading.fontScale !== FONT_SCALE_DEFAULT}
      >
        <SettingsSelect
          name="Font scale"
          values={FONT_SCALE_PRESETS}
          value={reading.fontScale}
          change={setFontScale}
          label={percent}
        />
      </DesktopSettingsRow>
      <DesktopSettingsRow
        shortcut="S"
        label="Code font size"
        description="Code and diff text"
        icon={<FormatSizeOutlined />}
        onReset={() => updateReviewSettings({ codeFontSize: DEFAULT_REVIEW_SETTINGS.codeFontSize })}
        modified={review.codeFontSize !== DEFAULT_REVIEW_SETTINGS.codeFontSize}
      >
        <SettingsSelect
          name="Code font size"
          values={REVIEW_CODE_FONT_SIZES}
          value={review.codeFontSize}
          change={(codeFontSize) => updateReviewSettings({ codeFontSize })}
          label={pixels}
        />
      </DesktopSettingsRow>
      <DesktopSettingsRow
        shortcut="P"
        label="Padding"
        description="Transcript and composer side gutter"
        icon={<FormatIndentIncreaseOutlined />}
        onReset={() => setPadding(PADDING_DEFAULT)}
        modified={reading.padding !== PADDING_DEFAULT}
      >
        <SettingsSelect
          name="Padding"
          values={PADDING_PRESETS}
          value={reading.padding}
          change={setPadding}
          label={pixels}
        />
      </DesktopSettingsRow>
    </SettingsGroup>
  );
}

function WebUpdateRows() {
  const tokens = useUiTokens();
  const settings = useClientUpdateSettings();
  const [delayInput, setDelayInput] = useState(String(settings.countdownSecs));
  useEffect(() => setDelayInput(String(settings.countdownSecs)), [settings.countdownSecs]);
  return (
    <>
      <DesktopSettingsRow
        shortcut="W"
        label="Apply web updates"
        description="Downloads run in the background in either mode"
        icon={<SystemUpdateAltOutlined />}
        onReset={() => setClientUpdateMode("automatic")}
        modified={settings.mode !== "automatic"}
      >
        <Choices
          values={["automatic", "manual"] as const}
          value={settings.mode}
          change={setClientUpdateMode}
          label={capitalized}
        />
      </DesktopSettingsRow>
      <DesktopSettingsRow
        shortcut="X"
        label="Update countdown"
        description={
          settings.mode === "automatic"
            ? "Seconds before applying a downloaded update; 0 applies immediately"
            : "Only with automatic updates"
        }
        icon={<TimerOutlined />}
        onReset={settings.mode === "automatic" ? () => setClientUpdateDelay(3) : undefined}
        modified={settings.countdownSecs !== 3}
      >
        <Box
          component="input"
          type="number"
          data-settings-choice
          aria-label="Countdown (seconds)"
          data-desktop-vim="off"
          min={0}
          max={3600}
          step={1}
          disabled={settings.mode !== "automatic"}
          value={delayInput}
          onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
            const value = Number(event.target.value);
            setDelayInput(event.target.value);
            if (event.target.value !== "" && Number.isInteger(value) && value >= 0 && value <= 3600)
              setClientUpdateDelay(value);
          }}
          onBlur={() => setDelayInput(String(settings.countdownSecs))}
          sx={{
            width: uiSize(66),
            minHeight: uiSize(24),
            px: uiSize(6),
            bgcolor: tokens.surface.panel,
            color: tokens.text.primary,
            borderRadius: `${UI_RADIUS.control}px`,
            border: `1px solid ${tokens.border.subtle}`,
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: UI_TYPE.md,
            "&:focus": { outline: `1px solid ${tokens.border.focus}` },
            "&:disabled": { opacity: 0.45 },
          }}
        />
        <Text role="micro" tone="muted">
          sec
        </Text>
      </DesktopSettingsRow>
    </>
  );
}

function InterfaceRows() {
  const placement = useLeaderPanelPlacement();
  return (
    <SettingsGroup title="Interface & updates" shortcuts="qwx">
      <DesktopSettingsRow
        shortcut="Q"
        label="Leader panel"
        description="Where the which-key panel opens after Space"
        icon={<KeyboardOutlined />}
        onReset={() => setLeaderPanelPlacement("bottom-right")}
        modified={placement !== "bottom-right"}
      >
        <SettingsSelect
          name="Leader panel"
          values={LEADER_PANEL_PLACEMENTS}
          value={placement}
          change={setLeaderPanelPlacement}
          label={(v) => capitalized(v.replaceAll("-", " "))}
        />
      </DesktopSettingsRow>
      <WebUpdateRows />
    </SettingsGroup>
  );
}

export function Appearance({
  themeMode,
  onSetThemeMode,
  onOpenThemePicker,
}: {
  themeMode: Mode;
  onSetThemeMode: (mode: Mode) => void;
  onOpenThemePicker: (appearance: ThemeAppearance) => void;
}) {
  return (
    <Stack spacing={0}>
      <ThemeRows
        themeMode={themeMode}
        onSetThemeMode={onSetThemeMode}
        onOpenThemePicker={onOpenThemePicker}
      />
      <ReadingRows />
      <InterfaceRows />
    </Stack>
  );
}
