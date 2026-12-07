import { test } from "bun:test";
import { assert, assertEquals, assertRejects } from "../../tools/test-assert.ts";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../device-proof.js", import.meta.url), "utf8");
const CHALLENGE = "/api/auth/browser/challenge";
const ORIGIN = "https://fixture.invalid";

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

// Run the shipped page/worker script in its own realm. Identity and signing
// are fixtures; the separate HTTPS browser gate verifies real WebCrypto.
function fixture(fetch: Fetch, random = () => 0.5) {
  class Key {}
  const keys = { privateKey: new Key(), publicKey: new Key() };
  const timers = new Map<number, { due: number; callback: () => void }>();
  const diagnostics: unknown[] = [];
  let nextTimer = 0;
  let now = 1_700_000_000_000;
  const started = now;
  class ClockDate extends Date {
    static override now() {
      return now;
    }
  }
  const scope: any = {
    fetch,
    URL,
    Request,
    Headers,
    AbortController,
    TextEncoder,
    Uint8Array,
    CryptoKey: Key,
    btoa,
    Date: ClockDate,
    Math: Object.assign(Object.create(Math), { random }),
    CustomEvent: class {
      constructor(
        readonly type: string,
        readonly init: { detail: unknown },
      ) {}
    },
    dispatchEvent: (event: { init: { detail: unknown } }) => diagnostics.push(event.init.detail),
    location: { origin: ORIGIN, href: ORIGIN + "/" },
    setTimeout: (callback: () => void, ms: number) => {
      timers.set(++nextTimer, { due: now + ms, callback });
      return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
    indexedDB: {
      open: () => {
        const request: any = {};
        queueMicrotask(() => {
          request.result = {
            close() {},
            transaction: () => {
              const tx: any = {
                objectStore: () => ({ get: () => ({ result: keys }) }),
              };
              queueMicrotask(() => tx.oncomplete());
              return tx;
            },
          };
          request.onsuccess();
        });
        return request;
      },
    },
    crypto: {
      getRandomValues: (bytes: Uint8Array) => bytes,
      subtle: {
        exportKey: async () => new Uint8Array(65),
        sign: async () => new Uint8Array(64),
      },
    },
  };
  runInNewContext(source, scope);
  const settle = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  };
  async function advance(ms: number) {
    const target = now + ms;
    await settle();
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
      if (!next || next[1].due > target) break;
      timers.delete(next[0]);
      now = next[1].due;
      next[1].callback();
      await settle();
    }
    now = target;
    await settle();
  }
  return {
    device: scope.CowboyDeviceProof as {
      proof(url: string, method?: string): Promise<string>;
      resetChallenge(): void;
      clearChallengeCooldown(): void;
      install(): void;
    },
    fetch: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
      scope.fetch(input, init),
    timers,
    diagnostics,
    settle,
    advance,
    elapsed: () => now - started,
    now: () => now,
  };
}

function challenge(now = Date.now()): Response {
  return Response.json({ epoch: "current", server_time_ms: now });
}

test("a healthy device challenge is fetched once, without credentials or cache", async () => {
  let requests = 0;
  const f = fixture(async (input, init) => {
    requests++;
    assertEquals(input, CHALLENGE);
    assertEquals(init?.credentials, "omit");
    assertEquals(init?.cache, "no-store");
    assertEquals(init?.redirect, "error");
    assert(init?.signal && !init.signal.aborted);
    return challenge(f.now());
  });
  assertEquals(typeof (await f.device.proof("/ws")), "string");
  await f.device.proof("/api/private");
  assertEquals(requests, 1);
  assertEquals(f.timers.size, 0);
});

test("a WebKit failure and a gateway hiccup share one jittered recovery across callers", async () => {
  const times: number[] = [];
  const f = fixture(async () => {
    times.push(f.elapsed());
    if (times.length === 1)
      throw new TypeError("FetchEvent.respondWith received an error: TypeError: Load failed");
    if (times.length === 2) return new Response("Unavailable", { status: 503 });
    return challenge(f.now());
  });
  const first = f.device.proof("/ws");
  const peer = f.device.proof("/api/private");
  await f.advance(499);
  assertEquals(times, [0]);
  f.device.resetChallenge(); // an eager reconnect must not split the flight
  const third = f.device.proof("/api/preferences");
  await f.advance(1);
  assertEquals(times, [0, 500]);
  await f.advance(1_000);
  assertEquals((await Promise.all([first, peer, third])).length, 3);
  assertEquals(times, [0, 500, 1500]);
  await f.device.proof("/ws");
  assertEquals(times.length, 3);
  assertEquals(f.timers.size, 0);
  assertEquals(
    f.diagnostics.map((value) => (value as { event: string }).event),
    ["retry", "retry", "recovered"],
  );
});

