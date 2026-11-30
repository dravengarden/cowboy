import { desktopSize } from "./surface/desktopSize";
import { loadingProgress, loadingProgressKeyframes } from "./loadingProgress";
import { thoughtLensGlobals } from "./thoughtSurface";
// cowboy's MUI theme. The dark/light/system *selection* is shared (app-shell
// SDK's useThemeMode — persistence + OS resolution); this file only builds the
// theme object and the status-bar colour from the resolved mode.
//
// Curated styles change primary and secondary only. Surfaces and semantic
// error/warning/success/info colors stay shared within each light/dark mode.

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { alpha, createTheme, type Theme } from "@mui/material";
import { currentAppIcon, DEFAULT_APP_ICON, subscribeAppIcon } from "./appIcons";
import { appearancePalette } from "./appearanceThemes";

import {
  type ThemeChoice,
  useThemeMode as useSharedThemeMode,
} from "@cowboy/app-shell";
import {
  COARSE_POINTER_ROOT_CLASS,
  prefersCoarsePointer,
  syncCoarsePointerRootClass,
} from "./platform";
import { browserTooltipListenerPolicy } from "./tooltipPolicy";
import { migrateThemeDefaultToSystem } from "./themeDefault";
import { rememberBootTheme } from "./bootSnapshot";

// cowboy's selection surface (Settings dialog, theme toggle) speaks the same
// system/light/dark vocabulary as the shared hook.
export type Mode = ThemeChoice;

// Opaque by design: translucent focus colors look different over Composer
// paper and Draft `action.selected` even when their alpha is identical.
export function desktopFocusBoundary(theme: Theme): string {
  const weight = theme.palette.mode === "dark" ? 44 : 38;
  return `color-mix(in srgb, ${theme.palette.primary.main} ${
    String(weight)
  }%, ${theme.palette.background.default})`;
}

// One quiet fill for every Desktop workspace target. The boundary carries the
// focus information; this tint only groups the active surface, so it stays
// deliberately subtle even on the full-height Composer canvas.
export function desktopFocusFill(theme: Theme): string {
  return alpha(
    theme.palette.primary.main,
    theme.palette.mode === "dark" ? 0.075 : 0.045,
  );
}

// Keep the iOS standalone status bar in lockstep with the navbar surface. The
// AppBar is pinned to the selected style's `background.default`, so the
// theme-color meta uses the SAME value: status bar →
// navbar read as one surface (status-bar-style="default" lets iOS tint the bar
// + auto-contrast its glyphs). Must stay in sync with the palette's
// background.default below.
//
// REPLACE the <meta> node rather than mutate its `content`: an iOS standalone
// PWA latches the status-bar colour from the theme-color meta and routinely
// IGNORES a later `setAttribute` on the same node, so a live dark→light switch
// left the status bar stuck on the load-time (dark) colour. Removing the node
// and appending a fresh one forces iOS to re-read it. Harmless elsewhere —
// every other browser honours either path.
function applyThemeColor(color: string): void {
  const doc = globalThis.document;
  if (!doc) return;
  for (const m of doc.querySelectorAll('meta[name="theme-color"]')) m.remove();
  const meta = doc.createElement("meta");
  meta.setAttribute("name", "theme-color");
  meta.setAttribute("content", color);
  doc.head.appendChild(meta);
  // iOS paints the unlaid-out strip under a rising keyboard from the
  // document background. Keep it on the app surface so that frame is
  // not a black/white flash.
  doc.documentElement.style.backgroundColor = color;
  if (doc.body) doc.body.style.backgroundColor = color;
}

// Native desktop UIs size their system font per-OS: macOS renders SF at ~13px,
// Windows/Linux UIs sit a touch larger. The web default of 16px is a *document
// reading* size and looks oversized for an app chrome on macOS (the reference
// being native apps like Zed) — so pick the platform's native UI size and the
// panel reads like a native app, not a web page. Touch (iOS/iPad) stays at 16:
// it's the right reading size for a phone, and < 16px on inputs triggers iOS's
// focus auto-zoom. Computed once at module load — platform doesn't change mid-
// session — and the `system-ui` font stack already matches each OS's UI face.
function osBaseFontSize(): number {
  const nav = globalThis.navigator as
    | (Navigator & { userAgentData?: { platform?: string } })
    | undefined;
  if (globalThis.matchMedia?.("(pointer: coarse)").matches) return 16;
  const ua = nav?.userAgent ?? "";
  const platform = nav?.userAgentData?.platform ?? nav?.platform ?? "";
  if (/mac/i.test(platform) || /Macintosh/i.test(ua)) return 13;
  if (/win/i.test(platform) || /Windows/i.test(ua)) return 14;
  return 14; // Linux / other — GTK/Qt UIs sit around 14–15px
}

