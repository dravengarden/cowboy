import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  type ClientFailure,
  classifyMutationFailure,
  classifyReadFailure,
  createRecoveringRead,
  expectRecoveryHttpOk,
  groupReadFailures,
  isTransientFailure,
} from "./networkRecovery";
import { recoveryFixture } from "./usage/recoveryClock.fixture";

const webkitError = () =>
  new TypeError("FetchEvent.respondWith received an error: TypeError: Load failed");
const failureFor = async (status: number) => {
  try {
    await expectRecoveryHttpOk(new Response("Load failed", { status }), "Could not read");
    throw new Error("unexpected successful status");
  } catch (error) {
    return error;
  }
};

test("network and proof failures are friendly, but explicit HTTP refusals keep their status", async () => {
  const proof = Object.assign(new Error("Device challenge failed", { cause: webkitError() }), {
    cowboyBeforeDispatch: true,
  });
  for (const cause of [
    webkitError(),
    proof,
    new TypeError("Load failed"),
    new DOMException("Abort", "AbortError"),
    new DOMException("Timed out", "TimeoutError"),
    await failureFor(502),
    await failureFor(503),
    await failureFor(504),
  ]) {
    const issue = classifyReadFailure(cause, "Could not read");
    assert(isTransientFailure(issue));
    assert(!issue.message.includes("TypeError") && !issue.message.includes("FetchEvent"));
  }
  assertEquals(classifyReadFailure(proof, "fallback").diagnostic, "service_worker_fetch");
  for (const status of [401, 403, 400, 409, 500]) {
    const issue = classifyReadFailure(await failureFor(status), "fallback");
    assertEquals(issue.kind, status === 401 || status === 403 ? "auth" : "rejected");
    assertEquals(issue.status, status);
    assert(!isTransientFailure(issue));
  }
  assertEquals(
    classifyReadFailure(new TypeError("Cannot read property"), "fallback").kind,
    "rejected",
  );
});

test("loss after mutation dispatch stays unknown, only an unsent proof error is transient", async () => {
  const before = Object.assign(new Error("Proof failed", { cause: webkitError() }), {
    cowboyBeforeDispatch: true,
  });
  assertEquals(classifyMutationFailure(before, "Refresh").kind, "network");
  assertEquals(classifyMutationFailure(webkitError(), "Refresh").kind, "outcome_unknown");
  assertEquals(
    classifyMutationFailure(new SyntaxError("Bad response body"), "Refresh").kind,
    "outcome_unknown",
  );
  assertEquals(classifyMutationFailure(await failureFor(503), "Refresh").kind, "outcome_unknown");
  assertEquals(classifyMutationFailure(await failureFor(403), "Refresh").kind, "auth");
  assertEquals(classifyMutationFailure(await failureFor(409), "Refresh").kind, "rejected");
});

test("visibility, pageshow, online and admitted reconnect coalesce into one resumed read", async () => {
  const f = recoveryFixture();
  let reads = 0;
  const reader = createRecoveringRead({
    ...f,
    resource: "fixture",
    fallback: "fallback",
    active: () => true,
    read: async () => ++reads,
    accept: () => {},
    onFailure: () => {},
  });
  const stop = reader.watch();
  await f.settle();
  assertEquals(reads, 1);
  f.visibility(false);
  await f.advance(5_000);
  f.page.dispatchEvent(new Event("pageshow"));
  f.online(true);
  f.recovery.hint("connection_ready");
  assertEquals(reads, 1);
  // onLine is a hint only: admission can prove a reachable Service while
  // the browser's last network bit is still false.
  f.online(false);
  f.visibility(true);
  f.page.dispatchEvent(new Event("pageshow"));
  f.online(true);
  f.page.dispatchEvent(new Event("focus"));
  f.recovery.hint("connection_ready");
  await f.settle();
  f.recovery.hint("connection_ready"); // same burst, already read successfully
  assertEquals(reads, 2);
  await f.advance(2_000);
  f.online(false);
  f.recovery.hint("connection_ready");
  await f.settle();
  assertEquals(reads, 3);
  stop();
  f.online(true);
  f.visibility(true);
  await f.advance(60_000);
  assertEquals(reads, 3);
});

