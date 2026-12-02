import { SegmentedTabs } from "./SegmentedTabs";
import { MobileSettingsNavigation } from "./MobileSettingsNavigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { alpha, Box, GlobalStyles, IconButton, MenuItem, Select, Stack, Switch, Typography, useMediaQuery } from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import { Check as CheckIcon, Close as CloseIcon, ExpandLess, ExpandMore } from "@mui/icons-material";
import { type SettingsProductFocus } from "./appSettings";
import { ReviewSettingsContent } from "./mobile/review/ReviewSettings";
import { AppIconSettings } from "./AppIconSettings";
import { ClientUpdateSettings } from "./ClientUpdateSettings";
import { NotificationSettingsContent } from "./NotificationSettings";
import { AgentToolsSettings } from "./AgentToolsPanel";
import { KEYBOARD_INSET_CHANGED_EVENT } from "./keyboardInset";
import { type MachineSummary } from "./protocol";
import { setComposerDebugSetting, useComposerDebugSetting } from "./composerDebugSetting";
import { reportComposerDebugModeChanged } from "./composer/composerInputDebug";
import { FONT_SCALE_PRESETS, LINE_HEIGHT_PRESETS, nearestPreset, PADDING_PRESETS, setFontScale, setFontVariant, setLineHeight, setPadding, useReadingSettings } from "./readingSettings";
import { FONT_PRESETS, getFontPreset } from "./fonts";
import { ScrollEdges } from "@cowboy/app-shell";
import { Sheet } from "./Sheet";
import { Kbd } from "./Kbd";
import { ENTER_LABEL } from "./platform";
import { InfoContent } from "./InfoSheet";
import { UsageLogs } from "./UsageLogs";
import { type Mode as ThemeMode } from "./theme";
import { modalHandlerShouldSkip } from "./desktop/commands/modalGuard";
import { isInputVimNormal, subscribeInputVimMode } from "./desktop/vim/inputVim";
import { workspaceCommandKey } from "./desktop/commands/workspaceCommandKey";
import { sequentialShortcutAvailability } from "./desktop/commands/shortcutAvailability";
import { DesktopShortcutBar } from "./desktop/DesktopShortcutBar";
import { adjacentControlCenterTab, controlCenterTabForShortcut, CONTROL_CENTER_TABS, type ControlCenterTab } from "./desktop/controlCenterTabs";
import { ProductAccountMenu } from "./auth/ProductAccountMenu";
import { ProductAccountSecurity } from "./auth/ProductAccountSecurity";
import { ProductSessionCapacityPanel } from "./auth/ProductSessionCapacityPanel";
import { ProductDevicesPanel } from "./auth/ProductDevicesPanel";
import { closestScrollableSettingsSurface, destinationScrollTop, nextSavedSettingsScroll, settingsFocusRevealDelta } from "./settingsDrillInScroll";
import { CONTROL_CENTER_PANEL_EXIT_MS, controlCenterViewTransitionStyles, controlCenterPanelMotionSx } from "./desktop/controlCenterMotion";

export type MachineChoice = MachineSummary;

export type SettingsTab = ControlCenterTab;

export type ControlCenterViewTransition = {
    finished: Promise<void>;
    ready: Promise<void>;
    skipTransition: () => void;
    updateCallbackDone: Promise<void>;
};

export type ControlCenterViewTransitionDocument = Document & {
    startViewTransition?: (
        update: () => void,
    ) => ControlCenterViewTransition;
};

export type ProviderSettingsTarget = {
    providerId: string;
    autoBeginAuthentication: boolean;
};

export type ProviderSettingsIntent = ProviderSettingsTarget & {
    requestId: number;
};

// Settings surface. Uses the shared BottomSheet (DetentSheet momentum sheet on
// mobile, centred Dialog on desktop) so it looks/behaves identically to every
// other app's settings + the portal's launcher. Touch is a preference list;
// the root page has no in-flow title because the sheet handle already marks
// the surface and the floating footer dismisses it.
export {
  DesktopAccountTabContent,
  DesktopSettingsChoice,
  DesktopSettingsContent,
  DesktopSettingsRow,
  DesktopSettingsSectionTabs,
  DesktopVimConfigRows,
  initialMobileSettingsSection,
  MOBILE_SETTINGS_HEAVY_CONTENT_DELAY_MS,
  machineComponentName,
  MachineNpmUpdateButton,
  MobileSettingsRoute,
  type MobileSettingsSection,
} from "./settings/DesktopSettingsPrimitives";
export {
  MachinesContent,
  ProvidersContent,
} from "./settings/SettingsMachinesPanel";

import {
  DesktopAccountTabContent,
  DesktopSettingsContent,
  DesktopSettingsSectionTabs,
  initialMobileSettingsSection,
  MobileSettingsRoute,
  type MobileSettingsSection,
} from "./settings/DesktopSettingsPrimitives";
import {
  MachinesContent,
  ProvidersContent,
} from "./settings/SettingsMachinesPanel";

export function isSettingsEditableTarget(target: EventTarget | null): target is HTMLElement {
    return target instanceof HTMLElement && !isInputVimNormal(target) &&
        (target.matches("input, textarea, select, [contenteditable='true']") || target.closest("[contenteditable='true']") !== null);
}

