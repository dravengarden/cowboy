import React, { useLayoutEffect } from "react";
import { __definePreview as definePreview } from "@storybook/react";
import addonA11y from "@storybook/addon-a11y";
import addonDocs from "@storybook/addon-docs";
import addonAppleDevice from "@columbus/storybook-addon-apple-device";
import { Box } from "@mui/material";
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
} from "@cowboy/web/readingSettings";
import { ServicesProvider } from "@cowboy/web/services";

const FIXED_STORY_CLOCK = {
  now: () => Date.UTC(2026, 11, 1, 13, 30, 0),
};

function CowboyReadingSettingsBridge({
  fontScale,
  fontVariant,
  padding,
  lineHeight,
  children,
}: {
  fontScale: number;
  fontVariant: string;
  padding: number;
  lineHeight: number;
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
    root.style.setProperty("--cowboy-reading-padding", `${String(padding)}px`);
    root.style.setProperty("--cowboy-reading-line-height", String(lineHeight));
    root.style.setProperty("--cowboy-reading-font", preset.stack);
    void preset.load();

    return () => {
      delete root.dataset.appOwnsFontScale;
    };
  }, [fontScale, fontVariant, padding, lineHeight]);

  return <>{children}</>;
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
      name: "Curlseal",
      description: "Cowboy Curlseal brand colorway (accent only; semantic colors stay invariant)",
      toolbar: {
        icon: "paintbrush",
        dynamicTitle: true,
        items: [
          { value: "curlseal-026", title: "26 · Lilac Flow (Default)" },
          { value: "curlseal-001", title: "01 · Cobalt Flat" },
          { value: "curlseal-008", title: "08 · Forest Flat" },
          { value: "curlseal-016", title: "16 · Amber Flat" },
          { value: "curlseal-033", title: "33 · Tide Flow" },
          { value: "curlseal-042", title: "42 · Ember Flow" },
        ],
      },
    },
  },
  initialGlobals: {
    cowboyFontScale: String(FONT_SCALE_DEFAULT),
    cowboyFontVariant: DEFAULT_FONT_ID,
    cowboyPadding: String(PADDING_DEFAULT),
    cowboyLineHeight: String(LINE_HEIGHT_DEFAULT),
    cowboyAppearance: "curlseal-026",
  },
  parameters: {
    layout: "fullscreen",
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
      const isAppleTouch = typeof viewportValue === "string" && /^(iphone|ipad)/.test(viewportValue);
      const baseFontSize = isAppleTouch ? 16 : 13;

      return (
        <CowboyReadingSettingsBridge
          fontScale={fontScale}
          fontVariant={fontVariant}
          padding={padding}
          lineHeight={lineHeight}
        >
          <ServicesProvider services={{ clock: FIXED_STORY_CLOCK }}>
            <CowboyThemeProvider
              mode={mode}
              appearance={appearance}
              baseFontSize={baseFontSize}
            >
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
            </CowboyThemeProvider>
          </ServicesProvider>
        </CowboyReadingSettingsBridge>
      );
    },
  ],
});

export default preview;
