import { isUnrestrictedMode } from "./plan-gate.mjs";
import { readDirectNativeMode } from "./direct-native-mode-file.mjs";

export const DIRECT_NATIVE = "direct-native";
export const DIRECT_NATIVE_PROFILE_ENV = "COWBOY_HOOK_PROFILE";

export const DIRECT_NATIVE_MUTATING = new Set(["write_file", "edit_file", "run_command"]);
const READ_ONLY = new Set(["read_file", "update_steps", "ask_question", "search_web"]);
const URL_FETCH = new Set(["read_url_content", "view_content_chunk"]);
const ORCHESTRATION = new Set([
  "invoke_subagent",
  "define_subagent",
  "manage_subagents",
  "send_message",
  "swarm",
  "post_message",
  "read_board",
  "swarm_wait",
  "claim_next",
  "run_workflow",
  "schedule",
  "execute_url",
  "browser_subagent",
  "open_browser_url",
  "capture_browser_screenshot",
]);
const COWBOY_TOOL = /^mcp_cowboy_[A-Za-z0-9_-]{1,64}(?![\s\S])/u;

export function directNativeDecision(
  name,
  { writable, urlFetchConfined, urlArgumentsValid = true, urlDenial, confinementDenial },
) {
  const deny = (reason) => ({ decision: "deny", reason });
  if (DIRECT_NATIVE_MUTATING.has(name)) {
    return writable ? { decision: "force_ask" } : deny("plan_mode_refused");
  }
  // The checked-in preflight does not establish the complete read-action schema.
  if (name === "manage_task") {
    return deny(writable ? "manage_task_mutation_denied" : "plan_mode_refused");
  }
  if (ORCHESTRATION.has(name)) return deny("builtin_orchestration_disabled");
  if (URL_FETCH.has(name)) {
    if (!urlFetchConfined) return deny(confinementDenial);
    if (name === "read_url_content" && !urlArgumentsValid) return deny(urlDenial);
    return { decision: "allow" };
  }
  if (READ_ONLY.has(name) || (typeof name === "string" && COWBOY_TOOL.test(name))) {
    return { decision: "allow" };
  }
  return deny("unknown_tool_denied");
}

export function directNativePermission(proxy, id, request, sessionId, ownerId) {
  const { name, rawInput } = request.params?.toolCall ?? {};
  if (
    proxy.directNativeModeFile.owner !== ownerId ||
    !proxy.isKnownLiveSession(sessionId) ||
    !proxy.allows(name, sessionId, rawInput)
  ) {
    return proxy.rejectPermission(id, request, "direct_native_permission_refused");
  }
  return proxy.forwardAgentPermission(id, request, { sessionId, ownerId, stripStanding: true });
}

export function directNativeSwitchRefused(proxy, requested) {
  const owner = proxy.subagents.parentOf(requested.sessionId) ?? requested.sessionId;
  return (
    !isUnrestrictedMode(requested.mode) &&
    (isUnrestrictedMode(proxy.effectiveMode(owner)) ||
      proxy.directNativeModeFile.lastWritableOwner === owner)
  );
}

export function childConfinement({ write, mcp }) {
  return {
    fs: write ? "writable" : "read_only_separate",
    mcp: mcp ? (write ? "full" : "read_only_filtered") : "disabled",
  };
}

export function directNativePermissionOptions(options) {
  const standing = new Set(
    options.filter((option) => option?.kind === "allow_always").map((option) => option.optionId),
  );
  return options.filter((option) => !standing.has(option?.optionId));
}

export function answerDirectNativePermission(
  proxy,
  entry,
  ownerAnswer,
  { childOpen, modeValid, turnValid, currentTurn, selectedValid },
) {
  if (!modeValid) proxy.log("mode_generation_stale");
  const valid =
    !proxy.closing &&
    childOpen &&
    modeValid &&
    (turnValid || (entry.turn === undefined && currentTurn === undefined)) &&
    selectedValid &&
    proxy.directNativeModeFile.owner === entry.ownerId &&
    (!entry.nativeMutation || readDirectNativeMode(proxy.directNativeModeFile.path));
  const outcome = valid
    ? { outcome: "selected", optionId: ownerAnswer.optionId }
    : { outcome: "cancelled" };
  return proxy.agent({ jsonrpc: "2.0", id: entry.agyId, result: { outcome } });
}

export function claimDirectNativePermission(proxy, id) {
  const key = JSON.stringify(id);
  if (proxy.directNativePermissionIds.has(key)) return false;
  proxy.directNativePermissionIds.add(key);
  return true;
}

// A fresh announcement establishes new provenance. Updates can omit the name
// and arguments, but an explicit name change cannot inherit another tool's input.
export function directNativeToolProvenance(update, previous) {
  const prior = update.sessionUpdate === "tool_call_update" ? previous : undefined;
  const name = typeof update.name === "string" ? update.name : prior?.name;
  return {
    name,
    rawInput: Object.hasOwn(update, "rawInput")
      ? update.rawInput
      : prior && name === prior.name
        ? prior.rawInput
        : undefined,
  };
}