export function isSettingsTextEntryTarget(target: EventTarget | null): target is HTMLElement {
    if (target instanceof HTMLTextAreaElement) return true;
    if (target instanceof HTMLInputElement) {
        return ![
            "button",
            "checkbox",
            "color",
            "file",
            "hidden",
            "radio",
            "range",
            "reset",
            "submit",
        ].includes(target.type);
    }
    return target instanceof HTMLElement && (
        target.matches("[contenteditable='true']") ||
        target.closest("[contenteditable='true']") !== null
    );
}

export function SettingsShell({
    open,
    onClose,
    initialTab,
    initialSection,
    initialProviderIntent,
    themeMode,
    onSetThemeMode,
}: {
    open: boolean;
    onClose: () => void;
    initialTab: SettingsTab;
    initialSection: SettingsProductFocus;
    initialProviderIntent?: ProviderSettingsIntent | undefined;
    themeMode: ThemeMode;
    onSetThemeMode: (m: ThemeMode) => void;
}): React.JSX.Element {
    // One tab model is shared by the touch segmented control and Desktop's
    // semantic tablist. Each entry remains independently addressable by key.
    const [tab, setTab] = useState<ControlCenterTab>(initialTab);
    const [renderedTab, setRenderedTab] = useState<ControlCenterTab>(initialTab);
    const [section, setSection] = useState<SettingsProductFocus>(initialSection);
    const [tabPanelVisible, setTabPanelVisible] = useState(true);
    const [mobileSettingsSection, setMobileSettingsSection] = useState<MobileSettingsSection | null>(
        initialMobileSettingsSection(initialTab, initialSection),
    );
    const [fontOpen, setFontOpen] = useState(false);
    // Vim and animated workbench tabs are desktop-only: both require a fine
    // pointer/physical-keyboard surface rather than the touch sheet.
    const desktop = useMediaQuery("(pointer: fine) and (hover: hover)");
    const settingsPanelRef = useRef<HTMLDivElement>(null);
    const settingsListRef = useRef<HTMLDivElement>(null);
    const settingsListScrollRef = useRef(0);
    const viewTransitionRef = useRef<ControlCenterViewTransition | null>(null);
    const settingsScrollSurface = useCallback((): HTMLElement | null => {
        const list = settingsPanelRef.current ?? settingsListRef.current;
        return list === null ? null : closestScrollableSettingsSurface(list);
    }, []);
    const captureSettingsListScroll = useCallback((): void => {
        const surface = settingsScrollSurface();
        if (surface === null) return;
        settingsListScrollRef.current = nextSavedSettingsScroll(
            tab,
            surface.scrollTop,
            settingsListScrollRef.current,
        );
    }, [settingsScrollSurface, tab]);
    const applyDestinationScroll = useCallback((destination: ControlCenterTab): void => {
        const surface = settingsScrollSurface();
        if (surface === null) return;
        surface.scrollTop = destinationScrollTop(
            destination,
            settingsListScrollRef.current,
        );
    }, [settingsScrollSurface]);
    const changeTab = useCallback((next: ControlCenterTab): void => {
        if (next === tab) return;
        captureSettingsListScroll();
        const reducedMotion = globalThis.matchMedia(
            "(prefers-reduced-motion: reduce)",
        ).matches;
        const transitionDocument = globalThis.document as
            ControlCenterViewTransitionDocument;
        const startViewTransition = transitionDocument.startViewTransition;
        if (desktop && !reducedMotion && startViewTransition !== undefined) {
            viewTransitionRef.current?.skipTransition();
            // The active indicator can move immediately. The browser captures
            // the old panel before React mounts the next heavy tree, keeping
            // useful content visible throughout that synchronous render.
            flushSync(() => {
                setTabPanelVisible(true);
                setTab(next);
            });
            try {
                const transition = startViewTransition.call(
                    transitionDocument,
                    () => {
                        flushSync(() => {
                            setRenderedTab(next);
                        });
                        applyDestinationScroll(next);
                    },
                );
                viewTransitionRef.current = transition;
                // `skipTransition()` intentionally rejects `ready` when a
                // second tab wins the race. Consume every native lifecycle
                // promise so rapid navigation remains console-clean.
                void transition.ready.catch(() => undefined);
                void transition.updateCallbackDone.catch(() => undefined);
                void transition.finished
                    .catch(() => undefined)
                    .finally(() => {
                        if (viewTransitionRef.current === transition) {
                            viewTransitionRef.current = null;
                        }
                    });
                return;
            } catch {
                // Fall through to the persistent-panel CSS transition when a
                // browser advertises the API but cannot start this transition.
            }
        }
        // Compatibility path: move the indicator immediately, then let the old
        // content exit before the selected panel mounts.
        setTabPanelVisible(false);
        setTab(next);
    }, [applyDestinationScroll, captureSettingsListScroll, desktop, tab]);
    useEffect(() => {
        if (!open) {
            viewTransitionRef.current?.skipTransition();
            viewTransitionRef.current = null;
            return;
        }
        const openingTab = desktop ? initialTab : "settings";
        setTab(openingTab);
        setRenderedTab(openingTab);
        setSection(initialSection);
        setTabPanelVisible(true);
        setMobileSettingsSection(initialMobileSettingsSection(initialTab, initialSection));
        setFontOpen(false);
        settingsListScrollRef.current = 0;
    }, [desktop, open, initialTab, initialSection]);
    const changeMobileSettingsSection = useCallback((next: MobileSettingsSection | null): void => {
        const surface = settingsScrollSurface();
        if (mobileSettingsSection === null && next !== null && surface !== null) {
            settingsListScrollRef.current = surface.scrollTop;
        }
        setMobileSettingsSection(next);
    }, [mobileSettingsSection, settingsScrollSurface]);
    useLayoutEffect(() => {
        if (!open || desktop || tab !== "settings") return;
        const surface = settingsScrollSurface();
        if (surface === null) return;
        surface.scrollTop = mobileSettingsSection === null
            ? settingsListScrollRef.current
            : 0;
    }, [desktop, mobileSettingsSection, open, settingsScrollSurface, tab]);
    useLayoutEffect(() => {
        if (!open || !tabPanelVisible || renderedTab !== tab) return;
        applyDestinationScroll(renderedTab);
    }, [applyDestinationScroll, open, renderedTab, tab, tabPanelVisible]);
    useEffect(() => {
        if (!open || desktop) return undefined;
        const doc = globalThis.document;
        const viewport = globalThis.visualViewport;
        let raf = 0;
        let timers: number[] = [];
        const clearTimers = (): void => {
            for (const timer of timers) globalThis.clearTimeout(timer);
            timers = [];
        };
        const revealFocusedSetting = (): void => {
            raf = 0;
            const panel = settingsListRef.current;
            const active = doc.activeElement;
            if (
                panel === null || !isSettingsTextEntryTarget(active) ||
                !panel.contains(active)
            ) return;
            const surface = closestScrollableSettingsSurface(panel);
            const sheet = surface.closest<HTMLElement>(
                "[data-detent-sheet='true']",
            );
            const navigation = sheet?.querySelector<HTMLElement>(
                "[data-mobile-settings-navigation]",
            );
            if (navigation === undefined || navigation === null) return;
            const field = active.closest<HTMLElement>(".MuiFormControl-root") ?? active;
            const surfaceBounds = surface.getBoundingClientRect();
            const topClearance = Number.parseFloat(getComputedStyle(surface).scrollPaddingTop) || 0;
            const delta = settingsFocusRevealDelta(
                field.getBoundingClientRect(),
                {
                    top: surfaceBounds.top + topClearance,
                    bottom: Math.min(
                        surfaceBounds.bottom,
                        navigation.getBoundingClientRect().top,
                    ),
                },
            );
            if (Math.abs(delta) < 0.5) return;
            surface.scrollBy({ top: delta, behavior: "auto" });
        };
        const queueReveal = (): void => {
            if (raf !== 0) globalThis.cancelAnimationFrame(raf);
            raf = globalThis.requestAnimationFrame(revealFocusedSetting);
        };
        const scheduleReveal = (): void => {
            queueReveal();
            clearTimers();
            timers = [120, 300, 550].map((delay) =>
                globalThis.setTimeout(revealFocusedSetting, delay)
            );
        };
        const onFocusIn = (event: FocusEvent): void => {
            const panel = settingsListRef.current;
            if (
                panel !== null && panel.contains(event.target as Node) &&
                isSettingsTextEntryTarget(event.target)
            ) scheduleReveal();
        };
        doc.addEventListener("focusin", onFocusIn);
        viewport?.addEventListener("resize", scheduleReveal);
        globalThis.addEventListener(KEYBOARD_INSET_CHANGED_EVENT, scheduleReveal);
        if (isSettingsTextEntryTarget(doc.activeElement)) scheduleReveal();
        return () => {
            doc.removeEventListener("focusin", onFocusIn);
            viewport?.removeEventListener("resize", scheduleReveal);
            globalThis.removeEventListener(KEYBOARD_INSET_CHANGED_EVENT, scheduleReveal);
            clearTimers();
            if (raf !== 0) globalThis.cancelAnimationFrame(raf);
        };
    }, [desktop, mobileSettingsSection, open]);
    const composerDebug = useComposerDebugSetting();
    const reading = useReadingSettings();
    // Font picker is collapsed by default (the 7 preview cards otherwise fill the
    // screen); the collapsed summary still shows the current face. Resets to
    // collapsed each time Settings opens — the desired compact default.
    const selectedFont = getFontPreset(reading.fontVariant);
    // Shared card style for both the collapsed summary and the expanded list.
    const fontCardSx = (active: boolean): SxProps<Theme> => ({
        cursor: "pointer",
        borderRadius: 1,
        border: 2,
        borderColor: active ? "primary.main" : "divider",
        px: 1.5,
        py: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 1,
        transition: "border-color 0.15s ease",
        "&:hover": { borderColor: active ? "primary.main" : "text.secondary" },
    });
    // Surface policy for this content-heavy modal:
    // - phones (<768px) stay a bottom sheet even with a fine pointer;
    // - portrait/mid-size touch tablets (<1024px, coarse pointer) keep the
    //   touch-native sheet;
    // - landscape tablets and desktop windows (>=1024px), plus pointer-driven
    //   devices from 768px up, use the centered dialog.
    const useSheetSurface = useMediaQuery(
        "(max-width: 767.95px), (min-width: 768px) and (max-width: 1023.95px) and (pointer: coarse)",
    );
    useEffect(() => {
        if (!open || tabPanelVisible) return undefined;
        const reducedMotion = globalThis.matchMedia(
            "(prefers-reduced-motion: reduce)",
        ).matches;
        let firstFrame = 0;
        let secondFrame = 0;
        let swapTimer: number | null = null;
        const mountSelectedPanel = (): void => {
            setRenderedTab(tab);
            firstFrame = globalThis.requestAnimationFrame(() => {
                applyDestinationScroll(tab);
                secondFrame = globalThis.requestAnimationFrame(() => {
                    setTabPanelVisible(true);
                    applyDestinationScroll(tab);
                });
            });
        };
        if (desktop && !reducedMotion) {
            swapTimer = globalThis.setTimeout(
                mountSelectedPanel,
                CONTROL_CENTER_PANEL_EXIT_MS,
            );
        } else {
            // Touch and reduced-motion surfaces keep the existing two-frame
            // deferral, but do not wait for or render an animation.
            firstFrame = globalThis.requestAnimationFrame(() => {
                secondFrame = globalThis.requestAnimationFrame(() => {
                    setRenderedTab(tab);
                    setTabPanelVisible(true);
                    applyDestinationScroll(tab);
                });
            });
        }
        return () => {
            if (swapTimer !== null) globalThis.clearTimeout(swapTimer);
            if (firstFrame !== 0) globalThis.cancelAnimationFrame(firstFrame);
            if (secondFrame !== 0) globalThis.cancelAnimationFrame(secondFrame);
        };
    }, [applyDestinationScroll, desktop, open, tab, tabPanelVisible]);
    const [settingsGoPrefix, setSettingsGoPrefix] = useState(false);
    const [settingsEditableFocus, setSettingsEditableFocus] = useState(false);
    useEffect(() => {
        if (!open || !desktop) return undefined;
        let goPending = false;
        let goTimer: number | null = null;
        const setGoPending = (pending: boolean): void => {
            goPending = pending;
            setSettingsGoPrefix(pending);
            if (goTimer !== null) globalThis.clearTimeout(goTimer);
            goTimer = pending
                ? globalThis.setTimeout(() => {
                    goPending = false;
                    setSettingsGoPrefix(false);
                }, 1200)
                : null;
        };
        const focusFirst = requestAnimationFrame(() => {
            settingsPanelRef.current?.querySelector<HTMLElement>(
                "[data-settings-choice]",
            )?.focus();
        });
        const onKeyDown = (event: KeyboardEvent): void => {
            if ((event.key !== "Escape" && event.defaultPrevented) || modalHandlerShouldSkip(event, settingsPanelRef.current, { allowEditable: true })) return;
            const target = event.target;
            if (isSettingsEditableTarget(target)) {
                if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    target.blur();
                    const returnTarget = target.closest<HTMLElement>(
                        "[data-settings-row]",
                    );
                    requestAnimationFrame(() =>
                        (returnTarget ?? settingsPanelRef.current)?.focus({ preventScroll: true }));
                }
                return;
            }
            const key = workspaceCommandKey(event).toLowerCase();
            const panel = settingsPanelRef.current;
            const scrollSurface = panel === null
                ? null
                : closestScrollableSettingsSurface(panel);
            if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && ["d", "u", "f", "b"].includes(key)) {
                if (!scrollSurface) return;
                event.preventDefault();
                event.stopPropagation();
                setGoPending(false);
                const direction = key === "d" || key === "f" ? 1 : -1;
                const distance = scrollSurface.clientHeight * (key === "d" || key === "u" ? 0.5 : 0.92);
                scrollSurface.scrollBy({ top: direction * distance, behavior: "auto" });
                return;
            }
            if (event.metaKey || event.ctrlKey || event.altKey) {
                setGoPending(false);
                return;
            }
            if (event.repeat && key === "g") {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (goPending) {
                event.preventDefault();
                event.stopPropagation();
                const goTop = !event.shiftKey && key === "g";
                setGoPending(false);
                if (goTop) scrollSurface?.scrollTo({ top: 0, behavior: "auto" });
                return;
            }
            if (event.shiftKey && key === "g") {
                if (!scrollSurface) return;
                event.preventDefault();
                event.stopPropagation();
                setGoPending(false);
                scrollSurface.scrollTo({ top: scrollSurface.scrollHeight, behavior: "auto" });
                return;
            }
            if (!event.shiftKey && key === "g") {
                if (!scrollSurface) return;
                event.preventDefault();
                event.stopPropagation();
                setGoPending(true);
                return;
            }
            const directTab = !event.shiftKey
                ? controlCenterTabForShortcut(key)
                : null;
            if (directTab) {
                event.preventDefault();
                event.stopPropagation();
                setGoPending(false);
                changeTab(directTab);
                return;
            }
            if (!event.shiftKey && (key === "[" || key === "]")) {
                event.preventDefault();
                event.stopPropagation();
                setGoPending(false);
                changeTab(adjacentControlCenterTab(tab, key === "]" ? 1 : -1));
                return;
            }
            if (!panel) return;
            if (!desktop && tab !== "settings") return;
            const rows = [...panel.querySelectorAll<HTMLElement>("[data-settings-row]")];
            const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            const activeRow = active?.closest<HTMLElement>("[data-settings-row]");
            const focusChoice = (row: HTMLElement, preferred = 0): void => {
                const choices = [...row.querySelectorAll<HTMLElement>("[data-settings-choice]")];
                const selected = choices.findIndex((choice) => choice.getAttribute("aria-pressed") === "true");
                choices[Math.max(0, Math.min(choices.length - 1, preferred < 0 ? selected : preferred))]?.focus();
            };
            const direct = panel.querySelector<HTMLElement>(`[data-settings-shortcut="${CSS.escape(key)}"]`);
            if (direct && !["h", "j", "k", "l"].includes(key)) {
                event.preventDefault();
                focusChoice(direct, -1);
                return;
            }
            if (!["h", "j", "k", "l"].includes(key)) return;
            event.preventDefault();
            if (desktop && !activeRow) {
                const controls = [...panel.querySelectorAll<HTMLElement>(
                    'button:not(:disabled), [href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]',
                )].filter((control) => control.offsetParent !== null);
                const controlIndex = active ? controls.indexOf(active) : -1;
                const delta = key === "j" || key === "l" ? 1 : -1;
                controls[Math.max(0, Math.min(controls.length - 1, controlIndex + delta))]?.focus();
                return;
            }
            const rowIndex = activeRow ? rows.indexOf(activeRow) : -1;
            if (key === "j" || key === "k") {
                const next = rowIndex < 0
                    ? (key === "j" ? rows[0] : rows.at(-1))
                    : rows[Math.max(0, Math.min(rows.length - 1, rowIndex + (key === "j" ? 1 : -1)))];
                if (next) focusChoice(next, -1);
                return;
            }
            const row = activeRow ?? rows[0];
            if (!row) return;
            const choices = [...row.querySelectorAll<HTMLElement>("[data-settings-choice]")];
            const choiceIndex = active ? choices.indexOf(active) : -1;
            const next = choices[Math.max(0, Math.min(choices.length - 1, choiceIndex + (key === "l" ? 1 : -1)))];
            next?.focus();
        };
        const onFocusIn = (event: FocusEvent): void => {
            if (settingsPanelRef.current?.contains(event.target as Node) && isSettingsEditableTarget(event.target)) setGoPending(false);
        };
        const unsubVim = subscribeInputVimMode(() => setSettingsEditableFocus(Boolean(settingsPanelRef.current?.contains(document.activeElement)) && isSettingsEditableTarget(document.activeElement)));
        globalThis.addEventListener("keydown", onKeyDown, true);
        globalThis.addEventListener("focusin", onFocusIn, true);
        return () => {
            unsubVim();
            cancelAnimationFrame(focusFirst);
            if (goTimer !== null) globalThis.clearTimeout(goTimer);
            globalThis.removeEventListener("keydown", onKeyDown, true);
            globalThis.removeEventListener("focusin", onFocusIn, true);
            setSettingsGoPrefix(false);
            setSettingsEditableFocus(false);
        };
    }, [changeTab, desktop, open, tab]);
    const settingsShortcutsAvailable = !settingsGoPrefix && !settingsEditableFocus;
    return (
        <Sheet
            open={open}
            onClose={onClose}
            forceSheet={useSheetSurface}
            wide
            cover
            portal
            hideMobileTitle={!desktop}
            desktopMaxWidth={1440}
            mobileDismiss={desktop ? "footer" : "none"}
            actions={!desktop
                ? (
                    <MobileSettingsNavigation section={mobileSettingsSection}
                        onBack={(): void => changeMobileSettingsSection(null)} onClose={onClose} />
                )
                : undefined}
        >
            <GlobalStyles styles={controlCenterViewTransitionStyles} />
            {/* The control center runs the modal grammar itself: digits and
                [ ] for sections, J/K rows, H/L choices (FOCUS.md "Modals"). */}
            {desktop && <Box component="span" hidden data-desktop-modal-keys="own" />}
            {/* Touch is one mutually exclusive accordion list. Desktop keeps
                native tabs so Machines / Info / Logs remain first-class. */}
            {desktop && (
            <Box
                sx={{
                    position: "sticky",
                    top: -1,
                    zIndex: 4,
                    // On the sheet surface this band really does sit over the
                    // scrolling panel, so it keeps a fill. Frosted rather than
                    // opaque: an opaque `background.paper` printed a lighter
                    // seam across the translucent Desktop modal material. Same
                    // material as the shortcut bar closing the other end.
                    bgcolor: (theme) => alpha(theme.palette.background.paper, 0.94),
                    backdropFilter: "blur(16px)",
                    pt: 0,
                    pb: 0,
                    borderRadius: 0,
                    borderBottom: 0,
                    borderColor: "divider",
                }}
            >
            <Box
                sx={{
                    display: "flex",
                    alignItems: "center",
                    mt: 0.25,
                    mb: 1,
                    py: 0.5,
                    width: "100%",
                }}
            >
                <Box sx={{ flex: 1 }}>
                    <Typography variant="h6" fontWeight={780}>Cowboy control center</Typography>
                    <Typography variant="caption" color="text.secondary">Preferences, runtime information, and automation history</Typography>
                </Box>
                <Box
                    sx={{
                        flex: 1,
                        display: "flex",
                        justifyContent: "flex-end",
                        visibility: useSheetSurface ? "hidden" : "visible",
                        pointerEvents: useSheetSurface ? "none" : "auto",
                    }}
                >
                    <Box sx={{ position: "relative", display: "inline-flex" }}>
                        <IconButton aria-label="close settings" onClick={onClose} sx={{ width: 36, height: 36 }}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                        <Kbd
                            keys="Esc"
                            floating
                            availability={settingsShortcutsAvailable ? "available" : "inactive"}
                        />
                    </Box>
                </Box>
            </Box>
            {desktop && (
                <SegmentedTabs
                    value={tab}
                    onChange={changeTab}
                    aria-label="Control center sections"
                    sx={{ px: 1, py: 0.75, borderBottom: 1, borderColor: "divider", boxSizing: "border-box" }}
                    options={CONTROL_CENTER_TABS.map(({ value, label, shortcut }) => ({
                        value,
                        id: `control-center-tab-${value}`,
                        controls: `control-center-panel-${value}`,
                        keyShortcuts: shortcut,
                        ariaLabel: label,
                        label: (
                            <Stack component="span" direction="row" spacing={0.75} alignItems="center" justifyContent="center">
                                <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>{label}</Box>
                                <Kbd
                                    keys={shortcut}
                                    availability={settingsShortcutsAvailable ? "available" : "inactive"}
                                />
                            </Stack>
                        ),
                    }))}
                />
            )}
            </Box>
            )}
            {desktop ? (
                <Box
                    ref={settingsPanelRef}
                    data-desktop-settings-workbench
                    data-control-center-tab={tab}
                    role="tabpanel"
                    id={`control-center-panel-${tab}`}
                    aria-labelledby={`control-center-tab-${tab}`}
                    aria-busy={!tabPanelVisible}
                    tabIndex={-1}
                    onFocusCapture={(event): void => {
                        setSettingsEditableFocus(isSettingsEditableTarget(event.target));
                    }}
                    onBlurCapture={(): void => {
                        requestAnimationFrame(() => {
                            const panel = settingsPanelRef.current;
                            setSettingsEditableFocus(
                                panel !== null && panel.contains(document.activeElement) &&
                                isSettingsEditableTarget(document.activeElement),
                            );
                        });
                    }}
                    sx={{
                        flex: 1,
                        minHeight: 0,
                        overflowY: "auto",
                        pt: 1.5,
                        pr: 0.75,
                        pb: 2,
                    }}
                >
                    <Box
                        key={renderedTab}
                        data-control-center-panel-content
                        data-control-center-rendered-tab={renderedTab}
                        sx={controlCenterPanelMotionSx(tabPanelVisible)}
                    >
                        {renderedTab === "settings" ? (
                            <Stack spacing={2}>
                                <DesktopSettingsSectionTabs
                                    value={section}
                                    onChange={setSection}
                                />
                                {section === "code"
                                    ? <ReviewSettingsContent />
                                    : (
                                        <DesktopSettingsContent
                                            themeMode={themeMode}
                                            onSetThemeMode={onSetThemeMode}
                                            shortcutsAvailable={settingsShortcutsAvailable}
                                        />
                                    )}
                            </Stack>
                        ) : renderedTab === "notifications" ? <NotificationSettingsContent /> : renderedTab === "providers" ? <ProvidersContent providerIntent={initialProviderIntent} /> : renderedTab === "machines" ? <MachinesContent /> : renderedTab === "account" ? <DesktopAccountTabContent /> : renderedTab === "info" ? (
                            <InfoContent desktop />
                        ) : <UsageLogs />}
                    </Box>
                <ScrollEdges /></Box>
            ) : !tabPanelVisible ? null : renderedTab === "notifications" ? <NotificationSettingsContent /> : renderedTab === "providers" ? <ProvidersContent providerIntent={initialProviderIntent} /> : renderedTab === "machines" ? <MachinesContent /> : renderedTab === "info" ? <InfoContent /> : renderedTab === "logs" ? <UsageLogs /> : (
            <Stack
                key={mobileSettingsSection ?? "index"}
                ref={settingsListRef}
                data-settings-list="true"
                data-mobile-settings-level={mobileSettingsSection === null ? "index" : "detail"}
                spacing={0}
                sx={{
                    animation: "mobile-settings-route-enter 140ms cubic-bezier(0.2, 0.8, 0.2, 1) both",
                    willChange: "transform, opacity",
                    "@keyframes mobile-settings-route-enter": {
                        from: {
                            opacity: 0,
                            transform: mobileSettingsSection === null
                                ? "translate3d(-8px, 0, 0)"
                                : "translate3d(8px, 0, 0)",
                        },
                        to: { opacity: 1, transform: "translate3d(0, 0, 0)" },
                    },
                    "@media (prefers-reduced-motion: reduce)": {
                        animation: "none",
                    },
                }}
            >
                <MobileSettingsRoute
                    id="appearance"
                    title="Appearance"
                    description="Theme, app icon, and reading font"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                <Stack spacing={2}>
                <AppIconSettings />
                <ClientUpdateSettings />
                <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    spacing={2}
                >
                    <Stack>
                        <Typography variant="body2">Theme</Typography>
                        <Typography variant="caption" color="text.secondary">
                            Follow the system or pin a palette
                        </Typography>
                    </Stack>
                    <Select
                        size="small"
                        value={themeMode}
                        onChange={(event): void =>
                            onSetThemeMode(event.target.value as ThemeMode)}
                        sx={{ minWidth: 104 }}
                    >
                        {(["system", "light", "dark"] as const).map((mode) => (
                            <MenuItem key={mode} value={mode}>
                                {mode.charAt(0).toUpperCase() + mode.slice(1)}
                            </MenuItem>
                        ))}
                    </Select>
                </Stack>

                {/* Reading comfort — scales only the transcript message content
                    and its side gutter (chrome stays put). Dropdowns, not a
                    slider: they tap cleanly on touch (see readingSettings). */}
                    {/* Font family — collapsible. Collapsed shows the current
                        face previewed in itself (so the selection is always
                        visible without the 7-card list filling the screen);
                        expanding drops the full picker, and choosing a face
                        auto-collapses. Each card previews its own @fontsource
                        woff2 (loaded lazily once selected). */}
                    {fontOpen ? (
                        <Stack spacing={0.75}>
                            {/* Collapse header */}
                            <Box
                                onClick={(): void => setFontOpen(false)}
                                sx={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    cursor: "pointer",
                                    px: 0.5,
                                }}
                            >
                                <Typography variant="body2">
                                    Reading font
                                </Typography>
                                <ExpandLess sx={{ color: "text.secondary" }} />
                            </Box>
                            {FONT_PRESETS.map((preset) => {
                                const selected =
                                    reading.fontVariant === preset.id;
                                return (
                                    <Box
                                        key={preset.id}
                                        onClick={(): void => {
                                            setFontVariant(preset.id);
                                            setFontOpen(false);
                                        }}
                                        sx={fontCardSx(selected)}
                                    >
                                        <Box sx={{ minWidth: 0 }}>
                                            <Typography
                                                sx={{
                                                    fontFamily: preset.stack,
                                                    fontSize: "1.05rem",
                                                    lineHeight: 1.3,
                                                }}
                                                noWrap
                                            >
                                                {preset.label} · 阅读 Aa
                                            </Typography>
                                            <Typography
                                                variant="caption"
                                                color="text.secondary"
                                                noWrap
                                            >
                                                {preset.note}
                                            </Typography>
                                        </Box>
                                        {selected && (
                                            <CheckIcon
                                                fontSize="medium"
                                                color="primary"
                                            />
                                        )}
                                    </Box>
                                );
                            })}
                        </Stack>
                    ) : (
                        // Collapsed summary — the current face, tap to change.
                        <Box
                            onClick={(): void => setFontOpen(true)}
                            aria-label="Change reading font"
                            sx={fontCardSx(false)}
                        >
                            <Box sx={{ minWidth: 0 }}>
                                <Typography
                                    variant="caption"
                                    color="text.secondary"
                                >
                                    Reading font
                                </Typography>
                                <Typography
                                    sx={{
                                        fontFamily: selectedFont.stack,
                                        fontSize: "1.05rem",
                                        lineHeight: 1.3,
                                    }}
                                    noWrap
                                >
                                    {selectedFont.label} · 阅读 Aa
                                </Typography>
                            </Box>
                            <ExpandMore sx={{ color: "text.secondary" }} />
                        </Box>
                    )}
                </Stack>
                </MobileSettingsRoute>

                <MobileSettingsRoute
                    id="reading"
                    title="Reading layout"
                    description="Text size, padding, and line spacing"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <Stack spacing={2}>
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={2}
                    >
                        <Stack>
                            <Typography variant="body2">Font size</Typography>
                            <Typography
                                variant="caption"
                                color="text.secondary"
                            >
                                Scales all app text
                            </Typography>
                        </Stack>
                        <Select
                            size="small"
                            value={nearestPreset(
                                reading.fontScale,
                                FONT_SCALE_PRESETS,
                            )}
                            onChange={(e): void =>
                                setFontScale(Number(e.target.value))}
                            sx={{ minWidth: 104 }}
                        >
                            {FONT_SCALE_PRESETS.map((v) => (
                                <MenuItem key={v} value={v}>
                                    {Math.round(v * 100)}%
                                </MenuItem>
                            ))}
                        </Select>
                    </Stack>
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={2}
                    >
                        <Stack>
                            <Typography variant="body2">Padding</Typography>
                            <Typography
                                variant="caption"
                                color="text.secondary"
                            >
                                Side gutter of the transcript + composer
                            </Typography>
                        </Stack>
                        <Select
                            size="small"
                            value={nearestPreset(
                                reading.padding,
                                PADDING_PRESETS,
                            )}
                            onChange={(e): void =>
                                setPadding(Number(e.target.value))}
                            sx={{ minWidth: 104 }}
                        >
                            {PADDING_PRESETS.map((v) => (
                                <MenuItem key={v} value={v}>
                                    {`${v}px`}
                                </MenuItem>
                            ))}
                        </Select>
                    </Stack>
                    <Stack
                        direction="row"
                        alignItems="center"
                        justifyContent="space-between"
                        spacing={2}
                    >
                        <Stack>
                            <Typography variant="body2">Line height</Typography>
                            <Typography
                                variant="caption"
                                color="text.secondary"
                            >
                                Spacing between lines of text
                            </Typography>
                        </Stack>
                        <Select
                            size="small"
                            value={nearestPreset(
                                reading.lineHeight,
                                LINE_HEIGHT_PRESETS,
                            )}
                            onChange={(e): void =>
                                setLineHeight(Number(e.target.value))}
                            sx={{ minWidth: 104 }}
                        >
                            {LINE_HEIGHT_PRESETS.map((v) => (
                                <MenuItem key={v} value={v}>
                                    {v.toFixed(1)}
                                </MenuItem>
                            ))}
                        </Select>
                    </Stack>
                    </Stack>
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="agent"
                    title="Agent behavior"
                    description="Agent tools and composer diagnostics"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <Stack spacing={2}>
                <AgentToolsSettings />
                <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                    spacing={2}
                >
                    <Stack>
                        <Typography variant="body2">
                            Debug mode
                        </Typography>
                        <Typography
                            variant="caption"
                            color="text.secondary"
                        >
                            Send verbose composer input logs so an agent can
                            diagnose caret, IME, and Return on this device
                        </Typography>
                    </Stack>
                    <Switch
                        checked={composerDebug}
                        onChange={(e): void => {
                            setComposerDebugSetting(e.target.checked);
                            reportComposerDebugModeChanged(e.target.checked);
                        }}
                        inputProps={{ "aria-label": "Composer debug mode" }}
                    />
                </Stack>
                    </Stack>
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="code"
                    title="Code & diff"
                    description="Code display and review preferences"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                <Box
                    data-settings-section="code"
                    sx={{ scrollMarginTop: 16 }}
                >
                    <ReviewSettingsContent />
                </Box>
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="notifications"
                    title="Notifications"
                    description="Apple alerts, privacy, sound, and vibration"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <NotificationSettingsContent embedded />
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="providers"
                    title="Accounts & sign-in"
                    description="Provider authentication and accounts"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <ProvidersContent
                        embedded
                        providerIntent={initialProviderIntent}
                    />
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="machines"
                    title="Machines"
                    description="Connected runtimes and component updates"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <MachinesContent embedded />
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="info"
                    title="About"
                    description="Cowboy information and diagnostics"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <InfoContent />
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="logs"
                    title="Logs"
                    description="Usage and diagnostic history"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <UsageLogs dense />
                </MobileSettingsRoute>
                <MobileSettingsRoute
                    id="account"
                    title="Account"
                    description="Product login, Passkeys, clients, and sign out"
                    activeSection={mobileSettingsSection}
                    onChange={changeMobileSettingsSection}
                >
                    <Stack data-mobile-account-sections spacing={2}>
                        <ProductSessionCapacityPanel />
                        <ProductAccountSecurity />
                        <ProductDevicesPanel hideWhenEmpty />
                        <ProductAccountMenu />
                    </Stack>
                </MobileSettingsRoute>
            </Stack>
            )}
            {desktop && (
                <Box sx={{ flex: "0 0 auto", mx: -3 }}>
                    <DesktopShortcutBar
                            groups={[
                                {
                                    label: "Navigate",
                                    slots: tab === "settings" ? [
                                        { shortcut: "J/K", label: "Field", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                        { shortcut: "H/L", label: "Choice", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                        { shortcut: ENTER_LABEL, label: "Apply", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                    ] : [
                                        { shortcut: "H/K", label: "Previous", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                        { shortcut: "J/L", label: "Next", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                        { shortcut: ENTER_LABEL, label: "Activate", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                    ],
                                },
                                {
                                    label: "Page",
                                    slots: [
                                        { shortcut: "Ctrl+D/U", label: "Half", availability: settingsEditableFocus ? "inactive" : "available" },
                                        { shortcut: "Ctrl+F/B", label: "Full", availability: settingsEditableFocus ? "inactive" : "available" },
                                        {
                                            shortcut: "G",
                                            label: "Go",
                                            availability: sequentialShortcutAvailability({
                                                scopeAvailable: !settingsEditableFocus,
                                                armed: settingsGoPrefix,
                                                prefix: true,
                                            }),
                                        },
                                        {
                                            shortcut: "G",
                                            label: "Top",
                                            availability: sequentialShortcutAvailability({
                                                scopeAvailable: !settingsEditableFocus,
                                                armed: settingsGoPrefix,
                                                prefix: false,
                                            }),
                                        },
                                        { shortcut: "Shift+G", label: "Bottom", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                    ],
                                },
                                {
                                    label: "Jump",
                                    slots: ([
                                            ["T", "Theme"], ["F", "Reading font"],
                                            ["Z", "Font size"], ["P", "Padding"],
                                            ["R", "Line height"], ["M", "Vim"],
                                        ] as const).map(([shortcut, title]) => ({
                                            shortcut,
                                            title,
                                            availability: settingsShortcutsAvailable && tab === "settings" ? "available" as const : "inactive" as const,
                                        })),
                                },
                                {
                                    label: "Tabs",
                                    slots: [
                                        ...CONTROL_CENTER_TABS.map(({ shortcut, label }) => ({
                                            shortcut,
                                            label,
                                            availability: settingsShortcutsAvailable ? "available" as const : "inactive" as const,
                                        })),
                                        { shortcut: "[/]", label: "Cycle", availability: settingsShortcutsAvailable ? "available" : "inactive" },
                                        {
                                            shortcut: "Esc",
                                            label: settingsGoPrefix
                                                ? "Cancel prefix"
                                                : settingsEditableFocus
                                                ? "Leave field"
                                                : "Close",
                                        },
                                    ],
                                },
                            ]}
                    />
                </Box>
            )}
        </Sheet>
    );
}
