// Probe an official agy executable with the proxy's closed environment and a
// private HOME. Initialize without an account and verify that production AgyLog
// can find and settle the log emitted by this exact native binary.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import {
  AgyLog,
  isIncompleteObservation,
  settledEndOffsetFor,
} from "../components/provider-runtime/packages/antigravity-acp/evidence.mjs";
import {
  AGY_ARGUMENTS,
  agyEnvironment,
} from "../components/provider-runtime/packages/antigravity-acp/launch.mjs";

const REPLY_TIMEOUT_MS = 30_000;

const { values } = parseArgs({
  options: { agy: { type: "string" }, receipt: { type: "string" } },
});
if (!values.agy || !values.receipt) {
  console.error("usage: agy-evidence-probe.mjs --agy PATH --receipt PATH");
  process.exit(2);
}
const agy = resolve(values.agy);
const bytes = await readFile(agy);
const digest = (name) => createHash(name).update(bytes).digest("hex");
const base = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), "agy-evidence-probe-"));
const home = join(base, "home");
const scratch = join(base, "tmp");
await mkdir(home);
await mkdir(scratch);

const child = spawn(agy, AGY_ARGUMENTS, {
  cwd: scratch,
  // The archive's `bin` is the executable's directory.
  env: agyEnvironment({ HOME: home, TMPDIR: scratch }, dirname(dirname(agy))),
  stdio: ["pipe", "pipe", "inherit"],
});
child.stdin.on("error", () => {});
const exited = new Promise((done) => child.once("close", (code, signal) => done({ code, signal })));
const waiters = new Map();
createInterface({ input: child.stdout }).on("line", (line) => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const waiter = waiters.get(message?.id);
  if (waiter) {
    waiters.delete(message.id);
    waiter(message);
  }
});
const write = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
const reply = (id, what) =>
  new Promise((done, fail) => {
    const timer = setTimeout(() => {
      waiters.delete(id);
      fail(new Error(`${what} was not answered`));
    }, REPLY_TIMEOUT_MS);
    waiters.set(id, (message) => {
      clearTimeout(timer);
      done(message);
    });
  });

const checks = [];
const check = (name, ok, detail = undefined) => {
  checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
};
let receipt;
try {
  const initialized = reply(1, "initialize");
  write({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    },
  });
  const init = await initialized;
  check("initialize answered", init.result?.protocolVersion === 1);

  const log = new AgyLog(join(home, ".gemini", "antigravity-cli", "log"), child.pid);
  const cursor = await log.mark();
  check("the process log is found by pid", Number.isSafeInteger(cursor) && cursor > 0);
  const observation = await log.settle(0, "agy-evidence-probe", "end_turn");
  const offset = settledEndOffsetFor(observation);
  check(
    "initialization log settles in a complete window",
    Number.isSafeInteger(offset) && offset >= cursor && !isIncompleteObservation(observation),
  );
  check(
    "initialization records no backend work",
    observation.class === "ok" &&
      observation.dispatches === 0 &&
      observation.successes === 0 &&
      observation.refusals.length === 0,
  );
  receipt = {
    schema: "cowboy.agy-evidence-probe.v1",
    agy: { sha256: digest("sha256"), sha512: digest("sha512"), bytes: bytes.length },
    arguments: AGY_ARGUMENTS,
    agent_info: init.result?.agentInfo ?? null,
    checks,
  };
} catch (error) {
  check("probe ran", false, error.message);
  receipt = { schema: "cowboy.agy-evidence-probe.v1", checks };
} finally {
  child.stdin.end();
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  child.kill("SIGTERM");
  await exited;
  clearTimeout(timer);
  await rm(base, { recursive: true, force: true });
}
const passed = checks.every((item) => item.ok);
receipt.passed = passed;
await writeFile(values.receipt, `${JSON.stringify(receipt, null, 2)}\n`);
for (const item of checks) console.log(`${item.ok ? "ok  " : "FAIL"} ${item.name}`);
console.log(passed ? "agy evidence probe passed" : "agy evidence probe FAILED");
process.exit(passed ? 0 : 1);
