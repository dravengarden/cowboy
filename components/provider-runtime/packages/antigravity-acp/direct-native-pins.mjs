const EXECUTION_UPDATES = new Set([
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "plan",
]);

export function pinDirectNativeActivity(proxy, sessionId) {
  if (typeof sessionId !== "string" || proxy.closing) return;
  // The proxy must also not recycle itself at a vendor-reported "idle"
  // boundary while these native processes may still be running.
  proxy.directNativePinned = true;
  proxy.client({
    jsonrpc: "2.0",
    method: "_cowboy/direct_native_activity",
    params: { sessionId, state: "active" },
  });
}

export function observeDirectNativeActivity(proxy, { sessionId, update } = {}) {
  if (!EXECUTION_UPDATES.has(update?.sessionUpdate)) return;
  const owner = proxy.subagents.parentOf(sessionId) ?? sessionId;
  if (
    proxy.reservedTurns.has(sessionId) ||
    proxy.hasActiveReopen(owner) ||
    [...proxy.pending.values()].some(
      ({ method, params, sessionId: pendingSession }) =>
        method === "session/new" ||
        ((pendingSession ?? params?.sessionId) === sessionId &&
          ["session/prompt", "session/load", "session/resume"].includes(method)),
    )
  ) {
    return;
  }
  pinDirectNativeActivity(proxy, owner);
}