for (const stalled of ["headers", "body"]) {
  test(`device challenge aborts stalled ${stalled} and retries without another user action`, async () => {
    let requests = 0;
    let aborted = false;
    const f = fixture(async (_input, init) => {
      requests++;
      if (requests > 1) return challenge(f.now());
      const pending = new Promise<never>((_resolve, reject) =>
        init!.signal!.addEventListener("abort", () => {
          aborted = true;
          reject(new DOMException("aborted", "AbortError"));
        }),
      );
      return stalled === "headers" ? pending : ({ ok: true, json: () => pending } as Response);
    });
    const first = f.device.proof("/ws");
    const peer = f.device.proof("/api/private");
    await f.advance(8_000);
    assertEquals(aborted, true);
    assertEquals(requests, 1);
    await f.advance(500);
    assertEquals(typeof (await first), "string");
    assertEquals(typeof (await peer), "string");
    assertEquals(requests, 2);
    assertEquals(f.timers.size, 0);
  });
}

test("challenge retries spread their exponential delays with jitter", async () => {
  const times: number[] = [];
  const noise = [0, 0.75];
  const f = fixture(
    async () => {
      times.push(f.elapsed());
      if (times.length < 3) throw new TypeError("Load failed");
      return challenge(f.now());
    },
    () => noise.shift() ?? 0.5,
  );
  const ready = f.device.proof("/ws");
  await f.advance(375);
  assertEquals(times, [0, 375]);
  await f.advance(1_124);
  assertEquals(times.length, 2);
  await f.advance(1);
  await ready;
  assertEquals(times, [0, 375, 1500]);
});

test("an unresponsive fetch cannot hold the proof beyond the total burst budget", async () => {
  const signals: AbortSignal[] = [];
  const f = fixture(async (_input, init) => {
    signals.push(init!.signal!);
    return new Promise(() => {}); // a frozen worker ignores abort
  });
  const failure = assertRejects(() => f.device.proof("/ws"));
  await f.advance(20_000);
  await failure;
  assertEquals(signals.length, 3);
  assert(signals.every((signal) => signal.aborted));
  assertEquals(f.timers.size, 0);
});

test("persistent network failure has a shared cooldown, increased across bursts and reset on success", async () => {
  let offline = true;
  let requests = 0;
  const f = fixture(async () => {
    requests++;
    if (offline) throw new TypeError("Load failed");
    return challenge(f.now());
  });
  const fail = () => assertRejects(() => f.device.proof("/ws"));
  let exhausted = fail();
  await f.advance(1_500);
  await exhausted;
  assertEquals(requests, 3);
  await Promise.all(Array.from({ length: 20 }, fail));
  f.device.resetChallenge();
  await f.advance(1_999);
  await fail();
  assertEquals(requests, 3);
  await f.advance(1);
  exhausted = fail();
  await f.advance(1_500);
  await exhausted;
  assertEquals(requests, 6);
  await f.advance(3_999);
  await fail();
  assertEquals(requests, 6);
  offline = false;
  await f.advance(1);
  await f.device.proof("/ws");
  assertEquals(requests, 7);
  f.device.resetChallenge();
  offline = true;
  exhausted = fail();
  await f.advance(1_500);
  await exhausted;
  assertEquals(requests, 10);
  // A healthy read resets both the attempt and inter-burst failure count.
  offline = false;
  await f.advance(2_000);
  await f.device.proof("/ws");
  assertEquals(requests, 11);
  assertEquals(f.timers.size, 0);
});

