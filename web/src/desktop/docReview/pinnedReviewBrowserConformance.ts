import { flushSync } from "react-dom";
import { getDraft, setDraft } from "../../draftStore";
import { isMac } from "../../platform";
import type { SessionMeta } from "../../protocol";
import { rt, setInteractiveState } from "../../store/state";
import { getTopDesktopFocusLayer } from "../desktopLayerFocusStore";
import { annotationKey, readDocumentNotes, writeAnnotations, type ReviewNote } from "./annotations";
import type { DocReviewProps } from "./DesktopDocReview";

const SESSION = "fixture-pinned-origin";
const NOTES_SESSION = "fixture-pinned-notes";
const DOC = "doc-k9m2p4vt";
const PATH = "reply:message-one";
const DIGEST = "sha256:" + "d".repeat(64);
const NEXT_DIGEST = "sha256:" + "e".repeat(64);
const CANONICAL = "# Plan\n\nCanonical pinned text.";
const ORIGIN: SessionMeta = {
  id: SESSION,
  title: "Originating plan session",
  cwd: "/fixture",
  provider: "codex",
  status: "exited",
};
const NOTES_TARGET: SessionMeta = {
  ...ORIGIN,
  id: NOTES_SESSION,
  title: "Notes session",
  status: "running",
};
const mod = isMac ? { metaKey: true } : { ctrlKey: true };
const note: ReviewNote = {
  id: "legacy-note",
  revision: DIGEST,
  blockHash: "",
  occurrence: 0,
  section: "Plan",
  quote: "Canonical pinned text.",
  comment: "Keep this local note",
  readingMode: "en",
  resolved: false,
};
const sleep = (ms = 25) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function until(condition: () => unknown, message: string) {
  const start = performance.now();
  while (!condition()) {
    if (performance.now() - start > 6000) throw new Error(message);
    await sleep();
  }
}
function reader() {
  const node = document.querySelector<HTMLElement>("[data-ui-doc-review]");
  check(node, "Pinned reader missing");
  return node;
}
function findButton(label: string, root: ParentNode = reader()) {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    button.textContent?.trim().startsWith(label),
  );
}
function button(label: string, root?: ParentNode) {
  const node = findButton(label, root);
  check(node, "Missing button: " + label);
  return node;
}
async function focusReader() {
  reader().focus({ preventScroll: true });
  await until(
    () => reader().dataset.desktopFocused === "true",
    "Standalone reader did not own keys",
  );
}
function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key,
    code: /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() : key,
    shiftKey: /^[A-Z]$/.test(key),
    bubbles: true,
    cancelable: true,
    ...init,
  });
  flushSync(() => document.activeElement?.dispatchEvent(event));
  return event.defaultPrevented;
}
function sessions(origin?: SessionMeta) {
  const entries = [...(origin ? [origin] : []), NOTES_TARGET];
  flushSync(() =>
    setInteractiveState({
      ...rt.state,
      sessionsLoaded: true,
      sessions: entries,
      sessionsById: new Map(entries.map((session) => [session.id, session])),
    }),
  );
}
function setText(id: string, text: string) {
  setDraft(id, { ...getDraft(id), text });
}

function fixture(render: (props: DocReviewProps) => void) {
  const sends: Array<{ prompt: string; operationId: string }> = [];
  const actions: string[] = [];
  const initial: DocReviewProps = {
    kind: "session_message",
    docPath: PATH,
    docId: DOC,
    sessionId: SESSION,
    notesTargetSessionId: NOTES_SESSION,
    title: "Pinned implementation plan",
    messageId: "message-one",
    revisionLabel: "Revision 3",
    revision: DIGEST,
    text: CANONICAL,
    snapshotSha: DIGEST,
    provenance: { machine: "falcon", branch: "topic", sha: "a".repeat(40) },
    onRefresh: () => actions.push("refresh"),
    onPin: () => actions.push("pin"),
    onPromote: () => actions.push("promote"),
    onOpenSession: () => actions.push("origin"),
    onRemove: () => actions.push("remove"),
    onRestore: () => actions.push("restore"),
    onOpenPath: (path) => actions.push(path),
    onQuickApprove: (prompt, operationId) => {
      sends.push({ prompt, operationId });
    },
  };
  let props = initial;
  function show(patch: Partial<DocReviewProps> = {}) {
    props = { ...props, ...patch };
    render(props);
  }
  function reset(patch: Partial<DocReviewProps> = {}) {
    props = { ...initial, ...patch };
    render(props);
  }
  return { show, reset, sends, actions };
}
type Fixture = ReturnType<typeof fixture>;

