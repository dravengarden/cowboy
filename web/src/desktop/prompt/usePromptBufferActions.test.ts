import { test } from "bun:test";
import assert from "node:assert/strict";
import type { Attachment } from "../../attachments";
import { clonePendingAttachments } from "../../pending/stagedRowDelivery";

test("pending capture isolates attachment metadata and resource payload containers", () => {
  const resource = { uri: "file:///example", blob: "a".repeat(1024 * 1024) };
  const original: Attachment = {
    id: "file", name: "example", mimeType: "application/octet-stream", isImage: false,
    block: { type: "resource", resource },
  };
  const [captured] = clonePendingAttachments([original]);
  assert.ok(captured);
  assert.notEqual(captured, original);
  assert.notEqual(captured.block, original.block);
  assert.notEqual(captured.block.resource, resource);
  assert.deepEqual(captured, original);
  original.name = "edited";
  resource.uri = "file:///changed";
  original.block.type = "changed";
  assert.equal(captured.name, "example");
  assert.equal(captured.block.type, "resource");
  assert.equal((captured.block.resource as typeof resource).uri, "file:///example");
});
