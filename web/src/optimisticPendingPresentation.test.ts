import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { declarationSource, readComposerSource, readTranscriptSource , readStoreSource } from "./appSource.test.ts";
import { transcriptLocalRows } from "./outgoingDelivery";
import type { QueuedMessage } from "./store/types";

const composer = await readComposerSource();
const transcript = await readTranscriptSource();
const previewSource = await readFile(new URL("./MessagePreview.tsx", import.meta.url), "utf8");
const inlinePreviewSource = await readFile(
  new URL("./mdlive/inline-preview.ts", import.meta.url),
  "utf8",
);

test("legacy scheduled rows never offer an explicit retry of the retired send", async () => {
  const optimistic = await readFile(
    new URL("./pending/OptimisticDraftRowView.tsx", import.meta.url),
    "utf8",
  );
  assert(optimistic.includes("canRetry={!message.schedule}"));
  assert(optimistic.includes("failed && !message.schedule && canReturnFromPendingRow"));
  assert(optimistic.includes('aria-label="discard"'));
  const desktop = await readFile(
    new URL("./desktop/prompt/usePendingListController.ts", import.meta.url),
    "utf8",
  );
  assert(desktop.includes("row.cmid && !row.schedule"));
});

test("optimistic draft cards strip image tokens instead of painting raw cowboy-att markdown", () => {
  const start = composer.indexOf("function OptimisticDraftRow(");
  const end = composer.indexOf("interface PendingEditController", start);
  assert(start >= 0 && end > start);
  const body = composer.slice(start, end);
  assert(body.includes("attachmentTrayForSurface(message.attachments, previewText)"));
  assert(body.includes("<MessagePreview"));
  assert(body.includes("attachments={message.attachments}"));
  assertEquals(body.includes('{message.text || "📎 attachment"}'), false);
});

test("pending rows show every delivery phase and failed rows offer return-to-home", () => {
  const start = composer.indexOf("function OptimisticDraftRow(");
  const end = composer.indexOf("interface PendingEditController", start);
  const body = composer.slice(start, end);
  assert(body.includes("CloudUpload"));
  assert(body.includes('const saving = appearance === "saving"'));
  assert(body.includes("Saving…"));
  assert(body.includes("Waiting for connection…"));
  assert(body.includes("returnFailedQueued"));
  assert(body.includes("returnLabelForHome"));
  assertEquals(body.includes("borderLeft: `3px solid ${t.palette.primary.main}`"), false);
  assertEquals(body.includes("borderLeft: `3px solid ${t.palette.info.main}`"), false);
});

test("mobile pending delivery actions survive a dropped iOS compatibility click", async () => {
  const queuedAction = await readFile(
    new URL("./QueuedDeliveryAction.tsx", import.meta.url),
    "utf8",
  );
  const draftAction = await readFile(
    new URL("./pending/DraftDeliveryAction.tsx", import.meta.url),
    "utf8",
  );
  assert(composer.includes("reliableTouch={!desktop}"));
  assert(draftAction.includes("reliableTouch={!desktop}"));
  assert(draftAction.includes("useReliableTouchTap<HTMLButtonElement>(open)"));
  assert(draftAction.includes('networkAction={() => deliver(message, "back")}'));
  assert(draftAction.includes("<DeliveryPicker"));
  assert(queuedAction.includes("networkAction={() => requestSendQueued(sessionId, message.id)}"));
  assert(queuedAction.includes("reliableTouch={!desktop}"));
});

test("confirmed draft rows reserve primary delivery and keep recovery as a secondary action", () => {
  const actions = declarationSource(composer, "buildPendingRowPrimaryAndSecondary");
  const scheduled = actions.slice(actions.indexOf("if (message.schedule)"), actions.indexOf("const secondary:"));
  assert(scheduled.includes("primary: null"));
  assertEquals([...scheduled.matchAll(/key: "(.*?)"/g)].map((match) => match[1]), ["remove"]);
  const secondary = actions.slice(actions.indexOf("const secondary:"), actions.indexOf("let primary:"));
  assert(secondary.includes('key: "copy"'));
  assert(secondary.includes("loadRecoveredDraft(sessionId, message)"));
  const primary = actions.slice(actions.indexOf("let primary:"));
  assert(primary.includes("<DraftDeliveryAction"));
  assert(!primary.includes("loadRecoveredDraft"));
});

