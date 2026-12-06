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

function persistentReason(name, rawInput) {
  if (name === "run_command") return rawInput?.IsDaemon === true ? "daemon" : undefined;
  if (name === "schedule") return "schedule";
  if (name === "swarm")
    return (rawInput?.action ?? rawInput?.Action) === "add" ? "swarm" : undefined;
  if (name === "run_workflow" && rawInput !== undefined)
    return !(Number(rawInput?.WaitMsBeforeAsync) > 0) ? "workflow" : undefined;
  return undefined;
}

export function pinDirectNativeActivity(proxy, sessionId) {
  if (typeof sessionId !== "string" || proxy.closing || proxy.directNativePinned) return;
  proxy.directNativePinned = true;
  proxy.client({
    jsonrpc: "2.0",
    method: "_cowboy/direct_native_activity",
    params: { sessionId, state: "active" },
  });
}

export function releaseDirectNativeActivity(proxy, sessionId) {
  proxy.directNativePinned = false;
  proxy.directNativeOpenTools.clear();
  proxy.directNativePinReasons.clear();
  proxy.client({
    jsonrpc: "2.0",
    method: "_cowboy/direct_native_activity",
    params: { sessionId, state: "idle" },
  });
}

function markIndeterminate(proxy, owner, reason) {
  proxy.directNativePinReasons.add(reason);
  pinDirectNativeActivity(proxy, owner);
}

function observeBackgroundTool(proxy, sessionId, owner, turn, update) {
  if (!["tool_call", "tool_call_update"].includes(update.sessionUpdate)) return false;
  const id = update.toolCallId;
  const active = proxy.directNativeOpenTools;
  const key = typeof id === "string" ? `${sessionId}\u0000${id}` : undefined;
  const tracked = active.has(key);
  const { name, rawInput } = directNativeToolProvenance(
    update,
    active.get(key) ?? (sessionId === owner ? turn?.tools.get(id) : undefined),
  );
  const action = rawInput?.action ?? rawInput?.Action;
  const cleanup =
    (name === "swarm" && action === "kill") ||
    (name === "manage_subagents" && action === "kill_all");
  const reason =
    persistentReason(name, rawInput) ??
    (name === "run_workflow" && rawInput === undefined && TERMINAL.has(update.status)
      ? "workflow"
      : undefined);
  if (
    reason &&
    update.status !== "failed" &&
    update.status !== "cancelled" &&
    proxy.allows(name, owner, rawInput)
  ) {
    markIndeterminate(proxy, owner, reason);
  }
  if (cleanup && update.status === "completed") {
    if (name === "swarm") proxy.directNativePinReasons.delete("swarm");
    const cleaned = name === "swarm" ? "swarm" : "invoke_subagent";
    for (const [handle, tool] of active) {
      if (tool.name === cleaned) active.delete(handle);
    }
  }
  if (!BACKGROUND_CAPABLE.has(name) && !cleanup && !tracked && name !== "manage_subagents")
    return false;
  if (TERMINAL.has(update.status)) active.delete(key);
  else if (key === undefined || (!tracked && active.size >= MAX_OPEN_TOOLS)) {
    markIndeterminate(proxy, owner, "overflow");
  } else active.set(key, { name, rawInput });
  return tracked || (cleanup && update.status === "completed");
}

export function settleDirectNativeActivity(proxy, sessionId) {
  if (proxy.directNativeModeFile.owner !== sessionId) return;
  if (proxy.directNativeOpenTools.size || proxy.directNativePinReasons.size) {
    pinDirectNativeActivity(proxy, sessionId);
  } else if (proxy.directNativePinned && !proxy.turns.size && !proxy.reservedTurns.size) {
    releaseDirectNativeActivity(proxy, sessionId);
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
  const reserved = proxy.reservedTurns.has(owner) || proxy.reservedTurns.has(sessionId);
  if (
    reserved &&
    !turn &&
    !proxy.directNativeOpenTools.has(`${sessionId}\u0000${update.toolCallId}`)
  )
    return;
  const accounted = observeBackgroundTool(proxy, sessionId, owner, turn, update);
  if (turn) return;
  if (!accounted) markIndeterminate(proxy, owner, "unsolicited");
  settleDirectNativeActivity(proxy, owner);
}
