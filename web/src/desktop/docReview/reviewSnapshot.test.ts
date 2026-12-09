import { test } from "bun:test";
import assert from "node:assert/strict";
import {
  approvalDisabledReason,
  approvalPrompt,
  sameReviewSnapshot,
  type ReviewSnapshot,
} from "./reviewSnapshot";
import type { SpecFileSnapshot } from "../../api/specReviewApi";

const path = "specs/changes/chg-k9m2p4-reader/spec.md";
const digest = "sha256:" + "a".repeat(64);
const spec: SpecFileSnapshot = {
  path,
  text: "# Spec\n",
  digest,
  blob_oid: "a".repeat(40),
  truncated: false,
  spec_meta: { id: "chg-k9m2p4", title: "Reader", areas: [], targets: [], kind: "feature" },
  derived_state: "Draft",
  approved_blob: null,
};
const snapshot: ReviewSnapshot = { revision: digest, text: spec.text, truncated: false, spec };

test("approval uses the pinned server digest, never the content/annotation hash", () => {
  assert.equal(
    approvalPrompt(path, snapshot, "en"),
    `Approved ${path} (digest: ${digest}).\nRun \`vasco spec approve chg-k9m2p4 --digest=${digest}\`, commit the approval checkpoint, and proceed with implementation.`,
  );
  assert.match(
    approvalPrompt(path, snapshot, "zh"),
    /Reviewed via verified Chinese machine translation of canonical EN digest sha256:/,
  );
  assert.equal(approvalPrompt(path, { revision: "local", text: "local" }, "en"), "");
});
test("new disk metadata digest, truncated, closed, unavailable and ZH-unverified all fail closed", () => {
  const guard = { path, snapshot, stale: false, mode: "en" as const, translationsVerified: false };
  assert.equal(approvalDisabledReason(guard), undefined);
  assert.equal(
    sameReviewSnapshot(snapshot, {
      ...snapshot,
      spec: { ...spec, digest: "sha256:" + "b".repeat(64) },
    }),
    false,
  );
  assert.equal(sameReviewSnapshot(snapshot, { ...snapshot, text: "changed" }), false);
  for (const overrides of [
    { stale: true },
    { snapshot: { ...snapshot, truncated: true } },
    { snapshot: { ...snapshot, closedIn: "b".repeat(40) } },
    { error: "Unavailable" },
    { mode: "zh" as const },
    { snapshot: { ...snapshot, spec: { ...spec, digest: null } } },
    { snapshot: { ...snapshot, spec: { ...spec, path: "other" } } },
  ])
    assert.ok(approvalDisabledReason({ ...guard, ...overrides }));
  assert.equal(approvalDisabledReason({ ...guard, mode: "bilingual" }), undefined);
  assert.equal(
    approvalDisabledReason({ ...guard, mode: "zh", translationsVerified: true }),
    undefined,
  );
});
