/** Executor inputs answered from the parent (design D11.3), driven through
 *  the real rows, strip, store socket and call-approval client against an
 *  in-page Controller fixture: every answer must address the child. */
import { CssBaseline, Stack } from "@mui/material";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { PeerWatch } from "./api/peerWatchesApi";
import { BrowserProductTheme } from "./browserProductTheme";
import { REVEAL_DELEGATED_INPUTS_EVENT, DelegatedInputsStrip } from "./delegation/DelegatedInputsStrip";
import { SessionDelegationSectionView } from "./delegation/SessionDelegationSection";
import { normalizeSessionSolDelegation, solDelegationStatus } from "./delegation/solDelegationModel";
import { bindProductSyncPrincipal } from "./productSyncIdentity";
import type { ChildPendingInput, PeerWatchInput, SessionMeta } from "./protocol";
import { SurfaceContext } from "./surface/SurfaceProfile";
import { classifySurface } from "./surface/profile";
import { DelegationWaitLine } from "./transcript/DelegationWaitLine";

const planner: SessionMeta = {
  id: "planner",
  provider: "claude-code",
  title: "Planner",
  cwd: "/worktree",
  status: "running",
};

const permission: PeerWatchInput = {
  kind: "permission",
  child: "second",
  request_id: "perm-2",
  title: "Shell",
  summary: "Shell\ncommand: cargo test -p cowboy-store",
  options: [
    { id: "once", label: "Yes", kind: "allow_once" },
    { id: "always", label: "Yes, and don't ask again", kind: "allow_always" },
    { id: "no", label: "No", kind: "reject_once" },
  ],
};
const call: PeerWatchInput = {
  kind: "call_approval",
  child: "third",
  request_id: "apr-1",
  title: "Agent call approval",
  summary: "Review the pending agent calls.",
  request_ids: ["apr-1", "apr-2"],
  prompt_revision: 2,
  reason: "policy_denied",
  items: [
    { approval_request_id: "apr-1", agent: "codex", purpose: "review", summary: "Review the diff" },
    { approval_request_id: "apr-2", agent: "codex", purpose: "review", summary: "Review the tests" },
  ],
};
const question: PeerWatchInput = {
  kind: "question",
  child: "fourth",
  request_id: "q-1",
  title: "Which database?",
  summary: "Which database?",
  options: [
    { id: "pg", label: "Postgres", kind: "allow_once" },
    { id: "skip", label: "Skip", kind: "reject_once" },
  ],
};

const forkPermission: PeerWatchInput = {
  kind: "permission",
  child: "fork-child",
  request_id: "fork-perm-1",
  title: "Write file",
  summary: "Write file\npath: src/demo.ts",
  options: [
    { id: "once", label: "Yes", kind: "allow_once" },
    { id: "no", label: "No", kind: "reject_once" },
  ],
};
const spawnedPermission: PeerWatchInput = {
  kind: "permission",
  child: "spawn-child",
  request_id: "spawn-perm-1",
  title: "Run tests",
  summary: "Run tests\ncommand: bun test",
  options: [
    { id: "once", label: "Yes", kind: "allow_once" },
    { id: "no", label: "No", kind: "reject_once" },
  ],
};

function watch(target: string, task: string, inputs: PeerWatchInput[]): PeerWatch {
  return {
    sender: "planner",
    target,
    prompt: `${target}-prompt`,
    kind: "create",
    task_id: task,
    started_at_ms: Date.now() - 4 * 60_000,
    state: "running",
    attention: inputs.length ? "approval" : null,
    last_reminder: null,
    preset: "Sol Medium",
    inputs,
  };
}