async function checkStaging(f: Fixture) {
  sessions(ORIGIN);
  setText(SESSION, "Unsent origin draft");
  setText(NOTES_SESSION, "Unsent notes draft");
  writeAnnotations(annotationKey(SESSION, PATH), [note]);
  f.show();
  await until(
    () => reader().textContent?.includes(note.comment),
    "Path annotations did not migrate on pin",
  );
  await until(
    () => Boolean(reader().querySelector("[data-doc-block-index]")),
    "Pinned document did not index",
  );
  await focusReader();
  check(
    reader().textContent?.includes("falcon · topic @ aaaaaaaaaaaa"),
    "Worktree provenance missing",
  );
  check(!button("Approve").disabled, "An exited originating session must remain writable");
  press("p");
  press("M");
  press("o");
  check(f.actions.join() === "pin,promote,origin", "Pin, promotion or open-origin command missing");
  press("m");
  check(f.actions.length === 3, "Lowercase m must not promote");
  for (const key of ["s", "Mod+Enter"]) {
    setText(NOTES_SESSION, "Unsent notes draft");
    if (key === "s") press(key);
    else press("Enter", mod);
    check(
      getDraft(NOTES_SESSION).text.includes(`doc_id: ${DOC} · Originating session: ${SESSION}`),
      key + " did not stage notes with originating provenance",
    );
    check(getDraft(SESSION).text === "Unsent origin draft", "Notes retarget changed origin draft");
  }
  const approval =
    'Approved pinned plan "Pinned implementation plan" (Revision 3, ref: doc-k9m2p4vt / message-one). Proceed with implementation.';
  const notesDraft = getDraft(NOTES_SESSION).text;
  for (const key of ["a", "Mod+Shift+Enter"]) {
    setText(SESSION, "Unsent origin draft");
    if (key === "a") press(key);
    else press("Enter", { ...mod, shiftKey: true });
    check(
      getDraft(SESSION).text === "Unsent origin draft\n\n" + approval,
      key + " did not stage exact pinned approval",
    );
    check(getDraft(NOTES_SESSION).text === notesDraft, "Approval retargeted to notes session");
  }
  check(Number(f.sends.length) === 0, "Staging must never send");
  check(
    readDocumentNotes("unbound", PATH, DOC)[0]?.id === note.id,
    "Immutable doc note key missing",
  );
}

const sheet = () => document.querySelector<HTMLElement>("[data-doc-quick-approve]");
async function openQuick() {
  await focusReader();
  press("A");
  await until(
    () => sheet() && getTopDesktopFocusLayer()?.label === "Approve and send?",
    "Quick approval layer missing",
  );
  return sheet()!;
}
async function closedQuick() {
  await until(
    () => !sheet() && getTopDesktopFocusLayer()?.label !== "Approve and send?",
    "Quick approval layer did not close",
  );
}

