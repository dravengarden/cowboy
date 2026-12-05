// A process-local ACP stand-in: no execution connection, facade or model.
// The real installed hook decides whether a native mutation may be requested.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const send = (frame) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...frame })}\n`);
const hook = (name, args) =>
  JSON.parse(
    spawnSync("agy-hook", {
      input: JSON.stringify({ toolCall: { name, args } }),
      encoding: "utf8",
    }).stdout,
  );
const log = join(process.env.HOME, ".gemini", "antigravity-cli", "log");
mkdirSync(log, { recursive: true });
writeFileSync(join(log, `acp-server-20261205_000000-${process.pid}.log`), "");
const sessionId = "native-fixture";
let pending;
for await (const line of createInterface({ input: process.stdin })) {
  const frame = JSON.parse(line);
  if (frame.method === "initialize") {
    send({
      id: frame.id,
      result: {
        protocolVersion: 1,
        cwd: process.cwd(),
        home: process.env.HOME,
        path: process.env.PATH,
        profile: process.env.COWBOY_HOOK_PROFILE,
        descriptor: process.env.COWBOY_EXECUTION_DESCRIPTOR ?? null,
        mode: JSON.parse(readFileSync(process.env.COWBOY_DIRECT_NATIVE_MODE_FILE, "utf8")).mode,
      },
    });
  } else if (["session/new", "session/load", "session/resume"].includes(frame.method)) {
    send({
      id: frame.id,
      result: {
        sessionId,
        modes: { currentModeId: "default" },
        seen: frame.params,
        initialPolicy: hook("write_file", {}).reason,
      },
    });
  } else if (frame.method === "session/prompt") {
    const rawInput = { path: "native.txt", content: "native fixture\n" };
    const decision = hook("write_file", rawInput);
    const toolCall = { name: "write_file", toolCallId: "native-write", rawInput, kind: "edit" };
    if (decision.decision !== "force_ask" || "overwrite" in decision) {
      send({
        id: frame.id,
        error: { code: -32603, message: "native tool policy is not writable" },
      });
      continue;
    }
    pending = { id: frame.id, rawInput, toolCall };
    send({
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          ...toolCall,
          status: "pending",
        },
      },
    });
    send({
      id: "native-permission",
      method: "session/request_permission",
      params: {
        sessionId,
        toolCall,
        options: [
          { kind: "allow_once", optionId: "once", name: "Allow once" },
          { kind: "allow_always", optionId: "always", name: "Allow always" },
          { kind: "reject_once", optionId: "reject", name: "Reject" },
        ],
      },
    });
  } else if (frame.id === "native-permission" && pending) {
    if (frame.result?.outcome?.optionId === "once") {
      writeFileSync(pending.rawInput.path, pending.rawInput.content);
      send({
        method: "session/update",
        params: {
          sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            ...pending.toolCall,
            status: "completed",
          },
        },
      });
    }
    send({ id: pending.id, result: { stopReason: "end_turn" } });
    pending = undefined;
  }
}