test("failed reads retain their data and retry on bounded backoff only while visible", async () => {
  const f = recoveryFixture();
  let reachable = true;
  let reads = 0;
  let value = 0;
  let issue: ClientFailure | undefined;
  const reader = createRecoveringRead({
    ...f,
    resource: "fixture",
    fallback: "fallback",
    active: () => true,
    async read() {
      reads++;
      if (!reachable) throw webkitError();
      return reads;
    },
    accept: (next) => {
      value = next;
    },
    onFailure: (next) => {
      issue = next;
    },
  });
  const stop = reader.watch();
  await f.settle();
  reachable = false;
  await reader.load();
  assertEquals(value, 1);
  assertEquals(issue?.kind, "network");
  await f.advance(2_999);
  assertEquals(reads, 2);
  await f.advance(1);
  assertEquals(reads, 3);
  await f.advance(5_999);
  assertEquals(reads, 3);
  f.visibility(false);
  await f.advance(60_000);
  assertEquals(reads, 3);
  assertEquals(value, 1);
  reachable = true;
  f.visibility(true);
  f.page.dispatchEvent(new Event("pageshow"));
  await f.settle();
  assertEquals([reads, value, issue], [4, 4, undefined]);
  await f.advance(60_000);
  assertEquals(reads, 4);
  stop();
});

test("an admitted reconnect immediately repairs a fast failed foreground read even inside the coalescing window", async () => {
  const f = recoveryFixture();
  let fail = true;
  let reads = 0;
  let issue: ClientFailure | undefined;
  const reader = createRecoveringRead({
    ...f,
    active: () => true,
    resource: "fixture",
    fallback: "fallback",
    async read() {
      reads++;
      if (fail) throw webkitError();
    },
    accept: () => {},
    onFailure: (next) => {
      issue = next;
    },
  });
  const stop = reader.watch();
  await f.settle();
  assertEquals(issue?.kind, "network");
  fail = false;
  f.recovery.hint("connection_ready");
  await f.settle();
  assertEquals([reads, issue, f.timers.size], [2, undefined, 0]);
  stop();
});

test("authorization refusals never arm the transient retry timer", async () => {
  for (const status of [401, 403, 400]) {
    const f = recoveryFixture();
    let reads = 0;
    let issue: ClientFailure | undefined;
    let refused = true;
    const reader = createRecoveringRead({
      ...f,
      active: () => true,
      resource: "fixture",
      fallback: "fallback",
      async read() {
        reads++;
        if (refused) throw await failureFor(status);
      },
      accept: () => {},
      onFailure: (next) => {
        issue = next;
      },
    });
    const stop = reader.watch();
    await f.settle();
    assertEquals(issue?.kind, status === 400 ? "rejected" : "auth");
    assertEquals(f.timers.size, 0);
    await f.advance(60_000);
    assertEquals(reads, 1);
    refused = false;
    await reader.load(); // deliberate retry is allowed
    assertEquals([reads, issue], [2, undefined]);
    stop();
  }
});

test("read retries and lifecycle signals join a flight, real invalidation gets one trailing read", async () => {
  const f = recoveryFixture();
  let reads = 0;
  let resolve!: (value: number) => void;
  const accepted: number[] = [];
  const reader = createRecoveringRead({
    ...f,
    active: () => true,
    resource: "fixture",
    fallback: "fallback",
    read: () => {
      reads++;
      return new Promise<number>((done) => {
        resolve = done;
      });
    },
    accept: (value) => accepted.push(value),
    onFailure: () => {},
  });
  const stop = reader.watch();
  const pending = reader.load();
  assertEquals(reader.load(), pending);
  f.recovery.hint("connection_ready");
  assertEquals(reader.invalidate(), pending);
  assertEquals(reader.invalidate(), pending);
  assertEquals(reads, 1);
  resolve(1);
  await f.settle();
  assertEquals(reads, 2);
  resolve(2);
  await pending;
  assertEquals(accepted, [1, 2]);
  const outdated = reader.load();
  reader.reset();
  resolve(3);
  await outdated;
  assertEquals(accepted, [1, 2]); // unmounted/ended owner cannot publish late
  stop();
});

test("one connectivity notice covers the same failures across all About reads", async () => {
  const network = classifyReadFailure(webkitError(), "fallback");
  const gateway = classifyReadFailure(await failureFor(503), "fallback");
  const timeout = classifyReadFailure(new DOMException("Timed out", "TimeoutError"), "fallback");
  const account = classifyReadFailure(new Error("Account inventory changed"), "fallback");
  const layout = classifyReadFailure(new Error("Layout revision rejected"), "fallback");
  const groups = groupReadFailures([
    { source: "accounts", failure: network },
    { source: "native", failure: gateway },
    { source: "snapshot", failure: timeout },
    { source: "executors", failure: network },
    { source: "layout", failure: layout },
    { source: "registry", failure: account },
  ]);
  assertEquals(groups.length, 3);
  assertEquals(groups[0]?.sources, ["accounts", "native", "snapshot", "executors"]);
  assertEquals(
    groups.slice(1).map((group) => group.failure.message),
    [layout.message, account.message],
  );
  assertEquals(groupReadFailures([{ source: "accounts", failure: undefined }]), []);
});