export async function runDelegatedInputsBrowserConformance(): Promise<string[]> {
  const results: string[] = [];
  const check = (condition: unknown, label: string): void => {
    if (!condition) throw new Error(label);
    results.push(label);
  };
  const sent: Record<string, unknown>[] = [];
  const posts: { path: string; body: unknown }[] = [];
  let pending = { permission: true, call: true, question: true, fork: false, spawned: false };
  const sockets: FixtureSocket[] = [];
  const until = async (predicate: () => boolean, message: string): Promise<void> => {
    for (let i = 0; i < 250; i++) {
      if (predicate()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`${message}; sent=${JSON.stringify(sent)}; body=${document.body.textContent?.slice(0, 400)}`);
  };
  class FixtureSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    readyState = 1;
    protocol = "cowboy-sync-v1";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror = null;
    constructor() {
      sockets.push(this);
      setTimeout(() => {
        this.onopen?.();
        this.publish({ type: "sessions", sessions: [planner] });
        this.publish({ type: "bootstrap_complete" });
      }, 20);
    }
    publish(message: unknown): void {
      this.onmessage?.({ data: JSON.stringify(message) });
    }
    send(data: string): void {
      const command = JSON.parse(data) as Record<string, unknown>;
      if (command.type === "connection_probe") {
        this.publish(command);
        return;
      }
      sent.push(command);
    }
    close(): void {
      this.readyState = 3;
    }
  }
  const originalSocket = globalThis.WebSocket;
  const originalFetch = globalThis.fetch;
  globalThis.WebSocket = FixtureSocket as unknown as typeof WebSocket;
  bindProductSyncPrincipal("delegation-fixture");
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (!path.startsWith("/api/")) return originalFetch(input, init);
    if (path === "/api/sync/dataset") {
      return Response.json({
        schema: "dravengarden.cowboy.product-sync-dataset/v1",
        dataset_id: `dataset-${"d".repeat(64)}`,
        user_id: "delegation-fixture",
        database_version: 2,
        outbox_contract: "atomic-delta-v1",
      });
    }
    if (path === "/api/sessions/planner/watches") {
      const childInputs: ChildPendingInput[] = [
        ...(pending.fork
          ? [{ child: "fork-child", task: "Fork experiment", relation: "forked" as const, input: forkPermission }]
          : []),
        ...(pending.spawned
          ? [{ child: "spawn-child", task: "Spawned worker", relation: "spawned" as const, input: spawnedPermission }]
          : []),
      ];
      return Response.json({
        watches: [
          watch("second", "t4", pending.permission ? [permission] : []),
          watch("third", "t5", pending.call ? [call] : []),
          watch("fourth", "t6", pending.question ? [question] : []),
        ],
        child_inputs: childInputs,
      });
    }
    if (path.endsWith("/calls/approval") && init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 204 });
    }
    return new Response("Unavailable in isolated fixture", { status: 404 });
  }) as typeof fetch;
  const refresh = (): void =>
    sockets.at(-1)?.publish({ type: "peer_watches_updated", session_id: "planner" });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const surface = classifySurface({
    finePointer: false,
    hover: false,
    tabletWidth: false,
    touchCapable: true,
    desktopHost: false,
  });
  // A push notification opened the parent on this request, beside a Tasks link.
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${location.search}#task=call%3Acall-1&input=${encodeURIComponent("second:perm-2")}`,
  );
  const button = (scope: ParentNode | null, label: string): HTMLButtonElement | undefined =>
    [...(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
      (candidate) => candidate.textContent?.trim() === label,
    );
  const row = (key: string): HTMLElement | null =>
    [...container.querySelectorAll<HTMLElement>("[data-delegation-wait] [data-delegated-input]")].find(
      (element) => element.dataset.delegatedInput === key,
    ) ?? null;
  try {
    flushSync(() =>
      root.render(
        <BrowserProductTheme>
          <CssBaseline />
          <SurfaceContext.Provider value={surface}>
            <Stack sx={{ width: 390, maxWidth: "100%", gap: 1 }}>
              <DelegationWaitLine sessionId="planner" />
              <DelegatedInputsStrip sessionId="planner" desktop={false} />
              <DelegatedInputsStrip sessionId="planner" desktop />
              <SessionDelegationSectionView
                enabled
                status={solDelegationStatus(
                  normalizeSessionSolDelegation({
                    enabled: true,
                    eligible: true,
                    effective: true,
                    revision: 1,
                    gate: { available: false, reason: "codex_quota_unavailable", remaining_percent: 0.8, active: 1, max: 3 },
                  })!,
                  Date.now(),
                )}
                saving={false}
                error={null}
                onChange={(): void => {}}
              />
            </Stack>
          </SurfaceContext.Provider>
        </BrowserProductTheme>,
      ),
    );
    await until(() => row("second:perm-2") !== null, "delegated rows never rendered");
    const permissionRow = row("second:perm-2")!;
    check(
      ["Allow once", "Allow for this task", "Deny", "Open task"].every((label) => button(permissionRow, label)) &&
        permissionRow.textContent?.includes("command: cargo test -p cowboy-store") === true &&
        container.querySelectorAll("[data-delegation-wait] [data-delegated-input]").length === 3,
      "each executor input is a row under the delegated-task line",
    );
    await until(() => permissionRow.dataset.delegatedInputFocused === "true", "fragment row not focused");
    check(
      location.hash === "#task=call%3Acall-1",
      "#input= focuses its row, then leaves the address with only #task=",
    );
    const strip = container.querySelector<HTMLElement>("[data-delegated-inputs-strip='mobile']");
    const desktopStrip = container.querySelector<HTMLElement>("[data-delegated-inputs-strip='desktop']");
    const stripStyle = strip ? getComputedStyle(strip) : null;
    check(
      strip?.textContent?.includes("3 sub-tasks need your input") === true &&
        strip.getAttribute("data-composer-stack-slot") === "inputs" &&
        strip.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded") === "true" &&
        strip.querySelectorAll("[data-delegated-input]").length === 3 &&
        strip.querySelector("[data-delegated-input-relation='delegation']")?.textContent?.includes("↳") === true &&
        stripStyle?.backdropFilter === "none" &&
        desktopStrip?.textContent?.includes("3 sub-tasks need your input") === true &&
        desktopStrip.getAttribute("data-composer-stack-slot") === null &&
        desktopStrip.querySelectorAll("[data-delegated-input]").length === 3,
      "the composer strip auto-expands on undismissed keys with paint-only chrome (Mobile and Desktop)",
    );
    // Manual collapse records current keys and stays collapsed until a new key arrives.
    strip?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.click();
    await until(
      () =>
        strip?.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded") === "false" &&
        strip.querySelector("[data-delegated-input]") === null,
      "strip did not collapse on click",
    );
    refresh();
    await new Promise((resolve) => setTimeout(resolve, 60));
    if (strip?.querySelector("[data-delegated-input]") !== null) {
      throw new Error("collapsed strip re-expanded without a new key");
    }
    // New non-delegation forked & spawned child inputs arrive -> strip auto-expands with relation cues.
    pending = { ...pending, fork: true, spawned: true };
    refresh();
    await until(() => strip?.querySelectorAll("[data-delegated-input]").length === 5, "strip did not auto-expand on new keys");
    const forkRow = strip?.querySelector<HTMLElement>("[data-delegated-input='fork-child:fork-perm-1']") ?? null;
    const spawnedRow = strip?.querySelector<HTMLElement>("[data-delegated-input='spawn-child:spawn-perm-1']") ?? null;
    const forkRel = forkRow?.querySelector("[data-delegated-input-relation='forked']");
    const spawnedRel = spawnedRow?.querySelector("[data-delegated-input-relation='spawned']");
    if (
      !forkRel?.textContent?.includes("⑂") ||
      !forkRel.textContent.includes("Fork experiment") ||
      !button(forkRow, "Open task") ||
      !spawnedRel?.textContent?.includes("↳") ||
      !spawnedRel.textContent.includes("Spawned worker") ||
      !button(spawnedRow, "Open task")
    ) {
      throw new Error("fork/spawned child inputs missing relation glyph or Open task action");
    }
    // Manual collapse then reveal event expands the strip immediately.
    strip?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.click();
    await until(() => strip?.querySelector("[data-delegated-input]") === null, "strip did not re-collapse");
    globalThis.dispatchEvent(new CustomEvent(REVEAL_DELEGATED_INPUTS_EVENT, { detail: { sessionId: "planner" } }));
    await until(() => strip?.querySelectorAll("[data-delegated-input]").length === 5, "reveal event did not expand strip");
    // Answering a non-delegation fork child in place targets the child, never the parent.
    await until(() => !button(forkRow, "Allow once")?.disabled, "socket not ready for fork input");
    button(strip?.querySelector<HTMLElement>("[data-delegated-input='fork-child:fork-perm-1']") ?? null, "Allow once")?.click();
    await until(
      () => sent.some((command) => command.type === "permission" && command.session_id === "fork-child"),
      "fork child permission answer not sent",
    );
    const forkAnswer = sent.find((command) => command.session_id === "fork-child");
    if (forkAnswer?.request_id !== "fork-perm-1" || forkAnswer.option_id !== "once") {
      throw new Error(`unexpected fork child answer: ${JSON.stringify(forkAnswer)}`);
    }
    pending = { ...pending, fork: false, spawned: false };
    refresh();
    await until(() => strip?.querySelectorAll("[data-delegated-input]").length === 3, "fork/spawned rows did not clear");
    check(true, "manual collapse persists until new keys arrive and fork/spawned inputs answer in place");
    // Re-collapse before answering permission so we verify resolving a dismissed key keeps it collapsed.
    strip?.querySelector<HTMLButtonElement>("button[aria-expanded]")?.click();
    await until(() => strip?.querySelector("[data-delegated-input]") === null, "strip did not collapse before resolution");
    await until(() => !button(permissionRow, "Allow once")?.disabled, "socket not ready");
    button(permissionRow, "Allow once")?.click();
    await until(() => sent.some((command) => command.type === "permission" && command.session_id === "second"), "permission answer not sent");
    const answer = sent.find((command) => command.type === "permission" && command.session_id === "second");
    check(
      answer?.session_id === "second" && answer.request_id === "perm-2" && answer.option_id === "once" &&
        !sent.some((command) => command.session_id === "planner"),
      "Allow once answers the child's permission, never the parent",
    );
    pending = { ...pending, permission: false };
    refresh();
    await until(() => row("second:perm-2") === null, "answered row did not leave");
    if (strip?.querySelector("[data-delegated-input]") !== null) {
      throw new Error("resolving an already-dismissed key unexpectedly re-expanded the strip");
    }
    check(true, "the row leaves once the child's watch no longer lists it");
    const callRow = row("third:apr-1")!;
    button(callRow, "Allow for this task")?.click();
    await until(() => posts.length > 0, "call approval not posted");
    check(
      posts[0]?.path === "/api/sessions/third/calls/approval" &&
        JSON.stringify(posts[0].body) ===
          JSON.stringify({ decision: "session", presented: ["apr-1", "apr-2"], prompt_revision: 2 }),
      "a call approval posts to the child, bound to the presented requests",
    );
    button(row("fourth:q-1"), "Answer")?.click();
    await until(() => document.querySelector("[data-delegated-question='fourth:q-1']") !== null, "question sheet missing");
    button(document.querySelector("[data-delegated-question='fourth:q-1']"), "Postgres")?.click();
    await until(
      () => sent.some((command) => command.type === "permission" && command.session_id === "fourth"),
      "question answer not sent",
    );
    const reply = sent.find((command) => command.session_id === "fourth");
    check(
      reply?.request_id === "q-1" && reply.option_id === "pg",
      "Answer opens the child's question in place and answers the child",
    );
    pending = { permission: false, call: false, question: false, fork: false, spawned: false };
    refresh();
    await until(
      () =>
        container.querySelector("[data-delegated-input], [data-delegated-inputs-strip]") === null &&
        document.querySelector("[data-delegated-question]") === null,
      "rows, strip or sheet stayed after every input was answered",
    );
    check(true, "rows, strip and the open question sheet clear with the inputs");
    const status = container.querySelector("[data-sol-delegation-status]");
    check(
      status?.getAttribute("data-sol-delegation-status") === "warning" &&
        status.textContent?.includes("Codex quota low (0.8% left)") === true,
      "session settings shows the gate state",
    );
  } finally {
    root.unmount();
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalSocket;
  }
  return results;
}