async function checkQuickApproval(f: Fixture) {
  const originDraft = getDraft(SESSION).text;
  const notesDraft = getDraft(NOTES_SESSION).text;
  const modal = await openQuick();
  for (const text of [
    ORIGIN.title,
    "Sending will resume this session",
    DIGEST,
    "Revision 3",
    PATH,
    DOC,
    "message-one",
  ])
    check(modal.textContent?.includes(text), "Confirm omitted " + text);
  const primary = button("Send approval", document);
  primary.focus();
  check(press("Enter"), "Bare Enter on confirm was not consumed");
  press("y");
  press("Enter", { ...mod, repeat: true });
  press("Enter", { ...mod, shiftKey: true });
  press("Enter", { ...mod, isComposing: true });
  await sleep(50);
  check(Number(f.sends.length) === 0 && sheet(), "An accidental keyboard stroke confirmed");
  press("Escape");
  await closedQuick();

  await openQuick();
  f.show({
    revision: NEXT_DIGEST,
    snapshotSha: NEXT_DIGEST,
    revisionLabel: "Revision 4",
    text: CANONICAL + "\n\nUpdated requirement.",
  });
  check(reader().textContent?.includes("Updated —"), "Stale live banner missing");
  check(!reader().textContent?.includes("Updated requirement."), "Poll replaced reviewed blocks");
  press("Enter", mod);
  await closedQuick();
  check(
    Number(f.sends.length) === 0 && rt.state.lastError?.message.includes("Approval not sent"),
    "Stale quick approval was not refused with notice",
  );
  await focusReader();
  press("g");
  press("R");
  await until(
    () =>
      [...reader().querySelectorAll("[data-doc-block-index]")].some((row) =>
        row.textContent?.includes("Updated requirement."),
      ) && !button("Approve").disabled,
    "gR did not reload live revision",
  );
  check(f.actions.filter((action) => action === "refresh").length === 1, "gR did not call refresh");
  check(press("G"), "G was not owned by reader");
  check(press("g") && press("g"), "gg sequence was not owned by reader");
  check(
    reader().querySelector("[data-doc-block-index='0']")?.getAttribute("data-doc-current") ===
      "true",
    "gg stopped working beside gR",
  );

  await openQuick();
  sessions({ ...ORIGIN, closing: true });
  press("Enter", mod);
  await closedQuick();
  check(
    Number(f.sends.length) === 0 && rt.state.lastError?.message.includes("not writable"),
    "Changed origin writability did not abort confirm",
  );
  sessions({ ...ORIGIN, status: "crashed" });
  await openQuick();
  press("Enter", mod);
  await closedQuick();
  check(
    Number(f.sends.length) === 1 &&
      f.sends[0]?.prompt.includes("Revision 4") &&
      f.sends[0]?.operationId,
    "A / Mod+Enter did not dispatch one independent operation",
  );
  check(
    getDraft(SESSION).text === originDraft && getDraft(NOTES_SESSION).text === notesDraft,
    "Quick approval changed unsent composer text",
  );
  // A new deliberate confirmation is a different intent, not a retry under a
  // changed operation ID for the first one.
  await openQuick();
  press("Enter", mod);
  await closedQuick();
  check(
    Number(f.sends.length) === 2 && f.sends[0]?.operationId !== f.sends[1]?.operationId,
    "Independent confirmation IDs collided",
  );
}

