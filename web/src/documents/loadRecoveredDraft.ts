import { composePendingPrompt } from "../contextPendingPrompt";
import { notify, readPresentedDrafts, type QueuedMessage } from "../store";

/** Legacy parked prompts can be recovered into an empty normal Composer.
 * Never consume the source: it remains available for Trash/Undo, and sending
 * from the Composer is a separate explicit user action. Scheduled rows stay
 * read-only (other clients/the Controller may still process their timers). */
export function loadRecoveredDraft(sessionId: string, expected: QueuedMessage): boolean {
  try {
    const live = readPresentedDrafts(sessionId).find(
      (row) => row.id === expected.id && row.cmid === expected.cmid,
    );
    if (
      !live ||
      live.currentTurn ||
      live.schedule ||
      live.status !== undefined ||
      live.id.startsWith("opt-")
    ) {
      throw new Error("This draft is not available to load.");
    }
    if (
      live.text !== expected.text ||
      JSON.stringify(live.attachments) !== JSON.stringify(expected.attachments)
    ) {
      throw new Error("This draft changed. Review it before loading.");
    }
    composePendingPrompt(sessionId, live);
    notify("Loaded a copy in the Composer. The recovered draft is unchanged.", "info");
    return true;
  } catch (error) {
    notify(error instanceof Error ? error.message : "Could not load recovered draft.", "info");
    return false;
  }
}