test("tool UI selection uses fill instead of purple leading rails", () => {
  assertEquals(transcript.includes("borderLeft: 2"), false);
  assertEquals(transcript.includes("borderLeft: 3"), false);
  assertEquals(
    transcript.includes("`inset 3px 0 0 ${alpha(theme.palette.primary.main, 0.78)}`"),
    false,
  );
});

test("MessagePreview renders cowboy-att tokens as composer inline images", () => {
  assert(previewSource.includes("inlineImageField"));
  assert(previewSource.includes("useInlineAttachmentSeed(attachments)"));
  assertEquals(previewSource.includes("compactForPreview(stripImageTokens(text))"), false);
});

test("mdlive leaves cowboy-att images for the inline widget instead of hiding them", () => {
  assert(inlinePreviewSource.includes("!imageText.includes('cowboy-att:')"));
});

test("confirmed user rows stay hidden while the optimistic image bubble is up", () => {
  assert(transcript.includes("optimisticCmids.has(item.cmid)"));
  assertEquals(transcript.includes("overlayHidesTailHumanKey"), false);
  assert(transcript.includes("sendImagePreviews(optimisticMsgs)"));
  assert(transcript.includes("previousSendPreviews?.get(item.cmid)"));
  assert(transcript.includes("retainUnpresentedOptimistic("));
  assert(transcript.includes("presentedTimeline !== timeline,"));
  assert(transcript.includes("hasNewerLiveUserItem("));
});

test("a frozen local overlay gives up a prompt as soon as Queue or Drafts owns its client id", () => {
  const local = (id: string): QueuedMessage => ({
    id: `opt-${id}`, cmid: id, text: id, attachments: [], status: "sending",
  });
  const head = local("head");
  const follower = local("follower");
  const draft = local("cancelled");
  const stillSending = local("in-flight");
  const messages = [head, follower, draft, stillSending];
  assertEquals(transcriptLocalRows(messages, new Set(["head", "follower", "cancelled"])), [stillSending]);
  assert(transcriptLocalRows(messages, new Set()) === messages);
});

test("an echoed transcript send retires once its turn starts working", async () => {
  const store = await readStoreSource();
  const start = store.indexOf("function handleEventMessage(");
  const end = store.indexOf("export function handle(", start);
  assert(start >= 0 && end > start);
  const body = store.slice(start, end);
  const remember = body.indexOf("echoedOptimisticCmids.add(cmid)");
  const retire = body.indexOf("envelopeCompletesPromptEcho(env)");
  assert(body.indexOf("reconcileReadyOptimistic(") < remember);
  assert(remember >= 0 && retire > remember);
  assert(body.indexOf("setState({", retire) > retire);
});

test("failed transcript sends offer return to the list they left", () => {
  const start = transcript.indexOf("function OptimisticUserBubble(");
  const end = transcript.indexOf("function MessageBubble(", start);
  assert(start >= 0 && end > start);
  const body = transcript.slice(start, end);
  assert(body.includes("returnFailedMessage"));
  assert(body.includes("CloudUpload"));
  assert(body.includes('const saving = appearance === "saving"'));
  assert(body.includes("Saving…"));
  assert(body.includes("Waiting for connection…"));
});

