import {
  ChatBubbleOutline,
  ChevronRight,
  Code as CodeIcon,
  SystemUpdateAlt,
} from "@mui/icons-material";
import {
  Box,
  Button,
  ButtonBase,
  Stack,
  CircularProgress,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { AgentToolsSettings } from "../AgentToolsPanel";
import type { SettingsProductFocus } from "../appSettings";
import { ProductAccountMenu } from "../auth/ProductAccountMenu";
import { ProductAccountSecurity } from "../auth/ProductAccountSecurity";
import { ProductDevicesPanel } from "../auth/ProductDevicesPanel";
import { ProductSessionCapacityPanel } from "../auth/ProductSessionCapacityPanel";
import { reportComposerDebugModeChanged } from "../composer/composerInputDebug";
import { setComposerDebugSetting, useComposerDebugSetting } from "../composerDebugSetting";
import { setComposerSourceMode, useComposerSourceMode } from "../composerSourceMode";
import type { ControlCenterTab } from "../desktop/controlCenterTabs";
import { DesktopPanel } from "../desktop/DesktopPanel";
import {
  DELEGATION_DEFAULT_CAPTION,
  DELEGATION_DEFAULT_LABEL,
} from "../delegation/DelegationSettings";
import { useDelegationPreferences } from "../delegation/useDelegationPreferences";
import {
  parseVimConfig,
  selectedEscapePreset,
  VIM_ESCAPE_PRESETS,
  withEscapePreset,
} from "../desktop/vim/vimConfig";
import { FONT_PRESETS, getFontPreset } from "../fonts";
import { Kbd } from "../Kbd";
import { AppIconSettings } from "../AppIconSettings";
import { ClientUpdateSettings } from "../ClientUpdateSettings";
import { DelayedNetworkProgress } from "../NetworkActionFeedback";
import type { MachineSummary } from "../protocol";
import {
  FONT_SCALE_PRESETS,
  LINE_HEIGHT_PRESETS,
  nearestPreset,
  PADDING_PRESETS,
  setFontScale,
  setFontVariant,
  setLineHeight,
  setPadding,
  useReadingSettings,
} from "../readingSettings";
import { SegmentedTabs } from "../SegmentedTabs";
import { desktopSize } from "../surface/desktopSize";
import { desktopFocusBoundary, type Mode as ThemeMode } from "../theme";
import { useReliableTouchTap } from "../useReliableTouchTap";
import {
  setVimConfigSource,
  setVimSetting,
  useVimConfigSource,
  useVimSetting,
} from "../vimSetting";

export type MachineChoice = MachineSummary;

export type ProviderSettingsTarget = {
  providerId: string;
  autoBeginAuthentication: boolean;
};

export type ProviderSettingsIntent = ProviderSettingsTarget & {
  requestId: number;
};

export function DesktopSettingsChoice({
    active,
    children,
    onClick,
    ariaLabel,
}: {
    active: boolean;
    children: React.ReactNode;
    onClick: () => void;
    ariaLabel: string;
}): React.JSX.Element {
    return (
        <ButtonBase
            data-settings-choice
            aria-label={ariaLabel}
            aria-pressed={active}
            onClick={onClick}
            sx={{
                minHeight: desktopSize(38),
                minWidth: 0,
                width: "100%",
                px: 0.75,
                borderRadius: 1.25,
                border: 1,
                borderColor: active ? "primary.main" : "divider",
                bgcolor: active ? "action.selected" : "transparent",
                color: active ? "primary.main" : "text.primary",
                fontSize: "0.8125rem",
                fontWeight: active ? 700 : 500,
                justifyContent: "center",
                overflow: "hidden",
                transition: "background-color 120ms ease, border-color 120ms ease",
                "&:hover": { bgcolor: "action.hover", borderColor: "primary.light" },
                "&:focus-visible": {
                    outline: (theme) => `2px solid ${desktopFocusBoundary(theme)}`,
                    outlineOffset: 2,
                },
            }}
        >
            {children}
        </ButtonBase>
    );
}

export function DesktopSettingsRow({
    shortcut,
    shortcutAvailable = true,
    label,
    description,
    children,
}: {
    shortcut: string;
    shortcutAvailable?: boolean;
    label: string;
    description: string;
    children: React.ReactNode;
}): React.JSX.Element {
    return (
        <Box
            data-settings-row
            data-settings-shortcut={shortcut.toLowerCase()}
            sx={{
                display: "grid",
                gridTemplateColumns: "minmax(116px, 0.55fr) minmax(0, 1.45fr)",
                gap: 1,
                alignItems: "center",
                minHeight: 64,
                px: 1.5,
                py: 1,
                borderRadius: 1.5,
                border: 1,
                borderColor: "transparent",
                "&:has([data-settings-choice]:focus-visible)": {
                    borderColor: "primary.main",
                    bgcolor: "action.hover",
                },
            }}
        >
            <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ minWidth: 0 }}>
                <Kbd
                    keys={shortcut.toUpperCase()}
                    availability={shortcutAvailable ? "available" : "inactive"}
                />
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={700}>{label}</Typography>
                    <Typography variant="caption" color="text.secondary">{description}</Typography>
                </Box>
            </Stack>
            {children}
        </Box>
    );
}

