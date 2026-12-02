// Stage 3 Cowboy-Hosted Swarm bridge over Cowboy MCP (`cowboy_read` / `cowboy_execute`).
// Exposes two compact facade tools (`Swarm` and `SwarmBoard`) to Antigravity
// coordinators and depth-1 / depth-2 Swarm workers.
import { createHash } from "node:crypto";
import { ToolError } from "./facade-tools.mjs";

const MUTATING_SWARM_ACTIONS = new Set([
  "add",
  "model",
  "kill",
  "stop",
  "resume",
  "title",
  "plan",
  "close",
]);

function deterministicOp(prefix, payload) {
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 24);
  return `${prefix}-${digest}`;
}

function invocationKey(turnNonce, callId) {
  const nonce = typeof turnNonce === "string" && turnNonce.length > 0 ? turnNonce : "turn";
  const cid =
    (typeof callId === "string" && callId.length > 0) ||
    (typeof callId === "number" && Number.isFinite(callId))
      ? String(callId)
      : `${Date.now()}`;
  return { nonce, cid };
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

async function callCowboyRead(facade, code, beforeSend) {
  if (!facade.extensions?.has("cowboy_read")) {
    throw new ToolError("Swarm requires Cowboy MCP (cowboy_read is unavailable).");
  }
  if (typeof beforeSend === "function") beforeSend();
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

async function callCowboyExecute(facade, action, args, operation, beforeSend) {
  if (!facade.extensions?.has("cowboy_execute")) {
    throw new ToolError("Swarm requires Cowboy MCP (cowboy_execute is unavailable).");
  }
  if (typeof beforeSend === "function") beforeSend();
  const payload = operation ? { action, arguments: args, operation } : { action, arguments: args };
  const reply = await facade.extensions.call(
    facade.connection,
    "cowboy_execute",
    payload,
    beforeSend ? { beforeSend } : undefined,
  );
  const parsed = parseMcpJson(reply, action);
  if (parsed?.state === "error" || parsed?.error) {
    const msg = parsed?.error?.message ?? parsed?.message ?? `${action} failed`;
    throw new ToolError(String(msg));
  }
  return parsed?.value ?? parsed;
}

/** Handle the `Swarm` facade tool (roster & lifecycle management). */
export async function handleSwarmTool(facade, args, { turnNonce, callId, beforeSend } = {}) {
  const action = typeof args?.action === "string" ? args.action.trim() : "";
  if (!action) {
    throw new ToolError(
      "Swarm requires action: 'status' | 'models' | 'add' | 'model' | 'kill' | 'stop' | 'resume' | 'title' | 'plan' | 'close'.",
    );
  }
  if (facade.swarmPolicy && facade.swarmPolicy.depth >= 2) {
    throw new ToolError("Depth-2 Swarm helpers cannot call Swarm management actions.");
  }
  if (action === "status") {
    const data = await callCowboyRead(facade, "return await cowboy.swarm.status();", beforeSend);
    return JSON.stringify(data, null, 2);
  }
  if (action === "models") {
    const data = await callCowboyRead(facade, "return await cowboy.swarm.models();", beforeSend);
    return JSON.stringify(data, null, 2);
  }
  if (!MUTATING_SWARM_ACTIONS.has(action)) {
    throw new ToolError(`Unknown Swarm action "${action}".`);
  }
  const key = invocationKey(turnNonce, callId);
  const { action: _ignored, ...rest } = args;
  const op = deterministicOp(`swm-${action}`, { ...key, action, args: rest });
  const data = await callCowboyExecute(facade, `swarm.${action}`, rest, op, beforeSend);
  return JSON.stringify(data, null, 2);
}

/** Handle the `SwarmBoard` facade tool (message board & task queue). */
export async function handleSwarmBoardTool(facade, args, { turnNonce, callId, beforeSend } = {}) {
  const action = typeof args?.action === "string" ? args.action.trim() : "";
  if (!action) {
    throw new ToolError("SwarmBoard requires action: 'post' | 'read' | 'claim' | 'complete_task'.");
  }
  const { action: _ignored, ...rest } = args;
  const key = invocationKey(turnNonce, callId);
  if (action === "read") {
    const op = deterministicOp("swm-read", { ...key, action, args: rest });
    const data = await callCowboyExecute(facade, "swarm.read", rest, op, beforeSend);
    return JSON.stringify(data, null, 2);
  }
  if (action === "claim") {
    const op = deterministicOp("swm-claim", { ...key, action, args: rest });
    const data = await callCowboyExecute(facade, "swarm.claim", rest, op, beforeSend);
    return JSON.stringify(data, null, 2);
  }
  if (action === "complete_task") {
    const op = deterministicOp("swm-complete", { ...key, action, args: rest });
    const data = await callCowboyExecute(facade, "swarm.complete_task", rest, op, beforeSend);
    return JSON.stringify(data, null, 2);
  }
  if (action === "post") {
    const op = deterministicOp("swm-post", { ...key, action, args: rest });
    const data = await callCowboyExecute(facade, "swarm.post", rest, op, beforeSend);
    return JSON.stringify(data, null, 2);
  }
  throw new ToolError(`Unknown SwarmBoard action "${action}".`);
}
