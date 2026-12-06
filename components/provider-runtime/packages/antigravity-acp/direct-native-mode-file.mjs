import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isUnrestrictedMode } from "./plan-gate.mjs";

export const DIRECT_NATIVE_MODE_FILE_ENV = "COWBOY_DIRECT_NATIVE_MODE_FILE";

export function readDirectNativeMode(path) {
  try {
    const state = JSON.parse(readFileSync(path, "utf8"));
    return (
      state?.schema === 1 &&
      state.mode === "writable" &&
      Number.isSafeInteger(state.generation) &&
      state.generation >= 0
    );
  } catch {
    return false;
  }
}

function replaceModeFile(path, mode, generation) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ schema: 1, mode, generation }), {
      flag: "wx",
      mode: 0o600,
    });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function verifyHookConfig(config) {
  const group = config?.["cowboy-facade-gate"];
  const matchers = group?.PreToolUse;
  const gate = matchers?.[0];
  const hook = gate?.hooks?.[0];
  if (
    !group ||
    Object.keys(config).length !== 1 ||
    Object.keys(group).length !== 1 ||
    !Array.isArray(matchers) ||
    matchers.length !== 1 ||
    gate?.matcher !== "*" ||
    Object.keys(gate).length !== 2 ||
    !Array.isArray(gate.hooks) ||
    gate.hooks.length !== 1 ||
    hook?.type !== "command" ||
    hook.command !== "agy-hook" ||
    !Number.isSafeInteger(hook.timeout) ||
    hook.timeout <= 0 ||
    Object.keys(hook).length !== 3
  ) {
    throw new Error("invalid PreToolUse gate");
  }
}

export class DirectNativeModeFile {
  #validated = false;

  constructor(directory) {
    this.path = join(directory, "direct-native-mode.json");
    this.owner = undefined;
    this.write(false, 0);
  }

  get validated() {
    return this.#validated;
  }

  write(writable, generation) {
    replaceModeFile(this.path, writable && this.#validated ? "writable" : "plan", generation);
  }

  validate(hooksPath, shim, env) {
    const probePath = `${this.path}.${randomUUID()}.probe`;
    try {
      verifyHookConfig(JSON.parse(readFileSync(hooksPath, "utf8")));
      for (const [mode, name, args, expected] of [
        [undefined, "write_file", {}, { decision: "deny", reason: "plan_mode_refused" }],
        ["plan", "invoke_subagent", { TypeName: "research" }, { decision: "allow" }],
        ["plan", "run_command", {}, { decision: "deny", reason: "plan_mode_refused" }],
        ["plan", "schedule", {}, { decision: "deny", reason: "plan_mode_refused" }],
        ["plan", "mcp_cowboy_cowboy_execute", {}, { decision: "force_ask" }],
        ["writable", "write_file", {}, { decision: "allow" }],
        ["writable", "invoke_subagent", {}, { decision: "allow" }],
        ["writable", "schedule", {}, { decision: "allow" }],
        [
          "writable",
          "browser_subagent",
          {},
          { decision: "deny", reason: "builtin_orchestration_disabled" },
        ],
      ]) {
        if (mode) replaceModeFile(probePath, mode, 0);
        const result = spawnSync(shim, {
          env: { ...env, [DIRECT_NATIVE_MODE_FILE_ENV]: probePath },
          input: JSON.stringify({ toolCall: { name, args } }),
          encoding: "utf8",
          timeout: 5000,
          maxBuffer: 64 * 1024,
        });
        if (result.status !== 0) throw new Error(`hook probe failed for ${name}`);
        const decision = JSON.parse(result.stdout);
        if (
          decision?.decision !== expected.decision ||
          decision.reason !== expected.reason ||
          "overwrite" in decision
        ) {
          throw new Error(`unexpected hook decision for ${name}`);
        }
      }
      this.#validated = true;
    } catch (error) {
      throw new Error(`hook_configuration_invalid: ${error.message}`, { cause: error });
    } finally {
      rmSync(probePath, { force: true });
    }
  }
}

export function syncDirectNativeMode(
  proxy,
  owner = proxy.directNativeModeFile.owner,
  { opening = false } = {},
) {
  const file = proxy.directNativeModeFile;
  if (owner !== file.owner) return;
  const generation = proxy.planGate.modeGeneration(owner);
  const writable =
    !opening &&
    !proxy.closing &&
    typeof owner === "string" &&
    isUnrestrictedMode(proxy.effectiveMode(owner)) &&
    (proxy.directNativePermissionMode === "bypassPermissions" ||
      isUnrestrictedMode(proxy.directNativePermissionMode)) &&
    ![...proxy.pending.values()].some(({ method }) =>
      ["session/new", "session/load", "session/resume"].includes(method),
    );
  try {
    file.write(writable, generation);
  } catch (error) {
    try {
      rmSync(file.path, { force: true });
    } finally {
      proxy.terminate();
    }
    throw error;
  }
}

export function beginDirectNativeSessionOpen(proxy, method, sessionId) {
  const file = proxy.directNativeModeFile;
  const previousOwner = file.owner;
  if (method === "session/new" || typeof sessionId !== "string") {
    file.owner = undefined;
    syncDirectNativeMode(proxy);
  } else {
    file.owner = sessionId;
    syncDirectNativeMode(proxy, sessionId, { opening: true });
  }
  if (method === "session/new" || previousOwner !== sessionId) {
    proxy.invalidateModeFamily(previousOwner, "The session is changing.");
  }
}