export type MobileSettingsSection =
    | "appearance"
    | "reading"
    | "agent"
    | "delegation"
    | "code"
    | "notifications"
    | "providers"
    | "machines"
    | "info"
    | "logs"
    | "account"
    | "experiments";

export const MOBILE_SETTINGS_HEAVY_CONTENT_DELAY_MS = 180;

export function initialMobileSettingsSection(
    tab: ControlCenterTab,
    focus: SettingsProductFocus,
): MobileSettingsSection | null {
    if (tab !== "settings") return tab;
    return focus === "code" ? "code" : null;
}

export function MobileSettingsRoute({
    id,
    title,
    description,
    activeSection,
    onChange,
    children,
}: {
    id: MobileSettingsSection;
    title: string;
    description: string;
    activeSection: MobileSettingsSection | null;
    onChange: (section: MobileSettingsSection | null) => void;
    children: React.ReactNode;
}): React.JSX.Element {
    const heavyContent = id === "machines" || id === "providers";
    const [contentReady, setContentReady] = useState(!heavyContent);
    useEffect(() => {
        if (!heavyContent) return undefined;
        if (activeSection !== id) {
            setContentReady(false);
            return undefined;
        }
        const timer = globalThis.setTimeout(
            () => setContentReady(true),
            MOBILE_SETTINGS_HEAVY_CONTENT_DELAY_MS,
        );
        return () => globalThis.clearTimeout(timer);
    }, [activeSection, heavyContent, id]);
    if (activeSection !== null && activeSection !== id) return <></>;
    if (activeSection === null) {
        return (
            <ButtonBase
                data-mobile-settings-route={id}
                onClick={(): void => onChange(id)}
                sx={{
                    width: "100%",
                    minHeight: 64,
                    px: 0.75,
                    py: 1,
                    gap: 1,
                    justifyContent: "flex-start",
                    textAlign: "left",
                    borderBottom: 1,
                    borderColor: "divider",
                    touchAction: "manipulation",
                    "&:first-of-type": { borderTop: 1, borderColor: "divider" },
                }}
            >
                <Stack spacing={0.125} sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="body2" fontWeight={700}>{title}</Typography>
                    <Typography variant="caption" color="text.secondary" noWrap>
                        {description}
                    </Typography>
                </Stack>
                <ChevronRight fontSize="small" sx={{ color: "text.secondary", flexShrink: 0 }} />
            </ButtonBase>
        );
    }
    return (
        <Box
            data-mobile-settings-group={id}
            role="region" aria-label={title}
            sx={{
                minHeight: "100%",
            }}
        >
            <Box
                id={`mobile-settings-${id}-content`}
                sx={{
                    px: 0.75,
                    pt: 0,
                    pb: 2,
                }}
            >
                {contentReady
                    ? (
                        <Box
                            sx={{
                                animation: "mobile-settings-content-enter 100ms ease-out both",
                                "@keyframes mobile-settings-content-enter": {
                                    from: { opacity: 0 },
                                    to: { opacity: 1 },
                                },
                                "@media (prefers-reduced-motion: reduce)": {
                                    animation: "none",
                                },
                            }}
                        >
                            {children}
                        </Box>
                    )
                    : (
                        <Stack
                            direction="row"
                            spacing={1}
                            alignItems="center"
                            justifyContent="center"
                            sx={{ minHeight: 160, color: "text.secondary" }}
                        >
                            <CircularProgress size={desktopSize(18)} color="inherit" />
                            <Typography variant="caption">Loading…</Typography>
                        </Stack>
                    )}
            </Box>
        </Box>
    );
}

