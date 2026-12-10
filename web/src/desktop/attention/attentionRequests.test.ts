import { expect, test } from "bun:test";
import type { Envelope, SessionMeta } from "../../protocol";
import type { State } from "../../store/types";
import {
  attentionOwner,
  callAttention,
  permissionsForOwner,
  type PermissionAttention,
} from "./attentionRequests";
import { classifyApprovalRisk, permissionRisk, permissionSubject } from "./approvalRisk";
import { createPermissionProjection } from "./useAttentionSources";
import type { CallApproval } from "../../callApproval";

const ask = (
  session_id: string,
  seq: number,
  request_id: string,
  title: string,
  tool_call = {},
): Envelope => ({
  session_id,
  seq,
  request_id,
  kind: "permission_request",
  tool_call: { title, ...tool_call },
  options: [{ optionId: "yes", name: "Yes", kind: "allow_once" }],
});

test("risk is conservative for unknown, shell mutation and production effects", () => {
  for (const command of ["git status --short", "cat README.md", "ls -la", "rg TODO src | head -10"])
    expect(classifyApprovalRisk(command)).toBe("read");
  for (const command of [
    "",
    "do-work",
    "sudo ls",
    "cat file > output",
    "ls && rm x",
    "find . -exec touch {} ;",
    "git diff --output=patch",
    "journalctl --vacuum-size=1G",
    "journalctl --update-catalog",
    "rg --pre=helper text",
    "ls $(touch x)",
    "python --tools read-only",
  ])
    expect(classifyApprovalRisk(command)).toBe("write");
  for (const command of ["deploy staging", "kubectl apply -f prod", "terraform apply"])
    expect(classifyApprovalRisk(command)).toBe("production");
  expect(permissionRisk("ls", { risk: "new-tier" })).toBe("write");
  expect(permissionRisk("describe operation", { _cowboy: { risk: "read-only" } })).toBe("read");
  expect(permissionRisk("ls prod", { risk: "read" })).toBe("production");
  expect(permissionSubject("Run check", { rawInput: { command: "git status\nls" } })).toBe(
    "git status\nls",
  );
});

test("envelope ownership and sequence fence retained requests, even with native subagent metadata", () => {
  const owner = attentionOwner("parent");
  const records: Envelope[] = [
    ask("parent", 1, "old", "cat old"),
    { session_id: "parent", seq: 2, kind: "update", update: { sessionUpdate: "context_cleared" } },
    ask("parent", 3, "new", "Read file", {
      rawInput: { command: "cat new" },
      _cowboy: { subagent: { sessionId: "native-child", title: "Explore" } },
    }),
    ask("child", 4, "foreign", "deploy"),
  ];
  const rows = permissionsForOwner(owner, records);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.owner.sessionId).toBe("parent");
  expect(rows[0]?.item.subagentId).toBe("native-child");
  expect(rows[0]?.subject).toBe("cat new");
  expect(rows[0]?.risk).toBe("read");
});

test("cold foreign owners remain counted and pinned; cached replica details do not become actionable", () => {
  const metadata = (id: string, count: number): SessionMeta => ({
    id,
    title: id,
    cwd: ".",
    provider: "codex",
    status: "busy",
    attention: { approvals: count, questions: 0 },
  });
  const parent = metadata("parent", 1);
  const child = { ...metadata("child", 1), parent_session_id: "parent" };
  const other = metadata("other", 1);
  const sessions = [parent, child, other];
  const state = {
    sessions,
    sessionsById: new Map(sessions.map((row) => [row.id, row])),
    sessionsSource: "live",
    timelines: new Map([
      ["parent", [ask("parent", 1, "own", "ls")]],
      ["other", [ask("other", 1, "r", "ls")]],
    ]),
    transcriptSources: new Map([
      ["parent", { source: "live", syncedAt: 10 }],
      ["other", { source: "replica", syncedAt: 10 }],
    ]),
  } as unknown as State;
  const projection = createPermissionProjection()(state, new Set(["parent"]));
  expect(projection.pins).toEqual(["parent", "child", "other"]);
  expect(projection.requests.map((request) => [request.owner.sessionId, request.kind])).toEqual([
    ["parent", "permission"],
    ["child", "unavailable"],
    ["other", "unavailable"],
  ]);
  expect(projection.requests[1]?.owner.who).toContain("child of parent");
  expect((projection.requests[0] as PermissionAttention).item.requestId).toBe("own");
});

test("authoritative count removal fences an older retained permission without guessing its id", () => {
  const owner: SessionMeta = {
    id: "s",
    title: "Session",
    provider: "codex",
    cwd: ".",
    status: "busy",
    attention: { approvals: 1, questions: 0 },
  };
  const snapshot = (row: SessionMeta) =>
    ({
      sessions: [row],
      sessionsById: new Map([[row.id, row]]),
      sessionsSource: "live",
      timelines: new Map([[row.id, [ask(row.id, 1, "r", "ls")]]]),
      transcriptSources: new Map([[row.id, { source: "live", syncedAt: 10 }]]),
    }) as unknown as State;
  const project = createPermissionProjection();
  const visible = new Set(["s"]);
  expect(project(snapshot(owner), visible).requests).toHaveLength(1);
  const { attention: _retired, ...withoutAttention } = owner;
  expect(project(snapshot(withoutAttention), visible).requests).toEqual([]);
});

test("call identity binds the exact presented revision, not its TTL refresh", () => {
  const owner = attentionOwner("parent");
  const approval: CallApproval = {
    schema: 1,
    caller: "codex",
    reason: "calls_disabled",
    requests: 1,
    agents: ["claude-code"],
    items: [{ agent: "claude-code", purpose: "review", summary: "Review the changes" }],
    request_ids: ["req-1"],
    prompt_revision: 1,
    ttl_ms: 1_000,
  };
  const first = callAttention(owner, approval);
  expect(first.risk).toBe("read");
  expect(callAttention(owner, { ...approval, ttl_ms: 2_000 }).key).toBe(first.key);
  expect(
    callAttention(owner, { ...approval, request_ids: ["req-2"], prompt_revision: 2 }).key,
  ).not.toBe(first.key);
  expect(callAttention(attentionOwner("other"), approval).key).not.toBe(first.key);
  expect(
    callAttention(owner, {
      ...approval,
      items: [{ agent: "x", purpose: "unknown", summary: "Unknown" }],
    }).risk,
  ).toBe("write");
});


test("the attention owner points to the live continuation rather than the original creator", () => {
  const current: SessionMeta = { id: "new", title: "New agent", provider: "codex", cwd: "/tmp", status: "running" };
  const child: SessionMeta = {
    ...current, id: "child", title: "Child", status: "busy",
    parent_session_id: "old", sidebar_parent_id: "new",
  };
  const owner = attentionOwner(child.id, child, current);
  expect(owner.parentId).toBe("new");
  expect(owner.who).toBe("Child · child of New agent");
});
