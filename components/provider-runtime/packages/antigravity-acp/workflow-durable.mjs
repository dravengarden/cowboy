// Stage 4 Target-hosted `run_workflow` bridge over Cowboy MCP (`cowboy_execute`).
// Exposes:
//   - `RunWorkflow` and `StopWorkflow` on root Antigravity sessions when `cowboyWorkflows` is enabled
//   - `Finish` on workflow child agent sessions (with pre-Finish clean-git check on writable worktrees)
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { ENV_POLICY, ToolError } from "./facade-tools.mjs";

const TURN_TAG_RE =
  /<cowboy_workflow_turn\b[^>]*\bturn_seq="(\d+)"[^>]*\btoken="([A-Za-z0-9_-]{8,128})"[^>]*>/;
const GIT_CHECK_TIMEOUT_MS = 15_000;

/**
 * Extract `{ turnSeq, turnToken }` from the `<cowboy_workflow_turn ...>` header
 * injected by Controller on each workflow child turn.
 */
export function parseWorkflowTurnHeader(text) {
  if (typeof text !== "string" || !text) return undefined;
  const match = TURN_TAG_RE.exec(text);
  if (!match) return undefined;
  const turnSeq = Number.parseInt(match[1], 10);
  const turnToken = match[2];
  if (!Number.isInteger(turnSeq) || turnSeq < 1 || !turnToken) return undefined;
  return { turnSeq, turnToken };
}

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

async function callCowboyExecute(facade, action, args, operation, beforeSend) {
  if (!facade.extensions?.has("cowboy_execute")) {
    throw new ToolError("Workflows require Cowboy MCP (cowboy_execute is unavailable).");
  }
  if (typeof beforeSend === "function") beforeSend();
  const reply = await facade.extensions.call(
    facade.connection,
    "cowboy_execute",
    { action, arguments: args, operation },
    beforeSend ? { beforeSend } : undefined,
  );
  const parsed = parseMcpJson(reply, action);
  if (parsed?.state === "error" || parsed?.error) {
    const code = parsed?.error?.code ? `[${parsed.error.code}] ` : "";
    const msg = parsed?.error?.message ?? parsed?.message ?? `${action} failed`;
    throw new ToolError(`${code}${String(msg)}`);
  }
  return parsed?.value ?? parsed;
}

/**
 * Run a short in-turn read-only git inspection on the child's Target worktree
 * before calling `workflows.agent_finish`, refusing to submit while uncommitted
 * changes exist or git verification fails, and capturing the verified 40-hex
 * `HEAD` SHA when clean.
 */
async function inspectWritableWorktreeGitState(facade, signal) {
  const script =
    'export PATH="$PATH:/run/current-system/sw/bin:/usr/bin:/bin"; ' +
    'if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then printf "NOT_GIT\\n"; exit 2; fi; ' +
    "status=$(git status --porcelain) || exit $?; " +
    'if [ -n "$status" ]; then printf "DIRTY\\n%s\\n" "$status"; exit 3; fi; ' +
    "head=$(git rev-parse --verify HEAD) || exit $?; " +
    'printf "CLEAN\\t%s\\n" "$head"';
  const processId = `cowboy-agy-${randomUUID()}`;
  const shell =
    typeof facade.shell === "string" && facade.shell.length > 0 ? facade.shell : "/bin/sh";
  const started = await facade.connection.call(
    "process/start",
    {
      processId,
      argv: [shell, "-c", script],
      cwd: pathToFileURL(facade.root).href,
      env: {},
      tty: false,
      pipeStdin: false,
      arg0: null,
      envPolicy: ENV_POLICY,
    },
    { signal, timeoutMs: GIT_CHECK_TIMEOUT_MS + 5_000 },
  );
  if (started?.processId !== processId) {
    throw new ToolError("git_verification_failed: Could not inspect git worktree before Finish.");
  }
  const buffers = [];
  let afterSeq = null;
  let exitCode = null;
  let exited = false;
  let closed = false;
  const deadline = Date.now() + GIT_CHECK_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const read = await facade.connection.call(
      "process/read",
      { processId, afterSeq, maxBytes: 32 * 1024, waitMs: 2_000 },
      { signal, timeoutMs: 10_000 },
    );
    for (const entry of read?.chunks ?? []) {
      if (afterSeq !== null && entry.seq <= afterSeq) {
        throw new ToolError("git_verification_failed: Repeated process/read chunk sequence.");
      }
      afterSeq = entry.seq;
      if (typeof entry.chunk === "string" && entry.chunk.length > 0) {
        buffers.push(Buffer.from(entry.chunk, "base64"));
      }
    }
    if (read?.exited) {
      exited = true;
      exitCode = read.exitCode;
    }
    if (read?.closed) {
      closed = true;
      break;
    }
    if (exited && (!read?.chunks || read.chunks.length === 0)) {
      break;
    }
  }
  const output = Buffer.concat(buffers).toString("utf8");
  const trimmed = output.trim();
  if (exitCode === 3 || trimmed.startsWith("DIRTY")) {
    const details = trimmed.split("\n").slice(1, 21).join("\n").trim();
    throw new ToolError(
      `uncommitted_changes: Commit all changes in your isolated worktree before calling Finish.\n${details}`,
    );
  }
  if (!exited && !closed) {
    throw new ToolError(
      "git_verification_failed: Timed out waiting for git status check before Finish.",
    );
  }
  if (exitCode !== 0 || !trimmed.startsWith("CLEAN\t")) {
    throw new ToolError(
      `git_verification_failed: Writable workflow Finish requires a clean Git worktree (exit=${String(exitCode)}).`,
    );
  }
  const sha = trimmed.slice("CLEAN\t".length).trim();
  if (!/^[0-9a-f]{40}$/i.test(sha)) {
    throw new ToolError(
      "git_verification_failed: Writable workflow Finish requires a verified 40-hex Git HEAD SHA.",
    );
  }
  return sha;
}

