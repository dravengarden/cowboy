import { test } from "bun:test";
import assert from "node:assert/strict";
import type { TranslationBlock, TranslationResponse } from "../../api/docTranslationApi";
import {
  TranslationQueue,
  translationUnits,
  allVerified,
  type TranslationView,
  type TranslationUnit,
} from "./translationModel";
import { segmentDocument } from "./blockSegmenter";

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 65));
const reply = (
  batch: readonly TranslationBlock[],
  status: "verified" | "unverified" = "verified",
): TranslationResponse => ({
  provider_model: "fixture",
  results: batch.map((b) => ({
    id: b.id,
    block_hash: b.block_hash,
    status,
    translated_md: "中文",
  })),
});
test("table cells are units in their logical row, opaque blocks never enter translation", async () => {
  const doc = await segmentDocument(
    "# Spec\n\nText.\n\n| A | B |\n| --- | --- |\n| C | D |\n\n```js\nfoo\n```",
  );
  const units = translationUnits(doc.blocks);
  assert.deepEqual(
    units.map((u) => u.id),
    ["b0", "b1", "b2:0:0", "b2:0:1", "b2:1:0", "b2:1:1"],
  );
  assert.equal(allVerified(units, new Map()), false);
  const result = new Map(reply(units).results.map((r) => [r.id, r]));
  assert.equal(allVerified(units, result), true);
  result.set(units[2]!.id, { ...result.get(units[2]!.id)!, status: "unverified" });
  assert.equal(allVerified(units, result), false);
});
test("viewport changes cancel only queued batches, enabled EN never calls, dispatched work completes", async () => {
  const units: TranslationUnit[] = [0, 1, 2].map((i) => ({
    id: String(i),
    block_hash: String(i),
    en_markdown: "a".repeat(4000),
    rowIndex: i,
  }));
  const calls: string[][] = [];
  const completions: (() => void)[] = [];
  let view: TranslationView | undefined;
  const queue = new TranslationQueue(
    units,
    (batch) => {
      calls.push(batch.map((b) => b.id));
      return new Promise((resolve) => completions.push(() => resolve(reply(batch))));
    },
    (next) => {
      view = next;
    },
  );
  try {
    queue.update([0, 1], false);
    await tick();
    assert.deepEqual(calls, []);
    queue.update([0, 1], true);
    await tick();
    assert.deepEqual(calls, [["0"]]);
    queue.update([2], true);
    completions.shift()!();
    await tick();
    assert.deepEqual(calls, [["0"], ["2"]]);
    assert.equal(view?.results.get("0")?.status, "verified");
    queue.dispose();
    completions.shift()!();
    await tick();
    assert.deepEqual(calls, [["0"], ["2"]]);
  } finally {
    queue.dispose();
  }
});
test("mismatched and unverified results stay non-verified; degraded retries are explicit", async () => {
  const units: TranslationUnit[] = [
    { id: "0", block_hash: "hash", en_markdown: "Text", rowIndex: 0 },
  ];
  let calls = 0,
    view: TranslationView | undefined;
  const queue = new TranslationQueue(
    units,
    async (batch) => {
      calls++;
      if (calls === 1)
        return { ...reply(batch), degraded_reason: "Quota unavailable", results: [] };
      if (calls === 2)
        return { ...reply(batch), results: [{ ...reply(batch).results[0]!, block_hash: "wrong" }] };
      return reply(batch, "unverified");
    },
    (next) => {
      view = next;
    },
  );
  try {
    queue.update([0], true);
    await tick();
    assert.equal(view?.degradedReason, "Quota unavailable");
    assert.equal(view?.results.get("0")?.status, "failed");
    await tick();
    assert.equal(calls, 1);
    queue.retry(0);
    await tick();
    assert.equal(view?.results.get("0")?.status, "failed");
    queue.retry(0);
    await tick();
    assert.equal(view?.results.get("0")?.status, "unverified");
    assert.equal(allVerified(units, view!.results), false);
  } finally {
    queue.dispose();
  }
});
