// Durable Tier B subagent bridge over Cowboy MCP (`cowboy_execute` / `cowboy_read`).
// Runs cross-turn and isolated-worktree (`share` / `branch`) subagents as real
// Controller-managed child sessions (`docs/antigravity-m3-complete-subagents.md` §5).
import { createHash, randomUUID } from "node:crypto";
import { ToolError } from "./facade-tools.mjs";

export const DURABLE_SUBAGENT_ID_RE = /^sub-[0-9a-f]{32}$/;
export const MAX_DURABLE_SYNC_WAIT_SECONDS = 30;
const POLL_INTERVAL_MS = 1_000;

export function isDurableSubagentId(id) {
  return typeof id === "string" && DURABLE_SUBAGENT_ID_RE.test(id);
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

function waitOrAbort(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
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
  if (parsed?.ok === false || parsed?.error) {
    const msg = parsed?.error?.message ?? parsed?.message ?? `${action} failed`;
    throw new ToolError(String(msg));
  }
  return parsed?.result ?? parsed;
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
  if (parsed?.ok === false || parsed?.error) {
    const msg = parsed?.error?.message ?? parsed?.message ?? "cowboy_read failed";
    throw new ToolError(String(msg));
  }
  return parsed?.result ?? parsed;
}

export async function syncDurableDefinition(facade, definition, { beforeSend } = {}) {
  if (facade.extensions?.supportsDurableSubagents?.() !== true) return;
  const digest = createHash("sha256")
    .update(
      JSON.stringify({
        name: definition.name,
        description: definition.description,
        systemPrompt: definition.systemPrompt,
        enableWriteTools: definition.enableWriteTools,
        enableMcpTools: definition.enableMcpTools,
      }),
    )
    .digest("hex")
    .slice(0, 16);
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
    `subagent-def-${definition.name}-${digest}`,
    beforeSend,
  );
}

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

function normalizeDurableOutcome(record) {
  const state = record?.state ?? "running";
  if (state === "starting" || state === "running" || state === "stopping") {
    return {
      state: "running",
      durable: true,
      workspaceMode: record?.workspace_mode,
      workspaceCwd: record?.workspace_cwd,
      turnSeq: record?.turn_seq,
    };
  }
  if (state === "idle") {
    return {
      state: "completed",
      durable: true,
      report: record?.last_report ?? "",
      workspaceMode: record?.workspace_mode,
      workspaceCwd: record?.workspace_cwd,
      turnSeq: record?.turn_seq,
    };
  }
  if (state === "cancelled" || state === "killed") {
    return {
      state: "cancelled",
      durable: true,
      report: record?.last_report ?? "",
      error: record?.last_error ?? undefined,
    };
  }
  return {
    state: "failed",
    durable: true,
    error: record?.last_error ?? `subagent entered state ${state}`,
  };
}

export async function waitDurableSubagent(
  facade,
  subagentId,
  waitSeconds,
  { signal, beforeSend } = {},
) {
  const boundedSec = Math.max(
    0,
    Math.min(
      waitSeconds === undefined ? MAX_DURABLE_SYNC_WAIT_SECONDS : waitSeconds,
      MAX_DURABLE_SYNC_WAIT_SECONDS,
    ),
  );
  const deadline = Date.now() + boundedSec * 1000;
  let last = await readDurableSubagent(facade, subagentId, { beforeSend });
  while (
    !signal?.aborted &&
    Date.now() < deadline &&
    (last?.state === "starting" || last?.state === "running")
  ) {
    const remaining = Math.max(50, Math.min(POLL_INTERVAL_MS, deadline - Date.now()));
    await waitOrAbort(remaining, signal);
    if (signal?.aborted) break;
    last = await readDurableSubagent(facade, subagentId, { beforeSend });
  }
  return normalizeDurableOutcome(last);
}

export async function startDurableSubagent(
  facade,
  { typeName, role, prompt, description, workspace, background, model, waitSeconds },
  { signal, beforeSend } = {},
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
  const op = `subagent-start-${randomUUID()}`;
  const started = await callCowboyExecute(
    facade,
    "subagents.start",
    {
      type_name: typeName,
      role,
      prompt,
      ...(description ? { description } : {}),
      workspace,
      background: Boolean(background),
      ...(model ? { model } : {}),
    },
    op,
    beforeSend,
  );
  const subagentId = started?.subagent_id ?? started?.id;
  if (!isDurableSubagentId(subagentId)) {
    throw new ToolError("Controller did not return a valid durable subagent_id.");
  }
  if (background || waitSeconds === 0) {
    return {
      subagentId,
      outcome: {
        state: "running",
        durable: true,
        background: Boolean(background),
        workspaceMode: workspace,
        workspaceCwd: started?.workspace_cwd,
      },
    };
  }
  const outcome = await waitDurableSubagent(facade, subagentId, waitSeconds, {
    signal,
    beforeSend,
  });
  return { subagentId, outcome };
}

export async function sendDurableSubagentMessage(
  facade,
  { subagentId, message, waitSeconds, background },
  { signal, beforeSend } = {},
) {
  if (facade.extensions?.supportsDurableSubagents?.() !== true) {
    throw new ToolError("Durable subagents are not enabled on this Controller/Machine.");
  }
  const op = `subagent-send-${randomUUID()}`;
  await callCowboyExecute(
    facade,
    "subagents.send",
    { subagent_id: subagentId, message },
    op,
    beforeSend,
  );
  if (background || waitSeconds === 0) {
    return { state: "running", durable: true, background: Boolean(background) };
  }
  return await waitDurableSubagent(facade, subagentId, waitSeconds, { signal, beforeSend });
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
  return normalizeDurableOutcome(res);
}

export async function killDurableSubagent(facade, subagentId, { beforeSend } = {}) {
  const op = `subagent-kill-${randomUUID()}`;
  const res = await callCowboyExecute(
    facade,
    "subagents.kill",
    { subagent_id: subagentId },
    op,
    beforeSend,
  );
  return res;
}