/** Handle the `RunWorkflow` facade tool on a root Antigravity session. */
export async function handleRunWorkflowTool(facade, args, { turnNonce, callId, beforeSend } = {}) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new ToolError("RunWorkflow expects an object with Script or ScriptPath.");
  }
  const script = typeof args.Script === "string" ? args.Script : args.script;
  const scriptPath = typeof args.ScriptPath === "string" ? args.ScriptPath : args.script_path;
  if ((script ? 1 : 0) + (scriptPath ? 1 : 0) !== 1) {
    throw new ToolError("RunWorkflow requires exactly one of Script or ScriptPath.");
  }
  const payload = {};
  if (script !== undefined) payload.script = script;
  if (scriptPath !== undefined) payload.script_path = scriptPath;
  if (typeof (args.Description ?? args.description) === "string") {
    payload.description = args.Description ?? args.description;
  }
  if (typeof (args.Cwd ?? args.cwd) === "string") {
    payload.cwd = args.Cwd ?? args.cwd;
  }
  const wfArgs = args.Args ?? args.args;
  if (wfArgs !== undefined) {
    if (!wfArgs || typeof wfArgs !== "object" || Array.isArray(wfArgs)) {
      throw new ToolError("RunWorkflow Args must be a JSON object.");
    }
    payload.args = wfArgs;
  }
  const waitMs = args.WaitMsBeforeAsync ?? args.wait_ms_before_async;
  if (waitMs !== undefined) payload.wait_ms_before_async = waitMs;
  const timeoutSeconds = args.TimeoutSeconds ?? args.timeout_seconds;
  if (timeoutSeconds !== undefined) payload.timeout_seconds = timeoutSeconds;

  const key = invocationKey(turnNonce, callId);
  const op = deterministicOp("wf-start", { ...key, payload });
  const data = await callCowboyExecute(facade, "workflows.start", payload, op, beforeSend);
  return JSON.stringify(data, null, 2);
}

/** Handle the `StopWorkflow` facade tool on a root Antigravity session. */
export async function handleStopWorkflowTool(facade, args, { turnNonce, callId, beforeSend } = {}) {
  const workflowId =
    typeof (args?.workflow_id ?? args?.WorkflowId) === "string"
      ? (args.workflow_id ?? args.WorkflowId).trim()
      : "";
  if (!workflowId) {
    throw new ToolError("StopWorkflow requires workflow_id.");
  }
  const payload = { workflow_id: workflowId };
  const reason = args?.reason ?? args?.Reason;
  if (typeof reason === "string" && reason.trim()) {
    payload.reason = reason.trim();
  }
  const key = invocationKey(turnNonce, callId);
  const op = deterministicOp("wf-stop", { ...key, payload });
  const data = await callCowboyExecute(facade, "workflows.stop", payload, op, beforeSend);
  return JSON.stringify(data, null, 2);
}

/** Handle the `Finish` facade tool on a Stage 4 workflow child session. */
export async function handleWorkflowFinishTool(
  facade,
  args,
  { workflowTurn, turnNonce, callId, beforeSend, signal } = {},
) {
  const policy = facade.workflowAgentPolicy;
  if (!policy) {
    throw new ToolError("Finish is only available inside a Stage 4 workflow child agent session.");
  }
  if (!args || typeof args !== "object" || Array.isArray(args) || !("result" in args)) {
    throw new ToolError("Finish requires a `result` property matching the requested output.");
  }
  if (!workflowTurn?.turnSeq || !workflowTurn?.turnToken) {
    throw new ToolError(
      "Active workflow turn token is missing; Finish can only be called during a workflow-dispatched turn.",
    );
  }
  // Writable workflow children ALWAYS verify clean git worktree + 40-hex HEAD
  // directly on the Target; never accept a caller-supplied or missing SHA.
  let headCommit;
  if (!policy.read_only) {
    headCommit = await inspectWritableWorktreeGitState(facade, signal);
  }
  const payload = {
    turn_seq: workflowTurn.turnSeq,
    turn_token: workflowTurn.turnToken,
    result: args.result,
    ...(headCommit ? { head_commit: headCommit } : {}),
  };
  const key = invocationKey(turnNonce, callId);
  const op = deterministicOp("wf-finish", {
    ...key,
    turn_seq: workflowTurn.turnSeq,
    result: args.result,
  });
  const data = await callCowboyExecute(facade, "workflows.agent_finish", payload, op, beforeSend);
  return JSON.stringify(data, null, 2);
}
