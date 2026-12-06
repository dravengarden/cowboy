import React, { useLayoutEffect } from "react";
import { __definePreview as definePreview } from "@storybook/react";
import addonA11y from "@storybook/addon-a11y";
import addonDocs from "@storybook/addon-docs";
import addonAppleDevice from "@columbus/storybook-addon-apple-device";
import { getReviewDevice, isReviewMode } from "@columbus/storybook-addon-apple-device/review";
import { Box, CssBaseline, GlobalStyles, ThemeProvider } from "@mui/material";
import { CowboyThemeProvider } from "@cowboy/web/components";
import { DEFAULT_FONT_ID, FONT_PRESETS, getFontPreset } from "@cowboy/web/fonts";
import {
  FONT_SCALE_DEFAULT,
  FONT_SCALE_PRESETS,
  LINE_HEIGHT_DEFAULT,
  LINE_HEIGHT_PRESETS,
  PADDING_DEFAULT,
  PADDING_PRESETS,
  setFontScale,
  setFontVariant,
  setLineHeight,
  setPadding,
  useGlobalFontScale,
  useReadingFontFaces,
} from "@cowboy/web/readingSettings";
import { ServicesProvider } from "@cowboy/web/services";
import { SurfaceScope, type SurfaceProfile } from "@cowboy/web/surface/SurfaceProfile";
import {
  CURATED_ACCENT_THEMES,
  DEFAULT_ACCENT_THEME_ID,
  buildUnifiedScrollbarStyles,
  useUiTokens,
} from "@cowboy/web/ui";
import { useThemeMode } from "@cowboy/web/theme";
import { installStorybookRuntime } from "../src/runtime/storybookRuntime";

installStorybookRuntime();

const MOBILE_SURFACE: SurfaceProfile = {
  kind: "mobile",
  input: "touch",
  touchCapable: true,
  finePointer: false,
  hover: false,
};

const TABLET_SURFACE: SurfaceProfile = {
  kind: "tablet",
  input: "touch",
  touchCapable: true,
  finePointer: false,
  hover: false,
};

const DESKTOP_SURFACE: SurfaceProfile = {
  kind: "desktop",
  input: "keyboard-pointer",
  touchCapable: false,
  finePointer: true,
  hover: true,
};

const FIXED_STORY_CLOCK = {
  now: () => Date.UTC(2026, 11, 1, 13, 30, 0),
};

function CowboyReadingSettingsBridge({
  fontScale,
  fontVariant,
  padding,
  lineHeight,
  surfaceKind,
  children,
}: {
  fontScale: number;
  fontVariant: string;
  padding: number;
  lineHeight: number;
  surfaceKind: SurfaceProfile["kind"];
  children: React.ReactNode;
}) {
  useLayoutEffect(() => {
    const root = globalThis.document?.documentElement;
    if (!root) return;

    // Sync into Cowboy's real readingSettings stores so useReadingSettings() consumers stay exact.
    setFontScale(fontScale);
    setFontVariant(fontVariant);
    setPadding(padding);
    setLineHeight(lineHeight);

    const preset = getFontPreset(fontVariant);
    root.dataset.appOwnsFontScale = "true";
    // Compose Cowboy's global root scale multiplicatively with iOS Dynamic Type scale.
    root.style.fontSize = `calc(${String(fontScale * 100)}% * var(--apple-dynamic-type-scale, 1))`;
    root.style.setProperty("--cowboy-font-scale", String(fontScale));
    root.style.setProperty(
      "--cowboy-desktop-size-unit",
      surfaceKind === "desktop" ? "1rem" : "16px",
    );
    root.style.setProperty("--cowboy-reading-padding", `${String(padding)}px`);
    root.style.setProperty("--cowboy-reading-line-height", String(lineHeight));
    root.style.setProperty("--cowboy-reading-font", preset.stack);
    void preset.load();

    return () => {
      delete root.dataset.appOwnsFontScale;
    };
  }, [fontScale, fontVariant, padding, lineHeight, surfaceKind]);

  return <>{children}</>;
}

function UnifiedScrollbarBridge(): React.JSX.Element {
  const tokens = useUiTokens();
  return <GlobalStyles styles={buildUnifiedScrollbarStyles(tokens)} />;
}

