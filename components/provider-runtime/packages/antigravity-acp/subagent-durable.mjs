// Durable Tier B subagent bridge over Cowboy MCP (`cowboy_execute` / `cowboy_read`).
// Runs cross-turn and isolated-worktree (`share` / `branch`) subagents as real
// Controller-managed child sessions (`docs/antigravity-m3-complete-subagents.md` §5).
//
// Wire contract (`components/server-agent-api/src/server/agent_api/subagent_actions.rs`,
// unwrapped by `src/agent_mcp.rs::result_text`):
//   - `subagents.define` -> `{ definition }`
//   - `subagents.start`  -> `{ subagent: SubagentView, replayed: boolean }`
//   - `subagents.send`   -> `{ subagent: SubagentView, replayed: boolean }`
//   - `subagents.read`   -> `{ subagent: SubagentView }` (long-polls <=30s & withdraws notices)
//   - `subagents.stop`   -> `{ subagent: SubagentView }`
//   - `subagents.kill`   -> `{ subagents: SubagentView[] }` (args: `{ subagent_ids?: string[], all?: boolean }`)
//   - `cowboy.subagents.list()` -> `{ subagents: SubagentView[], definitions: [...] }`
//   - `cowboy.subagents.read(id)` -> `SubagentView` (side-effect-free, never withdraws notices)
import { createHash, randomUUID } from "node:crypto";
import { ToolError } from "./facade-tools.mjs";

export const DURABLE_SUBAGENT_ID_RE = /^sub-[0-9a-f]{32}$/;
export const MAX_DURABLE_SYNC_WAIT_SECONDS = 30;
export const DURABLE_WAIT_SLICE_SECONDS = 5;

export function isDurableSubagentId(id) {
  return typeof id === "string" && DURABLE_SUBAGENT_ID_RE.test(id);
}

function deterministicOp(prefix, payload) {
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24);
  return `${prefix}-${digest}`;
}

function requireInvocationKey(turnNonce, callId) {
  const hasNonce = typeof turnNonce === "string" && turnNonce.length > 0;
  const hasCallId =
    (typeof callId === "string" && callId.length > 0) ||
    (typeof callId === "number" && Number.isFinite(callId));
  if (!hasNonce || !hasCallId) {
    throw new ToolError(
      "Cannot build a deterministic subagent operation ID without both an active turn nonce and per-invocation call ID.",
    );
  }
  return {
    turnNonce,
    callId: String(callId),
  };
}

