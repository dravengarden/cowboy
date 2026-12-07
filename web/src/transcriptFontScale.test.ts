import { test } from "bun:test";
import { ThemeProvider } from "@mui/material";
import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assertEquals, assertMatch, assertStringIncludes } from "../../tools/test-assert.ts";
import { ItemView, OptimisticUserBubble } from "./TranscriptItems";
import { createCowboyTheme } from "./theme";
import { resolvedTheme, themeForAppearance } from "./ui/themes/registry";

function source(file: string): string {
  return readFileSync(new URL(file, import.meta.url), "utf8");
}

test("transcript reader sizes do not depend on whether copy actions have mounted", () => {
  const transcript = source("./Transcript.tsx");
  assertMatch(
    transcript,
    /"& \[data-transcript-message-body\], & \[data-message-copy-id\]":\s*\{\s*fontFamily: UI_FONT_FAMILY\.reading,\s*fontSize: UI_TYPE\.lg,\s*lineHeight: 1\.6,\s*"& \[data-md-root\], & \[data-markdown-fallback\]":\s*\{\s*zoom: "var\(--cowboy-transcript-zoom, 1\)",\s*fontSize: `var\(--cowboy-transcript-desktop-size, \$\{UI_TYPE\.lg\}\)`,\s*lineHeight: 1\.6/,
  );
  // On Mobile the scroller supplies the inherited reading size from the same
  // global unit and zooms Markdown prose to avoid browser minimum-font-size clamping.
  assertMatch(transcript, /desktopNavigation\s*\?\s*DESKTOP_READER_SX\s*:\s*MOBILE_READER_SX/);
  assertStringIncludes(transcript, 'zoom: "var(--cowboy-transcript-zoom, 1)"');
  assertStringIncludes(transcript, "`var(--cowboy-transcript-mobile-size, ${glyphSize(16)})`");
});

function render(element: ReactElement): string {
  const theme = createCowboyTheme(resolvedTheme(themeForAppearance("light")));
  return renderToStaticMarkup(createElement(ThemeProvider, { theme }, element));
}

test("streaming, settled and optimistic messages all expose the reading-body marker", () => {
  for (const desktop of [true, false]) {
    for (const [role, streaming] of [
      ["assistant", true],
      ["assistant", false],
      ["user", false],
    ] as const) {
      const message = render(
        createElement(ItemView, {
          item: {
            kind: "message",
            key: "message",
            role,
            chunks: [{ type: "text", text: "Reading prose" }],
          },
          sessionId: "fixture",
          status: streaming ? "busy" : "running",
          provider: "codex",
          desktop,
          streaming,
          selectedToolKey: null,
          onOpenTool: (): void => undefined,
        }),
      );
      assertStringIncludes(message, 'data-transcript-message-body="true"');
      assertEquals(message.includes("data-message-copy-id="), !streaming);
    }
  }

  const optimistic = render(
    createElement(OptimisticUserBubble, {
      sessionId: "fixture",
      message: {
        id: "pending",
        cmid: "pending",
        text: "Sending prose",
        attachments: [],
        status: "sending",
      },
    }),
  );
  assertStringIncludes(optimistic, "data-optimistic-user-bubble=");
  assertStringIncludes(optimistic, 'data-transcript-message-body="true"');
  assertEquals(optimistic.includes("data-message-copy-id="), false);
});

test("migrated transcript, Markdown and Desktop glyphs and text use scale helpers, not rem literals", () => {
  const files = [
    "Transcript.tsx",
    "TranscriptItems.tsx",
    "TranscriptCachedCaption.tsx",
    "ThoughtCard.tsx",
    "Markdown.tsx",
    "MarkdownImpl.tsx",
    "markdown/markdownStyles.ts",
    "MessageActions.tsx",
    "MessageForkAction.tsx",
    "transcript/TranscriptBubbleViews.tsx",
    "transcript/TranscriptEmptyViews.tsx",
    "transcript/TranscriptRecoveryPrimitives.tsx",
    "transcript/TranscriptThinkingViews.tsx",
    "transcript/DelegatedInputRows.tsx",
    "desktop/DesktopPromptWorkbenchHelpers.tsx",
    "desktop/DesktopPromptCompanionRail.tsx",
    "desktop/DesktopTabStrip.tsx",
    "desktop/DesktopTabStripMenus.tsx",
    "desktop/DesktopTabOverflowButton.tsx",
    "desktop/review/ReviewInlineCommentBar.tsx",
    "desktop/review/ReviewAllChangesStream.tsx",
    "desktop/review/DesktopReviewView.tsx",
    "desktop/sidebar/DesktopNavigator.tsx",
    "desktop/commands/DesktopCommandPalette.tsx",
    "desktop/commands/DesktopRecentDialog.tsx",
    "desktop/commands/ShortcutCatalogViews.tsx",
  ];
  // Include conditional sx values and JSX progress-ring sizes, not just
  // direct assignments. Relative em ratios (Markdown code/headings) are OK.
  const rawRem = /\b(?:fontSize\s*:|(?:fontSize|size)\s*=\s*\{?)\s*[^,;{}]*?["'`]\d*\.?\d+rem\b/g;
  const offenders = files.flatMap((file) =>
    [...source(file).matchAll(rawRem)].map((match) => `${file}: ${match[0]}`),
  );
  assertEquals(offenders, []);
});