const OS_BASE_FONT_SIZE = osBaseFontSize();

/** MUI `shape.borderRadius`; design/foundation mirrors it as `semantic.radius.md`. */
export const THEME_SHAPE_RADIUS_PX = 10;
syncCoarsePointerRootClass();

export interface ThemeControls {
  theme: Theme;
  mode: Mode;
  setMode: (m: Mode) => void;
  /** Cycle system → light → dark → system. Kept for the legacy single-button
   *  call site; new code should use `setMode` directly. */
  cycle: () => void;
}

export function useThemeMode(): ThemeControls {
  migrateThemeDefaultToSystem();
  const { choice, resolved, setChoice, cycle } = useSharedThemeMode("cowboy");
  const dark = resolved === "dark";
  const icon = useSyncExternalStore(
    subscribeAppIcon,
    currentAppIcon,
    () => DEFAULT_APP_ICON,
  );
  const palette = useMemo(() => appearancePalette(icon, dark), [icon, dark]);
  useEffect(() => {
    syncCoarsePointerRootClass();
    applyThemeColor(palette.background.default);
    // The static boot shell paints before any of this exists, so it reads the
    // colours from here (docs/offline-first-sync.md §Boot presentation).
    rememberBootTheme({
      bg: palette.background.default,
      ink: palette.text.secondary,
      paper: alpha(palette.text.secondary, 0.07),
      line: alpha(palette.text.secondary, 0.16),
    });
    // An iOS standalone PWA latches the status-bar colour and IGNORES later
    // updates across a background→resume: leave the app in dark, switch away,
    // come back, and the bar is stuck on a stale (light) colour over a dark app
    // (the reported "top doesn't match the theme" bug). Re-assert whenever we
    // become visible again and on bfcache restore, so the bar always re-reads
    // the current mode. (Mirrors liveview's useTheme.)
    const reassert = (): void => applyThemeColor(palette.background.default);
    const onVisible = (): void => {
      if (globalThis.document?.visibilityState === "visible") reassert();
    };
    globalThis.addEventListener("visibilitychange", onVisible);
    globalThis.addEventListener("pageshow", reassert);
    return () => {
      globalThis.removeEventListener("visibilitychange", onVisible);
      globalThis.removeEventListener("pageshow", reassert);
    };
  }, [palette.background.default, palette.text.secondary]);

  const theme = useMemo(
    () =>
      createTheme({
        typography: {
          // Use the OS UI font + the OS default body size (16px), not MUI's
          // bundled-Roboto default. Roboto isn't shipped here, so the default
          // silently fell back to Helvetica/Arial — visibly NOT the system font,
          // and a font-swap flash against index.html's `-apple-system` splash.
          // This stack matches the splash and cmTheme.ts so mount is seamless.
          // Base size follows the OS's native UI size (osBaseFontSize) instead of
          // the one-size-fits-all 16px, which read oversized as app chrome on
          // macOS. MUI's base coefficient defaults to 14.
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif',
          fontSize: OS_BASE_FONT_SIZE,
        },
        components: {
          MuiCircularProgress: loadingProgress,
          // iOS Safari and the WKWebView shell both paint the UA tap wash on
          // the element under the finger. Opening Session settings mounts the
          // sheet dismiss under that same point, so the wash lands on the
          // bottom chrome / close island and stays there. Kill it at the
          // document root before any control can inherit the default grey.
          MuiCssBaseline: {
            styleOverrides: {
              ...loadingProgressKeyframes, ...thoughtLensGlobals,
              html: { WebkitTapHighlightColor: "transparent" },
              body: { WebkitTapHighlightColor: "transparent" },
              "#root": { WebkitTapHighlightColor: "transparent" },
              // A native <button> takes the browser's fixed 13.33px, which
              // ignores the global font size: text and `em` glyphs in raw
              // ButtonBase controls stayed one size at every scale. Same size
              // at 100%, scaled with the root font on both surfaces. This must be
              // a zero-specificity element default: nested under ButtonBase's
              // class (`.css-x:where(button)`) it kept class specificity and,
              // emitted after the base rule, beat every Button, IconButton and
              // `sx` font size (e.g. the Mobile sync pill stayed 13.33px).
              ":where(button)": { fontSize: `${(40 / 3) / 16}rem` },
            },
          },
          // Session-sheet dismiss is a ButtonBase, not an IconButton. Clear a
          // leftover hover/focus latch on unfilled controls, but retain the
          // semantic fill of contained actions and selected views (aria-selected
          // or MUI's .Mui-selected, e.g. the current Session row). iOS keeps
          // :hover after a tap, and this selector outranks MUI's own
          // .Mui-selected:hover, so without the exclusion the current row lost
          // its highlight; transparent + contrastText paints contained buttons
          // as blank bars.
          // Desktop menus move by keyboard (FOCUS.md "Menus"). MUI paints its
          // own focus-visible class only for keys it observed; a row focused by
          // a captured Vim key or a scoped picker command must still show the
          // cursor. Fine pointers only: touch keeps no latched fill.
          // A menu (every Menu/Select is a Popover) is opened by the user on
          // top of whatever is showing. MUI ranks snackbars above modals, so an
          // undo or error notice still on screen covered the lower rows of a
          // freshly opened session menu. Lift popovers just above snackbars;
          // dialogs and sheets keep the default modal layer under the notice.
          MuiPopover: {
            defaultProps: prefersCoarsePointer() ? {} : { disableScrollLock: true },
            styleOverrides: { root: ({ theme }) => ({ zIndex: theme.zIndex.snackbar + 1 }) },
          },
          MuiMenuItem: {
            styleOverrides: {
              root: ({ theme }) => ({
                "@media (hover: hover) and (pointer: fine)": {
                  "&:focus-visible": {
                    backgroundColor: theme.palette.action.focus,
                  },
                },
              }),
            },
          },
          MuiButtonBase: {
            defaultProps: {
              disableRipple: prefersCoarsePointer(),
              disableTouchRipple: prefersCoarsePointer(),
            },
            styleOverrides: {
              root: {
                WebkitTapHighlightColor: "transparent",
                [`html.${COARSE_POINTER_ROOT_CLASS} &`]: {
                  "&:not(.MuiButton-contained):not([aria-selected='true']):not([aria-pressed='true']):not(.Mui-selected):hover, &:not(.MuiButton-contained):not([aria-selected='true']):not([aria-pressed='true']):not(.Mui-selected).Mui-focusVisible":
                    {
                      backgroundColor: "transparent",
                    },
                },
                "@media (hover: none), (pointer: coarse), (any-pointer: coarse)":
                  {
                    "&:not(.MuiButton-contained):not([aria-selected='true']):not([aria-pressed='true']):not(.Mui-selected):hover, &:not(.MuiButton-contained):not([aria-selected='true']):not([aria-pressed='true']):not(.Mui-selected).Mui-focusVisible":
                      {
                        backgroundColor: "transparent",
                      },
                  },
              },
            },
          },
          // Touch ergonomics (ui.md §7): on a coarse pointer no interactive
          // control drops below the ~40px tap-target floor, even when size="small"
          // is asked for desktop density — "mobile never small". Desktop keeps it.
          // Unify every icon button to the large session-list TAP TARGET (44px),
          // while the GLYPH stays 1.5rem (MUI "medium") so it scales WITH the
          // reading font like the rest of the UI — a big box, a font-tracking
          // glyph. `1.5rem` also normalises the icons that asked for `small`
          // (1.25rem) up to one size, and the text "/" skills glyph (1.375rem) is
          // tuned to match it. An instance can override size + its own
          // `& .MuiSvgIcon-root` rule via sx (e.g. the compact copy button).
          MuiIconButton: {
            defaultProps: {
              // Overlay dismiss can leave Mui-focusVisible + the color=primary
              // focus ripple latched on the control that was under the finger
              // (Session settings × sits over the composer send/queue button).
              disableFocusRipple: prefersCoarsePointer(),
            },
            styleOverrides: {
              root: {
                width: `max(32px, ${desktopSize(44)})`,
                height: `max(32px, ${desktopSize(44)})`,
                "& .MuiSvgIcon-root": { fontSize: "1.5rem" },
                // WebKit synthesizes hover/focus after a finger tap. A later
                // unscoped MUI v6 color variant sets --IconButton-hoverBg and
                // wins a same-specificity media-query reset; iOS can also flip
                // the primary pointer to `fine`/`hover` after the first tap so
                // `(pointer: coarse)` stops matching. Pin the kill to the
                // document class (snapshotted at load) and beat color=primary
                // with an extra class.
                [`html.${COARSE_POINTER_ROOT_CLASS} &`]: {
                  "--IconButton-hoverBg": "transparent",
                  "&.MuiIconButton-root.MuiIconButton-colorPrimary, &.MuiIconButton-root.MuiIconButton-colorSecondary, &.MuiIconButton-root.MuiIconButton-colorError, &.MuiIconButton-root.MuiIconButton-colorInfo, &.MuiIconButton-root.MuiIconButton-colorSuccess, &.MuiIconButton-root.MuiIconButton-colorWarning":
                    {
                      "--IconButton-hoverBg": "transparent",
                    },
                  "&:hover, &.Mui-focusVisible": {
                    backgroundColor: "transparent",
                  },
                  "&:not(.Mui-selected):active": {
                    backgroundColor: "action.selected",
                  },
                },
                "@media (hover: none), (pointer: coarse), (any-pointer: coarse)":
                  {
                    "--IconButton-hoverBg": "transparent",
                    "&:not(.Mui-selected):hover, &:not(.Mui-selected).Mui-focusVisible":
                      {
                        backgroundColor: "transparent",
                      },
                    "&:not(.Mui-selected):active": {
                      backgroundColor: "action.selected",
                    },
                  },
              },
            },
          },
          // MUI's Button start/end-icon rules use fixed 18px/20px glyphs by
          // default. That breaks Cowboy's global font-size contract: labels grow
          // while their action glyphs stay behind. Own the child size with rem so
          // every ordinary Button icon follows the root scale. The physical tap
          // target remains independently bounded below on touch surfaces.
          MuiButton: {
            styleOverrides: {
              root: {
                "& .MuiButton-startIcon.MuiButton-icon > :nth-of-type(1), & .MuiButton-endIcon.MuiButton-icon > :nth-of-type(1)":
                  {
                    fontSize: "1.25rem",
                  },
              },
              sizeSmall: {
                "& .MuiButton-startIcon.MuiButton-icon > :nth-of-type(1), & .MuiButton-endIcon.MuiButton-icon > :nth-of-type(1)":
                  {
                    fontSize: "1.125rem",
                  },
                "@media (pointer: coarse)": { minHeight: 40 },
              },
            },
          },
          // Alert and Chip glyphs are fixed px in MUI too (Alert 22px, Chip
          // 32/24px with 22/16px delete icons), so a warning or a linked-session
          // chip stayed one size while its text followed the global font size.
          // Same geometry at 100%, rem-scaled with the root.
          MuiAlert: {
            styleOverrides: {
              icon: { fontSize: "1.375rem" },
            },
          },
          MuiChip: {
            styleOverrides: {
              root: {
                height: "2rem",
                borderRadius: "1rem",
                "& .MuiChip-icon": { fontSize: "1.5rem" },
                "& .MuiChip-deleteIcon": { fontSize: "1.375rem" },
              },
              sizeSmall: {
                height: "1.5rem",
                "& .MuiChip-icon": { fontSize: "1.125rem" },
                "& .MuiChip-deleteIcon": { fontSize: "1rem" },
              },
            },
          },
          MuiToggleButton: {
            styleOverrides: {
              sizeSmall: {
                "@media (pointer: coarse)": { minHeight: 40, minWidth: 40 },
              },
            },
          },
          // Tooltips are a DESKTOP-HOVER affordance only. On a touch screen MUI
          // fires them on tap-focus AND long-press, and they LINGER — tapping any
          // icon button focuses it and pops a bubble that's hard to dismiss (the
          // reported stuck "Rename session" tooltip). Disable the focus + touch
          // triggers globally. iOS also synthesizes mouse hover after a tap, so
          // disable the hover listener unless the primary pointer can genuinely
          // hover. Every control carries an `aria-label`, so no information is
          // lost on touch / for assistive tech. Desktop mouse hover stays intact.
          MuiTooltip: {
            defaultProps: browserTooltipListenerPolicy(),
          },
          // (No selected-MenuItem override — the solid primary fill read as heavy;
          // a selected item is marked by its ✓ checkmark + MUI's default subtle
          // `action.selected` tint, which is enough.)
        },
        palette,
        shape: { borderRadius: THEME_SHAPE_RADIUS_PX },
      }),
    [dark, palette],
  );

  return { theme, mode: choice, setMode: setChoice, cycle };
}