/**
 * Storybook Review mode: the app's persisted Settings own theme, font, scale,
 * padding and line height (the toolbar globals are not bridged), and the
 * emulated review device owns the surface.
 */
const REVIEW_MODE = isReviewMode();

function reviewSurfaceProfile(): SurfaceProfile {
  const surface =
    getReviewDevice()?.surface ??
    globalThis.document?.documentElement.getAttribute("data-sbr-surface");
  if (surface === "mobile") return MOBILE_SURFACE;
  if (surface === "tablet") return TABLET_SURFACE;
  return DESKTOP_SURFACE;
}

function ReviewAppSettings({
  surfaceKind,
  children,
}: {
  surfaceKind: SurfaceProfile["kind"];
  children: React.ReactNode;
}) {
  // Same theme source as the production root (web/src/main.tsx).
  const { theme } = useThemeMode();
  // Same root font scale, line height and reading font as the production root
  // (useAppLayoutHooks). Drafts do not mount the app, so without this the root
  // stays at the browser's 16px and every rem-sized surface renders at 154%.
  useReadingFontFaces();
  useGlobalFontScale();
  useLayoutEffect(() => {
    // Surface geometry, not a Setting: mirrors SurfaceProvider.
    globalThis.document?.documentElement.style.setProperty(
      "--cowboy-desktop-size-unit",
      surfaceKind === "desktop" ? "1rem" : "16px",
    );
  }, [surfaceKind]);
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline enableColorScheme />
      {children}
    </ThemeProvider>
  );
}

function storyStage(Story: () => React.ReactNode): React.ReactElement {
  return (
    <Box
      data-cowboy-storybook-stage="true"
      sx={{
        minHeight: "100%",
        width: "100%",
        bgcolor: "background.default",
        color: "text.primary",
        boxSizing: "border-box",
      }}
    >
      <Story />
    </Box>
  );
}

