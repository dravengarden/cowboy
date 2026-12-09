// MCP request IDs belong to their transport. Only the Controller operation
// survives a reply loss. Never synthesize a logical vendor ID from arguments.
import { randomUUID } from "node:crypto";
import { ToolError, UncertainEffect } from "./facade-tools.mjs";
import { argsDigest } from "./plan-gate.mjs";

const MAX_INVOCATIONS = 128;
const STATUSES = new Set([
  "starting",
  "running",
  "stopping",
  "completed",
  "failed",
  "expired",
  "stopped",
  "interrupted",
]);

export function isCommandResponse(value) {
  return (
    typeof value?.command_id === "string" &&
    value.command_id.length > 0 &&
    STATUSES.has(value?.status)
  );
}

export function parseCommandReply(reply, action) {
  const text = (reply?.content ?? [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (reply?.isError) throw new ToolError(text || "Matrix MCP refused the command request.");
    return undefined;
  }
  if (parsed?.error?.code === "outcome_unknown") {
    if (action === "commands.start" || action === "commands.stop") {
      const error = new UncertainEffect(action);
      error.commandId = parsed.command_id;
      throw error;
    }
    throw new ToolError(parsed.error.message ?? parsed.error.code);
  }
  if (reply?.isError || parsed?.state === "error") {
    throw new ToolError(parsed?.error?.message ?? parsed?.error?.code ?? text);
  }
  return parsed?.value ?? parsed;
}

export class BackgroundCommandInvocations {
  constructor() {
    this.entries = new Map();
  }

  disconnect(streamId) {
    for (const entry of this.entries.values()) {
      if (entry.streamId === streamId) entry.disconnected = true;
    }
  }

  delivered(invocation) {
    if (invocation.entry?.reply) invocation.entry.delivered = true;
  }

  async start(sessionId, invocation, args, send, observe) {
    const digest = argsDigest(args, { stripSummary: false });
    if (digest === undefined) throw new ToolError("Invalid background command arguments.");
    const streamId = invocation?.streamId;
    const key =
      invocation?.id === undefined
        ? randomUUID()
        : JSON.stringify([sessionId, streamId, invocation.id]);
    let entry = this.entries.get(key);
    if (entry && entry.digest !== digest) {
      throw new ToolError("Conflicting background command arguments for this invocation.");
    }
    if (!entry) {
      const unresolved = [...this.entries].find(
        ([, candidate]) =>
          candidate.sessionId === sessionId &&
          candidate.digest === digest &&
          candidate.streamId !== streamId &&
          !candidate.delivered &&
          (candidate.uncertain || candidate.disconnected),
      );
      if (unresolved) {
        const [oldKey, previous] = unresolved;
        this.entries.delete(oldKey);
        this.entries.set(key, previous);
        previous.streamId = streamId;
        previous.disconnected = false;
        entry = previous;
      }
    }
    if (entry) {
      if (invocation) invocation.entry = entry;
      // A same-stream duplicate shares the original request. Cross-stream
      // recovery observes the durable receipt before reporting an outcome.
      if (entry.delivered) return entry.reply;
      if (entry.inFlight) {
        try {
          await entry.inFlight;
        } catch {
          // A missing reply still requires observation under the same ID.
        }
      }
      if (!entry.reconciling) {
        entry.reconciling = this.reconcile(entry, observe).finally(() => {
          entry.reconciling = undefined;
        });
      }
      return await entry.reconciling;
    }

    if (this.entries.size >= MAX_INVOCATIONS) {
      const settled = [...this.entries].find(([, candidate]) => candidate.delivered);
      if (!settled) throw new ToolError("Too many unresolved background command receipts.");
      this.entries.delete(settled[0]);
    }
    entry = { sessionId, streamId, digest, operation: `bg-start-${randomUUID()}` };
    if (invocation) invocation.entry = entry;
    this.entries.set(key, entry);
    entry.inFlight = send(entry.operation);
    try {
      const reply = await entry.inFlight;
      if (!isCommandResponse(reply)) {
        entry.uncertain = true;
        throw new ToolError(
          `Malformed background command reply; check receipt ${entry.operation}.`,
        );
      }
      entry.reply = reply;
      if (!invocation) entry.delivered = true;
      return reply;
    } catch (error) {
      if (error instanceof UncertainEffect || entry.disconnected) {
        entry.uncertain = true;
        entry.commandId = error.commandId;
      } else if (!entry.uncertain) {
        // Drop positively refused operations to let genuinely new calls proceed.
        for (const [entryKey, value] of this.entries) {
          if (value === entry) this.entries.delete(entryKey);
        }
      }
      throw error;
    } finally {
      entry.inFlight = undefined;
    }
  }

  async reconcile(entry, observe) {
    try {
      const command = await observe(entry.operation, entry.commandId ?? entry.reply?.command_id);
      if (isCommandResponse(command) && command.status !== "starting") {
        entry.reply = command;
        return command;
      }
    } catch {
      // A failed read is not evidence of non-admission.
    }
    entry.uncertain = true;
    throw new ToolError(`Background command receipt remains unresolved (${entry.operation}).`);
  }
}