test("local content paints and reveals before the durable transport barrier resolves", async () => {
  const store = await readStoreSource();
  const addStart = store.indexOf("async function qAdd(");
  const addEnd = store.indexOf("export function retryQueued", addStart);
  const add = store.slice(addStart, addEnd);
  assert(add.indexOf('qStatus.set(cmid, "committing")') >= 0);
  assert(add.indexOf("revealPendingArrival({") < add.indexOf("await mutateQueueDurably"));
  assert(add.indexOf("await mutateQueueDurably") >= 0);
  assert(add.includes("attachments,"));

  const activateStart = store.indexOf("export async function activateDraft(");
  const activateEnd = store.indexOf("export function activateAllDrafts", activateStart);
  const activate = store.slice(activateStart, activateEnd);
  assert(
    activate.indexOf('qStatus.set(opId, "committing")') <
      activate.indexOf("await mutateQueueDurably"),
  );
  assert(activate.includes("row: presented"));
  assert(activate.includes("destination: dest"));
  assertEquals(activate.includes("await optimisticMessage("), false);
  assertEquals(activate.includes("await discardQueued("), false);
  assert(store.includes("reconcileReadyOptimistic("));
  assert(store.includes("waitForPresentedState("));

  const commitStart = store.indexOf("function commitQueue(");
  const commitEnd = store.indexOf("function armQTimers", commitStart);
  const commit = store.slice(commitStart, commitEnd);
  assert(commit.includes("setInteractiveState({"));
  assert(commit.includes("pendingRowStatuses"));

  const editStart = store.indexOf("async function editPendingRow(");
  const editEnd = store.indexOf("export async function requestSendQueued", editStart);
  const edit = store.slice(editStart, editEnd);
  assert(
    edit.indexOf('qStatus.set(opId, "committing")') < edit.indexOf("await mutateQueueDurably"),
  );
  assert(edit.includes("qStatus.delete(opId)"));

  const sendQueuedStart = store.indexOf("export async function requestSendQueued(");
  const sendQueuedEnd = store.indexOf("export async function forcePushQueued", sendQueuedStart);
  const sendQueued = store.slice(sendQueuedStart, sendQueuedEnd);
  assert(sendQueued.includes("qStatus.delete(opId)"));
  assert(sendQueued.includes("qStatus.delete(echoCmid)"));
});

test("unfocused pending draft activation actively recovers a missing server id", async () => {
  const store = await readStoreSource();
  const transport = store.slice(
    store.indexOf("function transmitQueueMutation("),
    store.indexOf("function qClient("),
  );
  assert(transport.includes("if (command === null && isConnected())"));
  assert(transport.includes("void hydrateSession(sessionId)"));
  const hydration = store.slice(
    store.indexOf("async function hydrateSession("),
    store.indexOf("function reconcileHydratedSubagents("),
  );
  assert(hydration.includes("const retryDraft = rt.ops.needsDraftSource(sessionId) &&"));
  assert(hydration.includes("retryTranscript || retryDraft"));
  assert(hydration.includes("retryableFailure = rt.ops.needsDraftSource(sessionId)"));
  assert(hydration.includes('qStatus.set(mutation.id, "failed")'));
  const discard = store.slice(
    store.indexOf("async function discardQueueMutationDurably("),
    store.indexOf("function pendingNamed("),
  );
  assert(discard.includes("discardDurableDelivery(store, cmid"));
  assert(discard.includes('qStatus.set(cmid, "failed")'));
});

test("pending preview Show more toggles on a stationary touch", () => {
  assert(
    previewSource.includes("const disclosureTap = useReliableTouchTap<HTMLButtonElement>(() =>"),
  );
  const button = previewSource.slice(
    previewSource.indexOf("{...disclosureTap}"),
    previewSource.indexOf('{expanded ? "Show less" : "Show more"}'),
  );
  assert(button.includes("e.stopPropagation();"));
  assert(button.includes("disclosureTap.onClick(e);"));
  assertEquals(button.includes("setExpanded("), false);
});

test("a queue receipt for an already-echoed prompt retires its bubble instead of failing it", async () => {
  const store = await readStoreSource();
  const body = declarationSource(store, "applyQueuePatch");
  assert(body.length > 0);
  const echoed = body.indexOf("promptsEchoedBeforeReceipt(confirmed, next,");
  assert(echoed >= 0);
  assert(body.includes("echoed.has(row.cmid)"));
  assert(body.includes("base.drafts.some((row) => row.cmid === cmid) || echoed.has(cmid)"));
  // Retirement runs before the retained-bubble deadline is armed.
  assert(echoed < body.indexOf("armMsgTimers(sessionId, row.cmid)"));
});
