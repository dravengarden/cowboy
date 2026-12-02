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

export function isDurableSubagentId(id) {
  return typeof id === "string" && DURABLE_SUBAGENT_ID_RE.test(id);
}

function deterministicOp(prefix, payload) {
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24);
  return `${prefix}-${digest}`;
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
  if (facade.extensions?.supportsDurableSubagents?.() !== true) return [];
  const res = await callCowboyRead(facade, "return await cowboy.subagents.list();", beforeSend);
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.subagents)) return res.subagents;
  return [];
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
 * Long-poll a durable subagent via `cowboy_execute` `subagents.read` (<= 30 s),
 * which withdraws pending `[Cowboy]` completion notices once settled.
 */
export async function waitDurableSubagent(facade, subagentId, waitSeconds, { beforeSend } = {}) {
  const boundedSec = Math.max(
    0,
    Math.min(
      waitSeconds === undefined ? MAX_DURABLE_SYNC_WAIT_SECONDS : waitSeconds,
      MAX_DURABLE_SYNC_WAIT_SECONDS,
    ),
  );
  const res = await callCowboyExecute(
    facade,
    "subagents.read",
    { subagent_id: subagentId, wait_seconds: boundedSec },
    `subagent-read-${subagentId}`,
    beforeSend,
  );
  const view = res?.subagent ?? res;
  return normalizeDurableOutcome(view);
}

export async function startDurableSubagent(
  facade,
  { sessionId, turnId, typeName, role, prompt, workspace, background, model, waitSeconds },
  { beforeSend } = {},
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
  const op = deterministicOp("subagent-start", {
    sessionId: sessionId ?? "",
    turnId: turnId ?? randomUUID(),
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
      ...(clampedWait > 0 ? { wait_seconds: clampedWait } : {}),
    },
    op,
    beforeSend,
  );
  const view = res?.subagent;
  const subagentId = view?.subagent_id;
  if (!isDurableSubagentId(subagentId)) {
    throw new ToolError("Controller did not return a valid durable subagent_id.");
  }
  return {
    subagentId,
    outcome: normalizeDurableOutcome(view, { background: isBackground }),
  };
}

export async function sendDurableSubagentMessage(
  facade,
  { sessionId, turnId, subagentId, message, waitSeconds, background },
  { beforeSend } = {},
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
  const op = deterministicOp("subagent-send", {
    sessionId: sessionId ?? "",
    turnId: turnId ?? randomUUID(),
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
      ...(clampedWait > 0 ? { wait_seconds: clampedWait } : {}),
    },
    op,
    beforeSend,
  );
  const view = res?.subagent ?? res;
  return normalizeDurableOutcome(view, { background: isBackground });
}

export async function stopDurableSubagent(facade, subagentId, { beforeSend } = {}) {
  const op = `subagent-stop-${randomUUID()}`;
  const res = await callCowboyExecute(
    facade,
    "subagents.stop",
    { subagent_id: subagentId },
    op,
    beforeSend,
  );
  const view = res?.subagent ?? res;
  // A stop transitions running -> idle (report preserved) or stopping/cancelled.
  if (view?.state === "idle") {
    return { state: "cancelled", durable: true, report: view.report ?? "" };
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
