// ACP can deliver text chunks much faster than a display needs to repaint.
// Keep the canonical store fully current, but let the presentation layer spend
// less of the main-thread budget while a reader is actively scrolling.
const IDLE_INTERVAL_MS = 50;
const SCROLLING_INTERVAL_MS = 100;
const SCROLL_ACTIVITY_WINDOW_MS = 240;

const TYPING_INTERVAL_MS = 180;
const TYPING_ACTIVITY_WINDOW_MS = 280;
const COMPOSING_INTERVAL_MS = 200;

let scrollingUntil = 0;
let typingUntil = 0;
const composing = new Set<object>();
const defaultComposer = {};

export function markComposerTypingActivity(now = performance.now()): void {
  typingUntil = Math.max(typingUntil, now + TYPING_ACTIVITY_WINDOW_MS);
}

export function setComposerComposing(active: boolean, owner: object = defaultComposer): void {
  if (active) composing.add(owner);
  else composing.delete(owner);
}

export function markTranscriptScrollActivity(now = performance.now()): void {
  scrollingUntil = Math.max(scrollingUntil, now + SCROLL_ACTIVITY_WINDOW_MS);
}

export function transcriptPresentationIntervalMs(now = performance.now()): number {
  return Math.max(
    IDLE_INTERVAL_MS,
    now < scrollingUntil ? SCROLLING_INTERVAL_MS : 0,
    now < typingUntil ? TYPING_INTERVAL_MS : 0,
    composing.size > 0 ? COMPOSING_INTERVAL_MS : 0,
  );
}

export function resetTranscriptScrollActivityForTest(): void {
  scrollingUntil = 0;
  typingUntil = 0;
  composing.clear();
}
