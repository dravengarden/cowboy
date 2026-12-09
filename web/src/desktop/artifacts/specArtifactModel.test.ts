import { test } from "bun:test";
import assert from "node:assert/strict";
import type { SpecReviewIndex, SpecChangeSummary } from "../../api/specReviewApi";
import { closedPreview, indexSpecEntries, mergeSpecEntries } from "./specArtifactModel";

const change = (id: string, touched: boolean): SpecChangeSummary => ({
  id,
  title: id,
  state: "Draft",
  kind: "feature",
  areas: [],
  targets: [],
  dir: `specs/changes/${id}-test`,
  path: `specs/changes/${id}-test/spec.md`,
  digest: "sha256:" + "a".repeat(64),
  touched,
});
const pinned = change("chg-123456", false);
const modified = change("chg-234567", true);
const other = change("chg-345678", false);
const index: SpecReviewIndex = {
  available: true,
  diagnostic: null,
  vasco_version: "1",
  pinned_spec_id: pinned.id,
  active_spec_id: pinned.id,
  worktree_changes: [modified],
  active_changes: [other, modified, pinned],
  living_specs: [{ title: "Living", path: "specs/ui/test.md", areas: [] }],
  closed_snapshot: null,
};
test("switcher sorts pinned, modified, active, living and artifact paths without duplicates", () => {
  const specs = indexSpecEntries(index, []);
  assert.deepEqual(
    specs.map((s) => s.specGroup),
    ["Pinned", "Modified", "Active", "Living"],
  );
  assert.equal(specs[0]?.path, pinned.path);
  assert.equal(mergeSpecEntries(specs, [specs[0]!, { ...specs[0]!, path: "notes.md" }]).length, 5);
});
test("a closed pinned change retains the known path and an immutable C^1 snapshot", () => {
  const closed = {
    ...index,
    active_changes: [other, modified],
    closed_snapshot: {
      chg_id: pinned.id,
      commit_sha: "b".repeat(40),
      spec_md: "Archived",
      spec_ts: "Metadata",
    },
  };
  assert.equal(indexSpecEntries(closed, [pinned.path])[0]?.path, pinned.path);
  const snapshot = closedPreview(closed, pinned.path);
  assert.equal(snapshot?.closedIn, "b".repeat(40));
  assert.deepEqual(snapshot?.file.encoding === "utf8" && snapshot.file.text, "Archived");
  assert.equal(closedPreview(closed, other.path), undefined);
});
