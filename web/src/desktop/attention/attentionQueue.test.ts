import { expect, test } from "bun:test";
import {
  ATTENTION_SNOOZE_MS,
  createAttentionOrder,
  EMPTY_SELECTION,
  partitionAttention,
  pruneAttentionSnoozes,
  snoozeAttention,
  stepAttentionBanner,
} from "./attentionQueue";
import { attentionOwner, unavailableAttention } from "./attentionRequests";
import { permission } from "./testFixtures";

test("one draw per origin across tiled panes, child vs parent and identical wire ids", () => {
  const child = {
    ...permission("child"),
    owner: { ...attentionOwner("child"), parentId: "parent" },
  };
  const parent = permission("parent");
  const sibling = permission("sibling");
  const rows = createAttentionOrder()([child, parent, sibling], 10);
  const partition = partitionAttention(
    rows,
    [
      { sessionId: "parent", paneId: 1 },
      { sessionId: "sibling", paneId: 2 },
      { sessionId: "parent", paneId: 3 },
    ],
    new Map(),
    EMPTY_SELECTION,
    10,
  );
  expect(partition.docks.get("parent")?.paneId).toBe(1);
  expect(partition.docks.get("parent")?.requests.map((request) => request.key)).toEqual([
    parent.key,
  ]);
  expect(partition.docks.get("sibling")?.requests[0]?.key).toBe(sibling.key);
  expect(partition.banner.map((request) => request.key)).toEqual([child.key]);
  expect(partition.target?.key).toBe(child.key);
  expect(partition.count).toBe(3);
  const afterGo = partitionAttention(
    rows,
    [
      { sessionId: "parent", paneId: 1 },
      { sessionId: "child", paneId: 2 },
    ],
    new Map(),
    EMPTY_SELECTION,
    20,
  );
  expect(afterGo.docks.get("child")?.requests[0]?.key).toBe(child.key);
  expect(afterGo.banner.map((request) => request.key)).toEqual([sibling.key]);
});

test("oldest local request wins until cycling or explicitly selecting the banner", () => {
  const local = permission("local");
  const first = permission("first");
  const second = permission("second");
  const order = createAttentionOrder();
  order([local], 10);
  const rows = order([second, local, first], 20);
  const visible = [{ sessionId: "local", paneId: 1 as const }];
  const partition = partitionAttention(rows, visible, new Map(), EMPTY_SELECTION, 20);
  expect(partition.target?.key).toBe(local.key);
  expect(partition.currentBanner?.key).toBe(second.key);
  const selection = stepAttentionBanner(partition, 1);
  const cycled = partitionAttention(rows, visible, new Map(), selection, 20);
  expect(cycled.target?.key).toBe(first.key);
  expect(stepAttentionBanner(cycled, 1).selectedBannerKey).toBe(second.key);
  expect(stepAttentionBanner(cycled, -1).selectedBannerKey).toBe(second.key);
});

test("a Go visit keeps its exact dock request selected even when an older sibling waits", () => {
  const oldest = permission("oldest");
  const childEarlier = permission("child", 1, { requestId: "earlier" });
  const visited = permission("child", 2, { requestId: "visited" });
  const rows = createAttentionOrder()([oldest, childEarlier, visited], 10);
  const partition = partitionAttention(
    rows,
    [{ sessionId: "child", paneId: 2 }],
    new Map(),
    EMPTY_SELECTION,
    10,
    new Set(),
    visited.key,
  );
  expect(partition.target?.key).toBe(visited.key);
  expect(partition.docks.get("child")?.requests).toHaveLength(2);
  expect(partition.banner.map((row) => row.key)).toEqual([oldest.key]);
});

test("snooze lasts ten minutes, stays counted, and never hides a visible dock", () => {
  const request = permission("child");
  const rows = createAttentionOrder()([request], 10);
  const snoozes = snoozeAttention(new Map(), request.key, 100);
  const hidden = partitionAttention(
    rows,
    [],
    snoozes,
    EMPTY_SELECTION,
    100 + ATTENTION_SNOOZE_MS - 1,
  );
  expect(hidden.banner).toEqual([]);
  expect(hidden.target).toBeNull();
  expect(hidden.count).toBe(1);
  expect(hidden.snoozedCount).toBe(1);
  expect(
    partitionAttention(
      rows,
      [{ sessionId: "child", paneId: 1 }],
      snoozes,
      EMPTY_SELECTION,
      101,
    ).docks.get("child")?.requests,
  ).toHaveLength(1);
  const atExpiry = 100 + ATTENTION_SNOOZE_MS;
  expect(pruneAttentionSnoozes(snoozes, atExpiry).size).toBe(0);
  expect(partitionAttention(rows, [], snoozes, EMPTY_SELECTION, atExpiry).banner).toHaveLength(1);
});

test("a replacing direct projection wins over a peer copy and Context claims only its exact request", () => {
  const request = permission("child", 5, { requestKind: "question" });
  const stale = { ...request, key: "old-watch", source: "watch" as const };
  const other = permission("other");
  const rows = createAttentionOrder()([stale, request, other], 10);
  const partition = partitionAttention(rows, [], new Map(), EMPTY_SELECTION, 10);
  expect(partition.banner.map((row) => row.key)).toEqual([request.key, other.key]);
  const context = partitionAttention(
    rows,
    [],
    new Map(),
    EMPTY_SELECTION,
    10,
    new Set([request.identity]),
  );
  expect(context.banner.map((row) => row.key)).toEqual([other.key]);
  expect(context.count).toBe(2);
});

test("loading old details does not turn a newer arrival into the oldest request", () => {
  const order = createAttentionOrder();
  order([unavailableAttention(attentionOwner("cold"), 1)], 5);
  const newest = permission("new");
  order([newest, unavailableAttention(attentionOwner("cold"), 1)], 10);
  const old = permission("cold");
  expect(order([newest, old], 15)[0]?.key).toBe(old.key);
});
