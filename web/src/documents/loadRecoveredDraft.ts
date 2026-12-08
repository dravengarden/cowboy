import type { Attachment } from "../attachments";
import { composePendingPrompt } from "../contextPendingPrompt";
import { notify, readPresentedDrafts, removeDraft, type QueuedMessage } from "../store";

interface LoadedRecoveredDraftOrigin {
  readonly id: string;
  readonly cmid?: string | undefined;
  readonly text: string;
  readonly attachmentsKey: string;
}

const loadedOrigins = new Map<string, LoadedRecoveredDraftOrigin>();

function attachmentsSignature(attachments: readonly Attachment[]): string {
  return JSON.stringify(attachments);
}

/** Legacy parked prompts can be recovered into an empty normal Composer.
 * Never consume the source on load (canceling keeps it safe for Trash/Undo),
 * but track the loaded source so sending from the Composer retires the
 * unchanged recovered draft automatically instead of leaving a duplicate behind. */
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
    const liveAttachments = attachmentsSignature(live.attachments);
    if (live.text !== expected.text || liveAttachments !== attachmentsSignature(expected.attachments)) {
      throw new Error("This draft changed. Review it before loading.");
    }
    composePendingPrompt(sessionId, live);
    loadedOrigins.set(sessionId, {
      id: live.id,
      cmid: live.cmid,
      text: live.text,
      attachmentsKey: liveAttachments,
    });
    notify("Loaded into the Composer. Sending will retire the recovered draft.", "info");
    return true;
  } catch (error) {
    notify(error instanceof Error ? error.message : "Could not load recovered draft.", "info");
    return false;
  }
}

/** Drop the loaded-draft link when the Composer is cleared without sending. */
export function clearLoadedRecoveredDraft(sessionId: string): void {
  loadedOrigins.delete(sessionId);
}

/** Retire the recovered draft that seeded the Composer once its delivery succeeds,
 * only if the stored recovered draft itself is still unchanged. */
export function retireLoadedRecoveredDraft(
  sessionId: string,
  deps: {
    readDrafts?: (id: string) => readonly QueuedMessage[];
    dropDraft?: (id: string, draftId: string) => Promise<void>;
  } = {},
): boolean {
  const origin = loadedOrigins.get(sessionId);
  if (!origin) return false;
  loadedOrigins.delete(sessionId);
  const readDrafts = deps.readDrafts ?? readPresentedDrafts;
  const dropDraft = deps.dropDraft ?? removeDraft;
  const live = readDrafts(sessionId).find(
    (row) => row.id === origin.id && row.cmid === origin.cmid,
  );
  if (
    !live ||
    live.currentTurn ||
    live.schedule ||
    live.status !== undefined ||
    live.id.startsWith("opt-") ||
    live.text !== origin.text ||
    attachmentsSignature(live.attachments) !== origin.attachmentsKey
  ) {
    return false;
  }
  void dropDraft(sessionId, live.id).catch(() => undefined);
  return true;
}

/** Test helper for seeding a loaded origin without mounting a Composer editor. */
export function trackLoadedRecoveredDraftForTest(
  sessionId: string,
  row: Pick<QueuedMessage, "id" | "cmid" | "text" | "attachments">,
): void {
  loadedOrigins.set(sessionId, {
    id: row.id,
    cmid: row.cmid,
    text: row.text,
    attachmentsKey: attachmentsSignature(row.attachments),
  });
}
