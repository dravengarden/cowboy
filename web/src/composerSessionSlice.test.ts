import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import {
  composerSessionSlice,
  sameComposerSessionSlice,
  sameComposerSheetSession,
} from "./composerSessionSlice";
import type { SessionMeta } from "./protocol";

const active: SessionMeta = {
  id: "active",
  provider: "codex",
  provider_version: "1.0.0",
  provider_generation_digest: `sha256:${"1".repeat(64)}`,
  cwd: "/active",
  title: "Active",
  status: "busy",
  paused: false,
  context_used: 10,
  context_size: 100,
};
const other: SessionMeta = {
  id: "other",
  provider: "codex",
  cwd: "/other",
  title: "Other",
  status: "running",
};

test("composer session slice ignores invisible session-list churn", () => {
  const reading = { used: 10, size: 100, raw: null, observed_at_ms: 2 };
  const before = composerSessionSlice([{ ...active, usage: reading }, other], active.id);
  const after = composerSessionSlice([
    {
      ...active,
      status: "running",
      usage: { ...reading, raw: { cost: { amount: 1 } } },
    },
    { ...other, status: "busy", context_used: 80, context_size: 100 },
  ], active.id);

  assert(sameComposerSessionSlice(before, after));
  // A fresh report repeating the counters settles a compaction refresh.
  const reported = composerSessionSlice([
    { ...active, usage: { ...reading, observed_at_ms: 3 } },
    other,
  ], active.id);
  assert(!sameComposerSessionSlice(before, reported));
  assertEquals(after.destinations, [{
    id: "other",
    title: "Other",
    cwd: "/other",
  }]);
});

test("composer session slice reacts to every visible composer field", () => {
  const initial = composerSessionSlice([active, other], active.id);
  const changes: SessionMeta[][] = [
    [{ ...active, provider: "claude-code" }, other],
    [{ ...active, provider_version: "1.0.1" }, other],
    [{ ...active, provider_generation_digest: `sha256:${"2".repeat(64)}` }, other],
    [{ ...active, paused: true }, other],
    [{ ...active, context_used: 11 }, other],
    [{ ...active, context_size: 101 }, other],
    [active, { ...other, title: "Renamed" }],
    [active, { ...other, cwd: "/moved" }],
    [active],
  ];

  for (const sessions of changes) {
    assert(
      !sameComposerSessionSlice(
        initial,
        composerSessionSlice(sessions, active.id),
      ),
    );
  }
});

test("composer sheet session ignores metadata it does not render", () => {
  const usage = { used: 10, size: 100, raw: null, observed_at_ms: 2 };
  assert(sameComposerSheetSession(active, { ...active, usage, next_schedule_ms: 123 }));
  // Its Context row shows the reading and whether a compaction left it as history.
  assert(!sameComposerSheetSession(active, { ...active, context_used: 40 }));
  assert(!sameComposerSheetSession(
    { ...active, usage },
    { ...active, usage: { ...usage, compacted_at_ms: 3 } },
  ));
  assert(!sameComposerSheetSession(active, { ...active, title: "Renamed" }));
  assert(!sameComposerSheetSession(active, { ...active, provider_version: "1.0.1" }));
  assert(!sameComposerSheetSession(active, { ...active, paused: true }));
  assert(!sameComposerSheetSession(active, { ...active, status: "running" }));
});

test("session sheet rerenders for a new or scheduled Provider update", () => {
  const offer = { version: "1.1.0", digest: "next" };
  const offered = { ...active, provider_update_available: offer };
  assertEquals(sameComposerSheetSession(active, offered), false);
  assertEquals(
    sameComposerSheetSession(offered, {
      ...offered,
      provider_update_available: { ...offer, when_idle: true },
    }),
    false,
  );
  assert(
    sameComposerSheetSession(
      { ...offered, provider_update_available: { ...offer, automatic_at_ms: 60_000 } },
      { ...offered, provider_update_available: { ...offer, automatic_at_ms: 60_100 } },
    ),
  );
});

test("composer session slice follows the compaction mark on the reading", () => {
  const usage = { used: 10, size: 100, raw: null, observed_at_ms: 2 };
  const fresh = composerSessionSlice([{ ...active, usage }], active.id);
  const stale = composerSessionSlice([
    { ...active, usage: { ...usage, compacted_at_ms: 3 } },
  ], active.id);
  assertEquals(fresh.contextStale, false);
  assertEquals(stale.contextStale, true);
  // Same counters, different meaning: the meter must rerender.
  assertEquals(stale.contextUsed, fresh.contextUsed);
  assert(!sameComposerSessionSlice(fresh, stale));
});

test("desktop session slice reads only indexed active metadata and list length", () => {
  const byId = new Map([[active.id, active]]);
  const sessions = new Proxy(Array.from({ length: 583 }, (_, index) =>
    index === 0 ? active : { ...other, id: String(index) }), {
    get(target, key, receiver) {
      if (key !== "length") throw new Error(`unexpected list read: ${String(key)}`);
      return Reflect.get(target, key, receiver);
    },
  });
  const slice = composerSessionSlice(sessions, active.id, byId, false);
  assertEquals(slice.provider, active.provider);
  assertEquals(slice.hasDestinations, true);
  assertEquals(slice.destinations, []);
  assert(sameComposerSessionSlice(slice, composerSessionSlice([active, { ...other, title: "renamed" }], active.id, byId, false)));
  assertEquals(composerSessionSlice([active], active.id, byId, false).hasDestinations, false);
  assertEquals(composerSessionSlice([other], active.id, byId, false).hasDestinations, true);
  assertEquals(composerSessionSlice([], active.id, byId, false).hasDestinations, false);
});
