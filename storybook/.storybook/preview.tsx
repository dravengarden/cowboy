import React from "react";
import { __definePreview as definePreview } from "@storybook/react";
import addonA11y from "@storybook/addon-a11y";
import addonDocs from "@storybook/addon-docs";
import addonAppleDevice from "@columbus/storybook-addon-apple-device";
import { Box } from "@mui/material";
import { CowboyThemeProvider } from "@cowboy/web/components";
import { ServicesProvider } from "@cowboy/web/services";

const FIXED_STORY_CLOCK = {
  now: () => Date.UTC(2026, 11, 1, 13, 30, 0),
};

const preview = definePreview({
  addons: [addonDocs(), addonA11y(), addonAppleDevice()],
  globalTypes: {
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
      const viewportValue = (context.globals.viewport as { value?: string } | undefined)?.value;
      const isAppleTouch = typeof viewportValue === "string" && /^(iphone|ipad)/.test(viewportValue);
      const baseFontSize = isAppleTouch ? 16 : 13;

      return (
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
      );
    },
  ],
});

export default preview;