test("explicit user retry clears outage cooldown without splitting an active recovery", async () => {
  let offline = true;
  let requests = 0;
  const f = fixture(async () => {
    requests++;
    if (offline) throw new TypeError("Load failed");
    return challenge(f.now());
  });
  const fail = () => assertRejects(() => f.device.proof("/ws"));
  const firstBurst = fail();
  await f.advance(1_500);
  await firstBurst;
  assertEquals(requests, 3);
  // During cooldown, background retries still fail fast without extra requests.
  await fail();
  assertEquals(requests, 3);
  // Once connectivity returns, clearing the cooldown lets explicit retry probe immediately.
  offline = false;
  f.device.clearChallengeCooldown();
  const retried = f.device.proof("/ws");
  // A second immediate clear + retry shares the in-flight recovery rather than splitting it.
  f.device.clearChallengeCooldown();
  const peer = f.device.proof("/ws");
  assertEquals((await Promise.all([retried, peer])).length, 2);
  assertEquals(requests, 4);
  assertEquals(f.timers.size, 0);
});

for (const status of [401, 403, 400, 500]) {
  test(`a real HTTP ${status} challenge refusal is not a network retry`, async () => {
    let requests = 0;
    const f = fixture(async () => {
      requests++;
      return requests === 1 ? new Response("Load failed", { status }) : challenge(f.now());
    });
    await assertRejects(() => f.device.proof("/ws"));
    await f.advance(25_000);
    assertEquals(requests, 1);
    await f.device.proof("/ws"); // a later explicit read can see changed state
    assertEquals(requests, 2);
  });
}

test("a malformed successful challenge is rejected, never used to sign", async () => {
  let requests = 0;
  const f = fixture(async () => {
    requests++;
    return Response.json(null);
  });
  await assertRejects(() => f.device.proof("/ws"));
  await f.advance(25_000);
  assertEquals(requests, 1);
});

test("a lost mutation response is never replayed or marked pre-dispatch", async () => {
  let posts = 0;
  const f = fixture(async (input) => {
    if (input === CHALLENGE) return challenge(f.now());
    const request = input as Request;
    assertEquals(request.method, "POST");
    assert(request.headers.has("x-cowboy-browser-proof"));
    assertEquals(await request.text(), "payload");
    posts++;
    throw new TypeError("Load failed");
  });
  f.device.install();
  const failure = await f
    .fetch("/api/private", { method: "POST", body: "payload" })
    .catch((error) => error);
  assertEquals(failure.cowboyBeforeDispatch, undefined);
  await f.advance(30_000);
  assertEquals(posts, 1);
});

test("an exhausted challenge fails before dispatch and cannot send a mutation", async () => {
  let challenges = 0;
  let posts = 0;
  const f = fixture(async (input) => {
    if (input === CHALLENGE) {
      challenges++;
      throw new TypeError("Load failed");
    }
    posts++;
    return new Response("unexpected");
  });
  f.device.install();
  const pending = f
    .fetch("/api/private", { method: "POST", body: "payload" })
    .catch((error) => error);
  await f.advance(1_500);
  assertEquals((await pending).cowboyBeforeDispatch, true);
  assertEquals(challenges, 3);
  assertEquals(posts, 0);
});

test("cancelling one caller during proof does not dispatch its mutation or cancel its peer", async () => {
  let requests = 0;
  const f = fixture(async (input) => {
    assertEquals(input, CHALLENGE);
    requests++;
    if (requests === 1) throw new TypeError("Load failed");
    return challenge(f.now());
  });
  f.device.install();
  const abort = new AbortController();
  const pending = f
    .fetch("/api/private", { method: "POST", signal: abort.signal })
    .catch((error) => error);
  const peer = f.device.proof("/ws");
  abort.abort();
  assertEquals((await pending).cowboyBeforeDispatch, true);
  await f.advance(500);
  assertEquals(typeof (await peer), "string");
  assertEquals(requests, 2);
});

test("only the explicit proof-required refusal can refresh proof and resend a retained request", async () => {
  for (const proofRequired of [true, false]) {
    let challenges = 0;
    let posts = 0;
    const f = fixture(async (input) => {
      if (input === CHALLENGE) {
        challenges++;
        return challenge(f.now());
      }
      const request = input as Request;
      posts++;
      assert(request.headers.has("x-cowboy-browser-proof"));
      assertEquals(await request.text(), "payload");
      if (posts === 1) {
        return new Response("", {
          status: 401,
          headers: proofRequired ? { "x-cowboy-device-proof": "required" } : {},
        });
      }
      return new Response("OK");
    });
    f.device.install();
    const response = await f.fetch("/api/private", { method: "POST", body: "payload" });
    assertEquals(response.status, proofRequired ? 200 : 401);
    assertEquals(posts, proofRequired ? 2 : 1);
    assertEquals(challenges, proofRequired ? 2 : 1);
  }
});