async function raceWithSignal(promise, signal) {
  if (!signal) {
    return { aborted: false, value: await promise };
  }
  if (signal.aborted) {
    promise.catch(() => {});
    return { aborted: true, value: undefined };
  }
  let onAbort;
  const abortPromise = new Promise((resolve) => {
    onAbort = () => resolve({ aborted: true, value: undefined });
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const wrapped = promise.then((value) => ({ aborted: false, value }));
    const result = await Promise.race([wrapped, abortPromise]);
    if (result.aborted) {
      promise.catch(() => {});
    }
    return result;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function parseMcpJson(reply, label) {
  if (!reply) throw new ToolError(`${label}: empty reply from Cowboy MCP`);
  const text = Array.isArray(reply.content)
    ? reply.content
        .filter((block) => block?.type === "text" && typeof block.text === "string")
        .map((block) => block.text)
        .join("\n")
    : typeof reply === "string"
      ? reply
      : "";
  if (reply.isError) {
    throw new ToolError(text || `${label} failed`);
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

async function callCowboyExecute(facade, action, args, operation, beforeSend) {
  if (!facade.extensions?.has("cowboy_execute")) {
    throw new ToolError("Durable subagents require Cowboy MCP (cowboy_execute is unavailable).");
  }
  const reply = await facade.extensions.call(
    facade.connection,
    "cowboy_execute",
    { action, arguments: args, operation },
    beforeSend ? { beforeSend } : undefined,
  );
  const parsed = parseMcpJson(reply, action);
  if (parsed?.state === "error" || parsed?.error) {
    const msg = parsed?.error?.message ?? parsed?.message ?? `${action} failed`;
    throw new ToolError(String(msg));
  }
  return parsed?.value ?? parsed;
}

async function callCowboyRead(facade, code, beforeSend) {
  if (!facade.extensions?.has("cowboy_read")) {
    throw new ToolError("Durable subagents require Cowboy MCP (cowboy_read is unavailable).");
  }
  const reply = await facade.extensions.call(
    facade.connection,
    "cowboy_read",
    { code },
    beforeSend ? { beforeSend } : undefined,
  );
  const parsed = parseMcpJson(reply, "cowboy_read");
  if (parsed?.state === "error" || parsed?.error) {
    const msg = parsed?.error?.message ?? parsed?.message ?? "cowboy_read failed";
    throw new ToolError(String(msg));
  }
  return parsed?.value ?? parsed;
}

export async function syncDurableDefinition(facade, definition, { beforeSend } = {}) {
  if (facade.extensions?.supportsDurableSubagents?.() !== true) return;
  const op = deterministicOp("subagent-def", {
    name: definition.name,
    description: definition.description,
    systemPrompt: definition.systemPrompt,
    enableWriteTools: definition.enableWriteTools,
    enableMcpTools: definition.enableMcpTools,
  });
  await callCowboyExecute(
    facade,
    "subagents.define",
    {
      name: definition.name,
      description: definition.description,
      system_prompt: definition.systemPrompt,
      enable_write_tools: definition.enableWriteTools,
      enable_mcp_tools: definition.enableMcpTools,
    },
    op,
    beforeSend,
  );
}

/** Side-effect-free status inspection via `cowboy_read` (never withdraws notices). */
export async function readDurableSubagent(facade, subagentId, { beforeSend } = {}) {
  return await callCowboyRead(
    facade,
    `return await cowboy.subagents.read(${JSON.stringify(subagentId)});`,
    beforeSend,
  );
}

export async function listDurableSubagents(facade, { beforeSend } = {}) {
  if (facade.extensions?.supportsDurableSubagents?.() !== true) {
    return { subagents: [], definitions: [] };
  }
  const res = await callCowboyRead(facade, "return await cowboy.subagents.list();", beforeSend);
  return {
    subagents: Array.isArray(res) ? res : Array.isArray(res?.subagents) ? res.subagents : [],
    definitions: Array.isArray(res?.definitions) ? res.definitions : [],
  };
}

export function normalizeDurableOutcome(view, { background = false } = {}) {
  const state = view?.state ?? "running";
  if (state === "starting" || state === "running" || state === "stopping") {
    return {
      state: "running",
      durable: true,
      background,
      workspaceMode: view?.workspace,
      workspaceCwd: view?.workspace_path,
      turns: view?.turns,
      activeTurnSeq: view?.active_turn_seq,
    };
  }
  if (state === "idle") {
    return {
      state: "completed",
      durable: true,
      report: view?.report ?? "",
      workspaceMode: view?.workspace,
      workspaceCwd: view?.workspace_path,
      turns: view?.turns,
      activeTurnSeq: view?.active_turn_seq,
    };
  }
  if (state === "cancelled" || state === "killed") {
    return {
      state: "cancelled",
      durable: true,
      report: view?.report ?? "",
      error: view?.error ?? undefined,
    };
  }
  return {
    state: "failed",
    durable: true,
    error: view?.error ?? `subagent entered state ${state}`,
  };
}

/**
 * Long-poll a durable subagent in bounded cancellable slices via `cowboy_execute`
 * `subagents.read`, which withdraws pending `[Cowboy]` completion notices once settled.
 */
export async function waitDurableSubagent(
  facade,
  subagentId,
  waitSeconds,
  { beforeSend, signal } = {},
) {
  const boundedSec = Math.max(
    0,
    Math.min(
      waitSeconds === undefined ? MAX_DURABLE_SYNC_WAIT_SECONDS : waitSeconds,
      MAX_DURABLE_SYNC_WAIT_SECONDS,
    ),
  );
  if (signal?.aborted) {
    return { state: "running", durable: true };
  }
  const deadlineMs = Date.now() + boundedSec * 1000;
  let lastView;
  do {
    if (signal?.aborted) {
      return {
        state: "running",
        durable: true,
        workspaceMode: lastView?.workspace,
        workspaceCwd: lastView?.workspace_path,
      };
    }
    const remainingSec = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
    const sliceSec = boundedSec === 0 ? 0 : Math.min(DURABLE_WAIT_SLICE_SECONDS, remainingSec);
    const raced = await raceWithSignal(
      callCowboyExecute(
        facade,
        "subagents.read",
        { subagent_id: subagentId, wait_seconds: sliceSec },
        `subagent-read-${subagentId}-${randomUUID().slice(0, 12)}`,
        beforeSend,
      ),
      signal,
    );
    if (raced.aborted) {
      return {
        state: "running",
        durable: true,
        workspaceMode: lastView?.workspace,
        workspaceCwd: lastView?.workspace_path,
      };
    }
    const view = raced.value?.subagent ?? raced.value;
    lastView = view;
    const state = view?.state ?? "running";
    if (state !== "starting" && state !== "running") {
      return normalizeDurableOutcome(view);
    }
    if (boundedSec === 0) break;
  } while (Date.now() < deadlineMs);
  return normalizeDurableOutcome(lastView);
}

export async function startDurableSubagent(
  facade,
  {
    sessionId,
    turnNonce,
    callId,
    typeName,
    role,
    prompt,
    workspace,
    background,
    model,
    waitSeconds,
  },
  { beforeSend, signal } = {},
) {
  if (facade.extensions?.supportsDurableSubagents?.() !== true) {
    throw new ToolError(
      "Durable subagents (background or isolated share/branch worktrees) are not enabled on this Controller/Machine.",
    );
  }
  if (
    (workspace === "share" || workspace === "branch") &&
    facade.extensions?.supportsSubagentWorktrees?.() !== true
  ) {
    throw new ToolError(
      "Isolated worktree subagents (workspace: share/branch) are not enabled on this workspace.",
    );
  }
  const isBackground = Boolean(background);
  const clampedWait = isBackground
    ? 0
    : Math.max(
        0,
        Math.min(
          waitSeconds === undefined ? MAX_DURABLE_SYNC_WAIT_SECONDS : waitSeconds,
          MAX_DURABLE_SYNC_WAIT_SECONDS,
        ),
      );
  const invKey = requireInvocationKey(turnNonce, callId);
  const op = deterministicOp("subagent-start", {
    sessionId: sessionId ?? "",
    turnNonce: invKey.turnNonce,
    callId: invKey.callId,
    typeName,
    role,
    workspace,
    background: isBackground,
    model: model ?? null,
    prompt,
  });
  const res = await callCowboyExecute(
    facade,
    "subagents.start",
    {
      type_name: typeName,
      role,
      prompt,
      workspace,
      background: isBackground,
      ...(model ? { model } : {}),
    },
    op,
    beforeSend,
  );
  const view = res?.subagent;
  const subagentId = view?.subagent_id;
  if (!isDurableSubagentId(subagentId)) {
    throw new ToolError("Controller did not return a valid durable subagent_id.");
  }
  const initialOutcome = normalizeDurableOutcome(view, { background: isBackground });
  if (!isBackground && clampedWait > 0 && initialOutcome.state === "running") {
    const waited = await waitDurableSubagent(facade, subagentId, clampedWait, {
      beforeSend,
      signal,
    });
    return { subagentId, outcome: waited };
  }
  return {
    subagentId,
    outcome: initialOutcome,
  };
}

export async function sendDurableSubagentMessage(
  facade,
  { sessionId, turnNonce, callId, subagentId, message, waitSeconds, background },
  { beforeSend, signal } = {},
) {
  if (facade.extensions?.supportsDurableSubagents?.() !== true) {
    throw new ToolError("Durable subagents are not enabled on this Controller/Machine.");
  }
  const isBackground = Boolean(background);
  const clampedWait = isBackground
    ? 0
    : Math.max(
        0,
        Math.min(
          waitSeconds === undefined ? MAX_DURABLE_SYNC_WAIT_SECONDS : waitSeconds,
          MAX_DURABLE_SYNC_WAIT_SECONDS,
        ),
      );
  const invKey = requireInvocationKey(turnNonce, callId);
  const op = deterministicOp("subagent-send", {
    sessionId: sessionId ?? "",
    turnNonce: invKey.turnNonce,
    callId: invKey.callId,
    subagentId,
    background: isBackground,
    message,
  });
  const res = await callCowboyExecute(
    facade,
    "subagents.send",
    {
      subagent_id: subagentId,
      message,
      background: isBackground,
    },
    op,
    beforeSend,
  );
  const view = res?.subagent ?? res;
  const initialOutcome = normalizeDurableOutcome(view, { background: isBackground });
  if (!isBackground && clampedWait > 0 && initialOutcome.state === "running") {
    return await waitDurableSubagent(facade, subagentId, clampedWait, {
      beforeSend,
      signal,
    });
  }
  return initialOutcome;
}

export async function stopDurableSubagent(facade, subagentId, target, { beforeSend } = {}) {
  if (
    !Number.isSafeInteger(target?.turn_seq) ||
    target.turn_seq < 1 ||
    typeof target.delivery_worker_epoch !== "string" ||
    !target.delivery_worker_epoch ||
    typeof target.delivery_turn_id !== "string" ||
    !target.delivery_turn_id
  ) {
    throw new ToolError(
      "Inspect the durable subagent with ManageSubagents(status) and provide its stop_target.",
    );
  }
  const op = `subagent-stop-${randomUUID()}`;
  const res = await callCowboyExecute(
    facade,
    "subagents.stop",
    { subagent_id: subagentId, expected_target: target },
    op,
    beforeSend,
  );
  const view = res?.subagent ?? res;
  if (view?.turn_state === "stopped") {
    return { state: "cancelled", durable: true, report: view.report ?? "" };
  }
  if (view?.state === "running" && view?.cancel_state === "accepted") {
    return { state: "stopping", durable: true };
  }
  return normalizeDurableOutcome(view);
}

export async function killDurableSubagents(facade, subagentIds, { beforeSend } = {}) {
  const op = `subagent-kill-${randomUUID()}`;
  const res = await callCowboyExecute(
    facade,
    "subagents.kill",
    { subagent_ids: subagentIds },
    op,
    beforeSend,
  );
  return Array.isArray(res?.subagents) ? res.subagents : [];
}

export async function killAllDurableSubagents(facade, { beforeSend } = {}) {
  const op = `subagent-kill-all-${randomUUID()}`;
  const res = await callCowboyExecute(facade, "subagents.kill", { all: true }, op, beforeSend);
  return Array.isArray(res?.subagents) ? res.subagents : [];
}
