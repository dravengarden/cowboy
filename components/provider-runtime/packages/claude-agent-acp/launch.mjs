// The registry Claude adapter (used by claude-deepseek) needs only the signed
// executor profile's native disallowed tool. Ordinary launches import the
// same upstream entrypoint with unchanged arguments and environment.
import { spawn } from "node:child_process";
import { isAbsolute } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const EXECUTOR_FLAG = "--cowboy-delegation-profile=executor-v1";
const PRIVATE_CLI = "COWBOY_PRIVATE_DEEPSEEK_CLAUDE_CLI";

export function executorProfile(args) {
  const selected = args.filter((arg) => arg.startsWith("--cowboy-delegation-profile"));
  if (selected.length > 1 || (selected.length === 1 && selected[0] !== EXECUTOR_FLAG)) {
    throw new Error("Unsupported Matrix delegation profile");
  }
  return { executor: selected.length === 1, args: args.filter((arg) => arg !== EXECUTOR_FLAG) };
}

export function executorNativeArguments(args) {
  // Native inspection requests do not create a session.
  if (!args.includes("--print") && !args.includes("-p")) return args;
  // The pinned SDK passes disallowedTools on argv, not in initialize.
  const disallowed = new Set(["AskUserQuestion"]);
  const kept = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--disallowedTools" || arg.startsWith("--disallowedTools=")) {
      const value =
        arg === "--disallowedTools" ? args[++i] : arg.slice("--disallowedTools=".length);
      if (typeof value !== "string" || value.startsWith("--"))
        throw new Error("Invalid disallowed tools");
      for (const tool of value.split(",").filter(Boolean)) disallowed.add(tool);
    } else kept.push(arg);
  }
  return [...kept, "--disallowedTools", [...disallowed].join(",")];
}

async function main(args) {
  if (args[0] === "--cowboy-private-cli") {
    const executable = process.env[PRIVATE_CLI];
    if (!isAbsolute(executable ?? "")) throw new Error("Missing exact Claude executable");
    const env = { ...process.env };
    delete env[PRIVATE_CLI];
    // Preserve the original native executable for any child that uses it.
    env.CLAUDE_CODE_EXECUTABLE = executable;
    const child = spawn(executable, executorNativeArguments(args.slice(1)), {
      env,
      stdio: "inherit",
    });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      process.on(signal, () => child.kill(signal));
    }
    process.exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? 1));
    });
    return;
  }
  const selected = executorProfile(args);
  delete process.env[PRIVATE_CLI];
  if (selected.executor) {
    const executable = process.env.CLAUDE_CODE_EXECUTABLE;
    if (!isAbsolute(executable ?? "")) throw new Error("Missing exact Claude executable");
    process.env[PRIVATE_CLI] = executable;
    process.env.CLAUDE_CODE_EXECUTABLE = fileURLToPath(
      new URL("../bin/cowboy-configured-cli", import.meta.url),
    );
  }
  const upstream = fileURLToPath(
    new URL("./node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js", import.meta.url),
  );
  process.argv = [process.execPath, upstream, ...selected.args];
  await import(pathToFileURL(upstream).href);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
