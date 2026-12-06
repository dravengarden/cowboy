import type { CallApproval } from "../../callApproval";
import { attentionOwner, permissionAttention, callAttention } from "./attentionRequests";
import type { PendingPermission } from "../../derive";

export function permission(sessionId: string, seq = 1, overrides: Partial<PendingPermission> = {}) {
  return permissionAttention(attentionOwner(sessionId), {
    seq,
    requestId: "request",
    requestKind: "permission",
    title: "git status --short",
    elicitation: null,
    options: [
      { optionId: "yes", name: "Yes", kind: "allow_once" },
      { optionId: "no", name: "No", kind: "reject_once" },
    ],
    ...overrides,
  });
}

export function call(sessionId: string, overrides: Partial<CallApproval> = {}) {
  return callAttention(attentionOwner(sessionId), {
    schema: 1,
    caller: "codex",
    reason: "calls_disabled",
    requests: 1,
    agents: ["claude-code"],
    items: [{ agent: "claude-code", purpose: "review", summary: "Review" }],
    request_ids: ["r1"],
    prompt_revision: 1,
    ttl_ms: 20_000,
    ...overrides,
  });
}
