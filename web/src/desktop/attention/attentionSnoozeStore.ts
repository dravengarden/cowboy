import { createStageStore } from "../stage/deviceLocalStore";
import type { SnoozedAttention } from "./attentionQueue";

/** A snooze is a presentation choice, not a provider decision. Keep it
 * through stage remounts in this window without persisting request contents
 * (including form details or call summaries) to disk. */
export function createAttentionSnoozeStore() {
  return createStageStore<SnoozedAttention>(new Map());
}

export const attentionSnoozes = createAttentionSnoozeStore();
