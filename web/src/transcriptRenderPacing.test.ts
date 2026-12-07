import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  markTranscriptScrollActivity,
  markComposerTypingActivity,
  setComposerComposing,
  resetTranscriptScrollActivityForTest,
  transcriptPresentationIntervalMs,
} from "./transcriptRenderPacing.ts";

test("transcript presentation yields more main-thread time during scrolling", () => {
  resetTranscriptScrollActivityForTest();
  assertEquals(transcriptPresentationIntervalMs(1_000), 50);

  markTranscriptScrollActivity(1_000);
  assertEquals(transcriptPresentationIntervalMs(1_100), 100);
  assertEquals(transcriptPresentationIntervalMs(1_239), 100);
  assertEquals(transcriptPresentationIntervalMs(1_240), 50);
});

test("later scroll activity extends the pacing window", () => {
  resetTranscriptScrollActivityForTest();
  markTranscriptScrollActivity(2_000);
  markTranscriptScrollActivity(2_200);
  assertEquals(transcriptPresentationIntervalMs(2_300), 100);
  assertEquals(transcriptPresentationIntervalMs(2_440), 50);
});

test("typing and composition take precedence over scroll pacing and settle independently", () => {
  resetTranscriptScrollActivityForTest();
  try {
    markTranscriptScrollActivity(1000);
    markComposerTypingActivity(1000);
    assertEquals(transcriptPresentationIntervalMs(1100), 180);
    markComposerTypingActivity(1200);
    assertEquals(transcriptPresentationIntervalMs(1279), 180);
    setComposerComposing(true);
    assertEquals(transcriptPresentationIntervalMs(1500), 200);
    setComposerComposing(false);
    assertEquals(transcriptPresentationIntervalMs(1500), 50);
    markTranscriptScrollActivity(1600);
    setComposerComposing(true);
    setComposerComposing(false);
    assertEquals(transcriptPresentationIntervalMs(1700), 100);
  } finally {
    resetTranscriptScrollActivityForTest();
  }
});