// Vim configuration: a quick Insert-escape choice (`jj`, …) plus the full
// vimrc subset it edits. Mappings apply to every CodeMirror editor; native
// text fields honour the Insert escape sequences.
export function DesktopVimConfigRows({
    shortcutsAvailable,
}: {
    shortcutsAvailable: boolean;
}): React.JSX.Element {
    const source = useVimConfigSource();
    const config = useMemo(() => parseVimConfig(source), [source]);
    const preset = selectedEscapePreset(source);
    return (
        <>
            <DesktopSettingsRow shortcut="I" shortcutAvailable={shortcutsAvailable} label="Leave Insert" description="Typed keys that act as Esc">
                <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${String(VIM_ESCAPE_PRESETS.length + 1)}, minmax(0, 1fr))`, gap: 0.75 }}>
                    <DesktopSettingsChoice active={preset === null} onClick={() => setVimConfigSource(withEscapePreset(source, null))} ariaLabel="Esc only">Esc</DesktopSettingsChoice>
                    {VIM_ESCAPE_PRESETS.map((sequence) => (
                        <DesktopSettingsChoice key={sequence} active={preset === sequence} onClick={() => setVimConfigSource(withEscapePreset(source, sequence))} ariaLabel={`${sequence} leaves Insert`}>{sequence}</DesktopSettingsChoice>
                    ))}
                </Box>
            </DesktopSettingsRow>
            <DesktopSettingsRow shortcut="V" shortcutAvailable={shortcutsAvailable} label="Vim config" description="map / noremap lines and set timeoutlen=ms">
                <Stack spacing={0.5} sx={{ minWidth: 0 }}>
                    <Box
                        component="textarea"
                        data-settings-choice
                        aria-label="Vim config"
                        spellCheck={false}
                        rows={Math.min(8, Math.max(3, source.split("\n").length + 1))}
                        value={source}
                        placeholder={'inoremap jj <Esc>\nnnoremap H ^\nset timeoutlen=1000'}
                        onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setVimConfigSource(event.target.value)}
                        sx={{
                            width: "100%",
                            boxSizing: "border-box",
                            resize: "vertical",
                            px: 1,
                            py: 0.75,
                            borderRadius: 1.25,
                            border: 1,
                            borderColor: config.errors.length > 0 ? "warning.main" : "divider",
                            bgcolor: "transparent",
                            color: "text.primary",
                            font: "inherit",
                            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                            fontSize: "0.8125rem",
                            lineHeight: 1.5,
                            outline: "none",
                            "&:focus": { borderColor: "primary.main" },
                        }}
                    />
                    {config.errors.map((error) => (
                        <Typography key={error.line} variant="caption" color="warning.main" sx={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }}>
                            Line {error.line}: {error.message}
                        </Typography>
                    ))}
                    {config.errors.length === 0 && config.mappings.length > 0 && (
                        <Typography variant="caption" color="text.secondary">
                            {config.mappings.length} mapping{config.mappings.length === 1 ? "" : "s"} · timeout {config.timeoutMs} ms
                        </Typography>
                    )}
                </Stack>
            </DesktopSettingsRow>
        </>
    );
}

/** Settings → Delegation: the owner default for new planning sessions. */
function DesktopDelegationPanel({
    shortcutsAvailable,
}: {
    shortcutsAvailable: boolean;
}): React.JSX.Element {
    const { preferSol, saving, error, setPreferSol, reload } = useDelegationPreferences();
    const unavailable = preferSol === undefined || preferSol === null || saving;
    const choose = (value: boolean) => (): void => {
        if (!unavailable) setPreferSol(value);
    };
    return (
        <DesktopPanel label="Delegation" sx={{ gridColumn: "1 / -1" }}>
            <Box data-delegation-settings>
                <DesktopSettingsRow shortcut="S" shortcutAvailable={shortcutsAvailable} label={DELEGATION_DEFAULT_LABEL} description={DELEGATION_DEFAULT_CAPTION}>
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 0.75, maxWidth: 320, opacity: unavailable ? 0.6 : 1 }}>
                        <DesktopSettingsChoice active={preferSol === false} onClick={choose(false)} ariaLabel="New planning sessions do the work themselves">Off</DesktopSettingsChoice>
                        <DesktopSettingsChoice active={preferSol === true} onClick={choose(true)} ariaLabel={DELEGATION_DEFAULT_LABEL}>Prefer Sol</DesktopSettingsChoice>
                    </Box>
                </DesktopSettingsRow>
                {error && (
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, pb: 1 }}>
                        <Typography role="alert" variant="caption" color="error">{error}</Typography>
                        {preferSol === null && <Button size="small" onClick={reload}>Retry</Button>}
                    </Stack>
                )}
            </Box>
        </DesktopPanel>
    );
}

export function DesktopSettingsContent({
    themeMode,
    onSetThemeMode,
    shortcutsAvailable,
}: {
    themeMode: ThemeMode;
    onSetThemeMode: (mode: ThemeMode) => void;
    shortcutsAvailable: boolean;
}): React.JSX.Element {
    const vim = useVimSetting();
    const sourceMode = useComposerSourceMode();
    const composerDebug = useComposerDebugSetting();
    const reading = useReadingSettings();
    const selectedFont = getFontPreset(reading.fontVariant);
    return (
        <Box
            sx={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: 2,
                alignItems: "start",
                "@media (max-width: 1279px)": {
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                },
            }}
        >
            <DesktopPanel label="Appearance">
                <Box sx={{ p: 1.5 }}><AppIconSettings /></Box>
                <ClientUpdateSettings />
                <DesktopSettingsRow shortcut="T" shortcutAvailable={shortcutsAvailable} label="Theme" description="Follow the system or pin a palette">
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 0.75 }}>
                        {(["system", "light", "dark"] as const).map((mode) => (
                            <DesktopSettingsChoice key={mode} active={themeMode === mode} onClick={() => onSetThemeMode(mode)} ariaLabel={`${mode} theme`}>
                                {mode.charAt(0).toUpperCase() + mode.slice(1)}
                            </DesktopSettingsChoice>
                        ))}
                    </Box>
                </DesktopSettingsRow>
                <DesktopSettingsRow shortcut="F" shortcutAvailable={shortcutsAvailable} label="Reading font" description="Typeface used for transcript prose">
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 0.75 }}>
                        {FONT_PRESETS.map((preset) => (
                            <DesktopSettingsChoice key={preset.id} active={reading.fontVariant === preset.id} onClick={() => setFontVariant(preset.id)} ariaLabel={`${preset.label} reading font`}>
                                <Typography component="span" variant="body2" sx={{ fontFamily: preset.stack }} noWrap>{preset.label} · Aa 阅读</Typography>
                            </DesktopSettingsChoice>
                        ))}
                    </Box>
                </DesktopSettingsRow>
                <Box sx={{ mx: 1.5, mt: 1, p: 1.5, borderRadius: 1.5, bgcolor: "action.hover", border: 1, borderColor: "divider" }}>
                    <Typography variant="overline" color="text.secondary">Live preview</Typography>
                    <Typography
                        sx={{
                            mt: 0.5,
                            px: `${reading.padding}px`,
                            fontFamily: selectedFont.stack,
                            // Global font scale is already applied at <html>.
                            // Keep the preview at one inherited rem so changing
                            // Font size is represented once, not squared here.
                            fontSize: "1rem",
                            lineHeight: reading.lineHeight,
                        }}
                    >
                        Make the common path fast. 阅读输出时，密度、节奏和字形会立即反映在这里。
                    </Typography>
                </Box>
            </DesktopPanel>
            <DesktopPanel label="Density">
                <DesktopSettingsRow shortcut="Z" shortcutAvailable={shortcutsAvailable} label="Font size" description="Scale application text">
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 0.75 }}>
                        {FONT_SCALE_PRESETS.map((value) => <DesktopSettingsChoice key={value} active={nearestPreset(reading.fontScale, FONT_SCALE_PRESETS) === value} onClick={() => setFontScale(value)} ariaLabel={`${Math.round(value * 100)} percent font size`}>{Math.round(value * 100)}%</DesktopSettingsChoice>)}
                    </Box>
                </DesktopSettingsRow>
                <DesktopSettingsRow shortcut="P" shortcutAvailable={shortcutsAvailable} label="Padding" description="Transcript and composer side gutter">
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 0.75 }}>
                        {PADDING_PRESETS.map((value) => <DesktopSettingsChoice key={value} active={nearestPreset(reading.padding, PADDING_PRESETS) === value} onClick={() => setPadding(value)} ariaLabel={`${value} pixel padding`}>{value}px</DesktopSettingsChoice>)}
                    </Box>
                </DesktopSettingsRow>
                <DesktopSettingsRow shortcut="R" shortcutAvailable={shortcutsAvailable} label="Line height" description="Vertical rhythm for long output">
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 0.75 }}>
                        {LINE_HEIGHT_PRESETS.map((value) => <DesktopSettingsChoice key={value} active={nearestPreset(reading.lineHeight, LINE_HEIGHT_PRESETS) === value} onClick={() => setLineHeight(value)} ariaLabel={`${value.toFixed(1)} line height`}>{value.toFixed(1)}</DesktopSettingsChoice>)}
                    </Box>
                </DesktopSettingsRow>
            </DesktopPanel>
            <DesktopPanel
                label="Workflow"
                sx={{ "@media (max-width: 1279px)": { gridColumn: "1 / -1" } }}
            >
                <Box
                    sx={{
                        display: "grid",
                        gridTemplateColumns: "1fr",
                        columnGap: 2,
                        "@media (max-width: 1279px)": {
                            gridTemplateColumns: "1fr 1fr",
                        },
                    }}
                >
                    <DesktopSettingsRow shortcut="M" shortcutAvailable={shortcutsAvailable} label="Vim keybindings" description="Modal editing in the composer">
                        <DesktopSettingsChoice active={vim} onClick={() => setVimSetting(!vim)} ariaLabel="Toggle Vim keybindings">{vim ? "On" : "Off"}</DesktopSettingsChoice>
                    </DesktopSettingsRow>
                    {vim && <DesktopVimConfigRows shortcutsAvailable={shortcutsAvailable} />}
                    <DesktopSettingsRow shortcut="E" shortcutAvailable={shortcutsAvailable} label="Source mode" description="Edit the literal markdown instead of the live preview">
                        <DesktopSettingsChoice active={sourceMode} onClick={() => setComposerSourceMode(!sourceMode)} ariaLabel="Toggle composer source mode">{sourceMode ? "On" : "Off"}</DesktopSettingsChoice>
                    </DesktopSettingsRow>
                    <DesktopSettingsRow shortcut="D" shortcutAvailable={shortcutsAvailable} label="Debug mode" description="Verbose composer input logs for agents">
                        <DesktopSettingsChoice active={composerDebug} onClick={() => { const next = !composerDebug; setComposerDebugSetting(next); reportComposerDebugModeChanged(next); }} ariaLabel="Toggle composer debug mode">{composerDebug ? "On" : "Off"}</DesktopSettingsChoice>
                    </DesktopSettingsRow>
                </Box>
            </DesktopPanel>
            <DesktopDelegationPanel shortcutsAvailable={shortcutsAvailable} />
            <DesktopPanel label="Agent tools" sx={{ gridColumn: "1 / -1" }}>
                <AgentToolsSettings />
            </DesktopPanel>
        </Box>
    );
}

export function DesktopSettingsSectionTabs({
    value,
    onChange,
}: {
    value: SettingsProductFocus;
    onChange: (value: SettingsProductFocus) => void;
}): React.JSX.Element {
    return (
        <SegmentedTabs
            value={value}
            onChange={onChange}
            fullWidth={false}
            aria-label="Settings workspace"
            rootProps={{ "data-desktop-settings-section-tabs": "" }}
            sx={{ gridAutoColumns: "minmax(112px, 1fr)" }}
            options={[
                { value: "agent", label: "Agent", icon: <ChatBubbleOutline /> },
                { value: "code", label: "Code & diff", icon: <CodeIcon /> },
            ]}
        />
    );
}

/** Desktop mirror of the mobile `account` route. Keep these four panels in
 *  the same order as that route so Passkey management, client credentials and
 *  sign out stay reachable from every surface. */
export function DesktopAccountTabContent(): React.JSX.Element {
    return (
        <Stack spacing={2}>
            <ProductSessionCapacityPanel />
            <ProductAccountSecurity />
            <ProductDevicesPanel hideWhenEmpty />
            <ProductAccountMenu />
        </Stack>
    );
}

export function machineComponentName(component: MachineChoice["components"][number]): string {
    if (component.id.kind === "zed_server") return "Language engine";
    if (component.id.kind === "zed_adapter") return "Language engine adapter";
    if (component.id.kind === "code_adapter") return "Code adapter";
    if (component.id.kind === "machine_host") return "Machine host";
    if (component.id.kind === "managed_node") return "Managed Node";
    return component.id.slot || component.id.kind.replaceAll("_", " ");
}

export function MachineNpmUpdateButton({
    updating,
    onUpdate,
    fullWidthOnTouch = false,
}: {
    updating: boolean;
    onUpdate: () => void;
    fullWidthOnTouch?: boolean;
}): React.JSX.Element {
    // A stationary touch can end scroll momentum without producing Safari's
    // synthetic click. Commit on pointerup while retaining ordinary click and
    // keyboard activation so Machine updates always reach the controller.
    const updateTap = useReliableTouchTap<HTMLButtonElement>(onUpdate);
    return (
        <Button
            size="small"
            variant="outlined"
            color="warning"
            disabled={updating}
            startIcon={updating ? <DelayedNetworkProgress size={desktopSize(14)} /> : <SystemUpdateAlt />}
            {...updateTap}
            sx={fullWidthOnTouch
                ? {
                    "@media (pointer: coarse), (max-width: 600px)": {
                        width: "100%",
                    },
                }
                : undefined}
        >
            {updating ? "Updating" : "Update"}
        </Button>
    );
}