async function checkNonLiveStates(f: Fixture) {
  const preserved = JSON.stringify(readDocumentNotes(SESSION, PATH, DOC));
  await openQuick();
  f.show({ status: "unavailable", error: "Machine offline" });
  press("Enter", mod);
  await closedQuick();
  check(Number(f.sends.length) === 2, "Unavailable source confirmed an approval");
  check(
    reader().textContent?.includes("Worktree temporarily unavailable"),
    "Unavailable banner missing",
  );
  check(
    !findButton("Remove") && button("Approve").disabled && button("Comment").disabled,
    "Unavailable state offered mutation",
  );
  await focusReader();
  press("r");
  press("x");
  press("c");
  press("a");
  press("A");
  check(
    !sheet() && !reader().querySelector("textarea"),
    "Read-only state allowed comment/approval",
  );
  press("g");
  press("R");
  check(
    f.actions.filter((action) => action === "refresh").length === 2,
    "Unavailable gR did not retry",
  );
  for (const item of [
    {
      status: "closed_in_git",
      closedIn: "c".repeat(40),
      livingSpecTargets: ["specs/ui/reader.md"],
      banner: "Closed · Archived @ cccccccccccc",
    },
    { status: "removed", banner: "Removed from worktree (last snapshot)" },
    { status: "deleted_draft", banner: "Draft deleted" },
    {
      status: "detached",
      sessionId: null,
      banner: "Originating session deleted (read-only snapshot)",
    },
  ] as const) {
    const { banner, ...patch } = item;
    f.show(patch);
    check(
      reader().dataset.docReviewStatus === item.status && reader().textContent?.includes(banner),
      "Missing state: " + item.status,
    );
    check(
      reader().textContent?.includes("Updated requirement."),
      "Non-live state lost reviewed text",
    );
    check(
      button("Approve").disabled &&
        button("Comment").disabled &&
        !findButton("Retry") &&
        !findButton("Reload"),
      "Read-only state offered approve/retry",
    );
    await focusReader();
    press("g");
    press("R");
    press("r");
    press("x");
    check(
      f.actions.filter((action) => action === "refresh").length === 2,
      "Terminal state retried a worktree",
    );
    if (item.status === "closed_in_git") button("specs/ui/reader.md").click();
    if (item.status === "removed") button("Unpin / Remove").click();
    if (item.status === "deleted_draft") {
      button("Restore").click();
      button("Remove").click();
    }
    if (item.status === "detached") {
      button("Remove").click();
      check(!findButton("Open session"), "Detached doc offered a phantom session");
      await focusReader();
      press("s");
      check(
        getDraft(NOTES_SESSION).text.includes(
          `doc_id: ${DOC} · Originating session: deleted or unavailable`,
        ),
        "Detached notes lost provenance",
      );
    }
  }
  check(
    f.actions.slice(-5).join() === "specs/ui/reader.md,remove,restore,remove,remove",
    "Status actions did not reach their host callbacks",
  );
  check(
    JSON.stringify(readDocumentNotes("unbound", PATH, DOC)) === preserved,
    "Read-only status transitions mutated annotations",
  );
}

async function checkUnavailableTarget(f: Fixture) {
  sessions(undefined);
  f.reset({ docId: "doc-k9m2p4vw", status: "live" });
  await until(() => !button("Comment").disabled, "Replacement reader did not open");
  await focusReader();
  check(
    button("Approve").disabled,
    "Missing origin was considered writable because reader is standalone",
  );
  press("a");
  press("A");
  check(
    !sheet() && Number(f.sends.length) === 2,
    "Notes target substituted for missing approval origin",
  );
  sessions({ ...ORIGIN, status: "interrupted" });
  await until(() => !button("Approve").disabled, "Interrupted origin did not permit approval");
  f.reset({ docId: "doc-k9m2p4vx", snapshotTruncated: true });
  await until(
    () => reader().textContent?.includes("Preview truncated"),
    "Truncation warning missing",
  );
  check(
    button("Approve").disabled && button("Diff").disabled,
    "Truncated snapshot allowed approve or fallback diff",
  );
  // An isolated host may omit the direct send callback.
  const noQuick: DocReviewProps = {
    kind: "workspace_file",
    docPath: "plan.md",
    sessionId: SESSION,
    text: CANONICAL,
    revision: "r1",
  };
  return noQuick;
}

export async function runPinnedReviewBrowserConformance(render: (props: DocReviewProps) => void) {
  const f = fixture(render);
  await checkStaging(f);
  await checkQuickApproval(f);
  await checkNonLiveStates(f);
  render(await checkUnavailableTarget(f));
  await until(() => !button("Approve").disabled, "A legacy reader could not stage approval");
  await focusReader();
  press("A");
  check(
    !sheet() && Number(f.sends.length) === 2,
    "A without host queue callback did not stay inert",
  );
  return [
    "standalone store writability, pin-key migration and notes-only retargeting",
    "p/M/o plus a/s and direct chord staging preserve the exact target",
    "registered quick-approve modal, Mod+Enter only, stale/session revalidation and independent operation IDs",
    "gR reload/retry and gg coexist; five non-live snapshots restrict actions and retain annotations",
    "missing origin, truncated snapshots and unwired quick approval fail closed",
  ];
}