const preview = definePreview({
  addons: [addonDocs(), addonA11y(), addonAppleDevice()],
  globalTypes: {
    cowboyFontScale: {
      name: "Scale",
      description: "Cowboy global font scale (applies at <html> and --cowboy-font-scale; default 65%)",
      toolbar: {
        icon: "zoom",
        dynamicTitle: true,
        items: FONT_SCALE_PRESETS.map((scale) => {
          const pct = Math.round(scale * 100);
          return {
            value: String(scale),
            title: scale === FONT_SCALE_DEFAULT ? `${pct}% (Default)` : `${pct}%`,
          };
        }),
      },
    },
    cowboyFontVariant: {
      name: "Font",
      description: "Cowboy reading font family (--cowboy-reading-font; default Source Serif 4)",
      toolbar: {
        icon: "paragraph",
        dynamicTitle: true,
        items: FONT_PRESETS.map((preset) => ({
          value: preset.id,
          title:
            preset.id === DEFAULT_FONT_ID
              ? `${preset.label} (Default)`
              : `${preset.label} · ${preset.note}`,
        })),
      },
    },
    cowboyPadding: {
      name: "Padding",
      description: "Cowboy transcript & composer side gutter (--cowboy-reading-padding; default 8px)",
      toolbar: {
        icon: "ruler",
        dynamicTitle: true,
        items: PADDING_PRESETS.map((px) => ({
          value: String(px),
          title: px === PADDING_DEFAULT ? `${px}px (Default)` : `${px}px`,
        })),
      },
    },
    cowboyLineHeight: {
      name: "Leading",
      description: "Cowboy reading line-height (--cowboy-reading-line-height; default 1.6)",
      toolbar: {
        icon: "listunordered",
        dynamicTitle: true,
        items: LINE_HEIGHT_PRESETS.map((lh) => ({
          value: String(lh),
          title: lh === LINE_HEIGHT_DEFAULT ? `LH ${lh} (Default)` : `LH ${lh}`,
        })),
      },
    },
    cowboyAppearance: {
      name: "Theme",
      description: "Cowboy curated accent colorway (12 community-benchmarked Curlseal presets; neutral surfaces & status colors stay invariant)",
      toolbar: {
        icon: "paintbrush",
        dynamicTitle: true,
        items: CURATED_ACCENT_THEMES.map((preset) => ({
          value: preset.id,
          title: preset.isDefault ? `${preset.name} (Default)` : preset.name,
        })),
      },
    },
  },
  initialGlobals: {
    cowboyFontScale: String(FONT_SCALE_DEFAULT),
    cowboyFontVariant: DEFAULT_FONT_ID,
    cowboyPadding: String(PADDING_DEFAULT),
    cowboyLineHeight: String(LINE_HEIGHT_DEFAULT),
    cowboyAppearance: DEFAULT_ACCENT_THEME_ID,
  },
  parameters: {
    layout: "fullscreen",
    options: {
      storySort: {
        order: ["Drafts", "App", "Foundations", "Product", "Cowboy", "Provider"],
      },
    },
    controls: {
      expanded: true,
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    a11y: {
      test: "todo",
    },
  },
  decorators: [
    (Story, context) => {
      if (REVIEW_MODE) {
        const profile = reviewSurfaceProfile();
        return (
          <SurfaceScope profile={profile}>
            <ServicesProvider services={{ clock: FIXED_STORY_CLOCK }}>
              <ReviewAppSettings surfaceKind={profile.kind}>
                <UnifiedScrollbarBridge />
                {storyStage(Story)}
              </ReviewAppSettings>
            </ServicesProvider>
          </SurfaceScope>
        );
      }
      const mode = context.globals.appleDeviceAppearance === "light" ? "light" : "dark";
      const appearance =
        typeof context.globals.cowboyAppearance === "string"
          ? context.globals.cowboyAppearance
          : "curlseal-026";
      const parsedScale = Number(context.globals.cowboyFontScale);
      const fontScale =
        Number.isFinite(parsedScale) && parsedScale >= 0.5 && parsedScale <= 2
          ? parsedScale
          : FONT_SCALE_DEFAULT;
      const fontVariant =
        typeof context.globals.cowboyFontVariant === "string"
          ? context.globals.cowboyFontVariant
          : DEFAULT_FONT_ID;
      const parsedPadding = Number(context.globals.cowboyPadding);
      const padding =
        Number.isFinite(parsedPadding) && parsedPadding >= 0 && parsedPadding <= 96
          ? parsedPadding
          : PADDING_DEFAULT;
      const parsedLineHeight = Number(context.globals.cowboyLineHeight);
      const lineHeight =
        Number.isFinite(parsedLineHeight) && parsedLineHeight >= 1 && parsedLineHeight <= 2.5
          ? parsedLineHeight
          : LINE_HEIGHT_DEFAULT;

      const viewportValue = (context.globals.viewport as { value?: string } | undefined)?.value;
      const surfaceProfile: SurfaceProfile =
        typeof viewportValue === "string" && viewportValue.startsWith("iphone")
          ? MOBILE_SURFACE
          : typeof viewportValue === "string" && viewportValue.startsWith("ipad")
            ? TABLET_SURFACE
            : DESKTOP_SURFACE;
      const baseFontSize = surfaceProfile.kind === "desktop" ? 13 : 16;

      return (
        <SurfaceScope profile={surfaceProfile}>
          <CowboyReadingSettingsBridge
            fontScale={fontScale}
            fontVariant={fontVariant}
            padding={padding}
            lineHeight={lineHeight}
            surfaceKind={surfaceProfile.kind}
          >
            <ServicesProvider services={{ clock: FIXED_STORY_CLOCK }}>
              <CowboyThemeProvider
                mode={mode}
                appearance={appearance}
                baseFontSize={baseFontSize}
              >
                <UnifiedScrollbarBridge />
                {storyStage(Story)}
              </CowboyThemeProvider>
            </ServicesProvider>
          </CowboyReadingSettingsBridge>
        </SurfaceScope>
      );
    },
  ],
});

// Expose globalTypes and initialGlobals at module top level so Storybook 11's
// composeConfigs registers all Cowboy reading-settings & Curlseal toolbar menus.
export const { globalTypes, initialGlobals } = preview.composed;

export default preview;
