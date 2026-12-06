import { directNativeToolProvenance } from "./direct-native-policy.mjs";

const EXECUTION_UPDATES = new Set([
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
]);
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const BACKGROUND_CAPABLE = new Set([
  "run_command",
  "invoke_subagent",
  "swarm",
  "run_workflow",
  "schedule",
]);
const MAX_OPEN_TOOLS = 1024;

function pinsImmediately(name, rawInput) {
  if (name === "run_command") return rawInput?.IsDaemon === true;
  if (name === "schedule") return true;
  if (name === "swarm") return (rawInput?.action ?? rawInput?.Action) === "add";
  if (name === "run_workflow") return !(Number(rawInput?.WaitMsBeforeAsync) > 0);
  return false;
}

export function pinDirectNativeActivity(proxy, sessionId) {
  if (typeof sessionId !== "string" || proxy.closing || proxy.directNativePinned) return;
  // We cannot prove a native daemon or autonomous task stopped from an
  // ordinary prompt result. Retain this pin until a clean session close.
  proxy.directNativePinned = true;
  proxy.client({
    jsonrpc: "2.0",
    method: "_cowboy/direct_native_activity",
    params: { sessionId, state: "active" },
  });
}

export function releaseDirectNativeActivity(proxy, sessionId) {
  proxy.directNativePinned = false;
  proxy.client({
    jsonrpc: "2.0",
    method: "_cowboy/direct_native_activity",
    params: { sessionId, state: "idle" },
  });
}

function observeBackgroundTool(proxy, sessionId, owner, turn, update) {
  if (!["tool_call", "tool_call_update"].includes(update.sessionUpdate)) return;
  const id = update.toolCallId;
  const active = (turn.directNativeOpenTools ??= new Map());
  // Native children have their own ACP session IDs; tool call IDs are
  // session-scoped, even when the parent prompt is still in progress.
  const key = typeof id === "string" ? `${sessionId}\u0000${id}` : undefined;
  const { name, rawInput } = directNativeToolProvenance(
    update,
    active.get(key) ?? (sessionId === owner ? turn.tools.get(id) : undefined),
  );
  if (!BACKGROUND_CAPABLE.has(name)) {
    active.delete(key);
    return;
  }
  if (
    pinsImmediately(name, rawInput) &&
    update.status !== "failed" &&
    update.status !== "cancelled" &&
    proxy.allows(name, owner, rawInput)
  ) {
    pinDirectNativeActivity(proxy, owner);
  }
  if (key === undefined) return;
  if (TERMINAL.has(update.status)) active.delete(key);
  else if (active.has(key) || active.size < MAX_OPEN_TOOLS) active.set(key, { name, rawInput });
  else turn.directNativeOpenToolsOverflow = true;
}

export function settleDirectNativeActivity(proxy, sessionId, turn) {
  if (
    proxy.directNativeModeFile.owner === sessionId &&
    (turn?.directNativeOpenTools?.size || turn?.directNativeOpenToolsOverflow)
  ) {
    pinDirectNativeActivity(proxy, sessionId);
  }
}

export function observeDirectNativeActivity(proxy, { sessionId, update } = {}) {
  if (!EXECUTION_UPDATES.has(update?.sessionUpdate)) return;
  // The direct-native worker is dedicated to one opened root. Native
  // children need not be registered with the (remote-only) Subagents class.
  const owner = proxy.directNativeModeFile.owner;
  if (typeof owner !== "string" || typeof sessionId !== "string") return;
  // Historical tool announcements and messages on open are not execution.
  if (
    proxy.hasActiveReopen(owner) ||
    [...proxy.pending.values()].some(({ method }) =>
      ["session/new", "session/load", "session/resume"].includes(method),
    )
  )
    return;
  const turn = proxy.turns.get(owner) ?? proxy.turns.get(sessionId);
  if (turn) {
    observeBackgroundTool(proxy, sessionId, owner, turn, update);
    return;
  }
  if (proxy.reservedTurns.has(owner) || proxy.reservedTurns.has(sessionId)) return;
  pinDirectNativeActivity(proxy, owner);
}
