import { test, expect } from "bun:test";

test("live and active glyphs never mount the cache subscription; offline snapshots are boolean", async () => {
  const source = await Bun.file(new URL("./SessionOfflineBadges.tsx", import.meta.url)).text();
  expect(source).toContain('if (active || status.phase === "live") return null;');
  expect(source).toContain("useSessionTailCached(sessionId)");
  expect(source).not.toContain("useCachedTailSessions");
  const replica = await Bun.file(new URL("./store/replica.ts", import.meta.url)).text();
  expect(replica).toContain("const snapshot = () => rt.cachedTailSessions.has(sessionId)");
  expect(replica).toContain("useSyncExternalStore(subscribeCachedTails, snapshot, snapshot)");
});
