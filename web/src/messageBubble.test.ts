import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { createTheme } from "@mui/material/styles";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  messageBubbleBorderRadius,
  messageBubbleLayoutSx,
  messageBubbleSurfaceSx,
  userBubbleFadeColor,
} from "./messageBubble.ts";
import { readTranscriptSource } from "./appSource.test.ts";

test("both speakers use the control radius", () => {
  assertEquals(
    messageBubbleBorderRadius("user"),
    "6px",
  );
  assertEquals(
    messageBubbleBorderRadius("assistant"),
    "6px",
  );
});

test("long replies use the column; short sends stay compact", () => {
  const user = messageBubbleLayoutSx("user");
  const assistant = messageBubbleLayoutSx("assistant");
  assertEquals(user.width, "fit-content");
  assertEquals(user.maxWidth, "100%");
  assertEquals(user.alignSelf, "flex-end");
  assertEquals(assistant.width, "100%");
  assertEquals(assistant.alignSelf, "stretch");
});

test("confirmed and optimistic bubbles share the chat radius", async () => {
  const transcript = await readTranscriptSource();
  const bubbleStart = transcript.indexOf("function OptimisticUserBubble(");
  const messageStart = transcript.indexOf("function MessageBubble(");
  const messageEnd = transcript.indexOf("function ToolCard(", messageStart);
  assert(bubbleStart >= 0 && messageStart > bubbleStart && messageEnd > messageStart);
  const optimistic = transcript.slice(bubbleStart, messageStart);
  const confirmed = transcript.slice(messageStart, messageEnd);
  assert(optimistic.includes('messageBubbleSurfaceSx("user"'));
  assert(optimistic.includes('messageBubbleLayoutSx("user"'));
  assert(confirmed.includes('messageBubbleSurfaceSx("user"'));
  assert(confirmed.includes('messageBubbleLayoutSx("user"'));
  assert(confirmed.includes('messageBubbleSurfaceSx("assistant"'));
  assert(confirmed.includes('messageBubbleLayoutSx("assistant"'));
  assertEquals(confirmed.includes('maxWidth: { xs: "88%"'), false);
});

test("a sent screenshot or file does not stretch the user bubble", async () => {
  const transcript = await readTranscriptSource();
  const chip = await readFile(
    new URL("./TranscriptFileChip.tsx", import.meta.url), "utf8",
  );
  // A percentage max-width is ignored while a fit-content bubble sizes itself;
  // the cap must be the pixel constant, on the element the bubble measures.
  assert(
    transcript.includes(
      'sx={{ maxWidth: MESSAGE_PREVIEW_MAX_WIDTH_PX, my: 0.5, mx: "auto" }}',
    ),
  );
  assert(chip.includes("maxWidth: MESSAGE_PREVIEW_MAX_WIDTH_PX,"));
  assertEquals(transcript.includes('maxWidth: "min(360px, 100%)"'), false);
  assertEquals(chip.includes('maxWidth: "min(360px, 100%)"'), false);
});

test("user bubbles share a semantic tint, primary ink and matching collapse fade", () => {
  for (const mode of ["light", "dark"] as const) {
    const theme = createTheme({ palette: { mode } });
    const user = messageBubbleSurfaceSx("user", theme);
    assertEquals(user.color, "text.primary");
    assertEquals(user.bgcolor, userBubbleFadeColor(theme));
    assert(String(user.bgcolor).includes("var(--cb-surface-panel)"));
    assert(String(user.bgcolor).includes("var(--cb-accent-solid)"));
    assertEquals(user.border, "1px solid");
    assertEquals(user.borderColor, "var(--cb-accent-border)");
    assertEquals(messageBubbleSurfaceSx("user", theme, true).borderColor, "error.main");
  }
});

test("confirmed and optimistic user content uses non-inverted ink", async () => {
  const transcript = await readTranscriptSource();
  assertEquals(transcript.match(/invert=\{false\}/g)?.length, 4);
  assertEquals(transcript.includes("invert={mine && human}"), false);
  assertEquals(transcript.includes("shrink invert />"), false);
});
