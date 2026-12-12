import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../../tools/test-assert.ts";
import type { Attachment } from "../attachments.ts";
import { attachmentTrayForSurface } from "./attachmentPresentation.ts";
import { readComposerSource } from "../appSource.test.ts";

const composerSource = await readComposerSource();
const inlineImagesSource = await readFile(new URL("../inlineImages.ts", import.meta.url), "utf8");
const messagePreviewSource = await readFile(
  new URL("../MessagePreview.tsx", import.meta.url),
  "utf8",
);
const queuedAttachmentSource = await readFile(
  new URL("../QueuedAttachmentChips.tsx", import.meta.url),
  "utf8",
);

function attachment(
  id: string,
  isImage: boolean,
  previewUrl = "data:image/png;base64,c2hvdA==",
): Attachment {
  return {
    id,
    name: `${id}.bin`,
    mimeType: isImage ? "image/png" : "application/octet-stream",
    isImage,
    previewUrl: isImage ? previewUrl : "",
    block: isImage
      ? { type: "image", data: "c2hvdA==", mimeType: "image/png" }
      : { type: "resource", resource: { uri: `file:///${id}` } },
  };
}

test("compact composer keeps token-backed images inline", () => {
  const placed = attachment("placed", true);
  const staged = attachment("staged", true);
  const file = attachment("file", false);
  assertEquals(
    attachmentTrayForSurface([placed, staged, file], "before ![shot](cowboy-att:placed) after").map(
      (a) => a.id,
    ),
    ["staged", "file"],
  );
});

test("token-backed images with no loadable preview stay in the tray", () => {
  const placed = attachment("placed", true, "");
  const staged = attachment("staged", true);
  assertEquals(
    attachmentTrayForSurface([placed, staged], "before ![shot](cowboy-att:placed) after").map(
      (a) => a.id,
    ),
    ["placed", "staged"],
  );
});

test("fullscreen keeps only images without CM inline tokens in its tray", () => {
  const placed = attachment("placed", true);
  const staged = attachment("staged", true);
  const file = attachment("file", false);
  assertEquals(
    attachmentTrayForSurface([placed, staged, file], "before ![shot](cowboy-att:placed) after").map(
      (a) => a.id,
    ),
    ["staged", "file"],
  );
});

test("inline-image Preview dismisses the software keyboard before the lightbox", () => {
  const previewStart = composerSource.indexOf("const previewSelectedImage = useCallback");
  const preview = composerSource.slice(
    previewStart,
    composerSource.indexOf("const deleteSelectedImage", previewStart),
  );
  assertEquals(previewStart >= 0, true);
  assertEquals(preview.includes("noteMobileKeyboardDismissed();"), true);
  assertEquals(preview.includes("dismissMobileSoftwareKeyboard();"), true);
  assertEquals(preview.includes("releaseMobileComposerFocus();"), true);
  assertEquals(preview.includes("openLightbox([att], 0)"), true);
});

test("inline-image actions commit reliable touch pointerup without blurring the editor", () => {
  assertEquals(
    composerSource.includes("const imageDeleteTap = useReliableTouchTap<HTMLButtonElement>("),
    true,
  );
  assertEquals(composerSource.includes("onPointerDown={imageDeleteTap.onPointerDown}"), true);
  assertEquals(composerSource.includes("onPointerUp={imageDeleteTap.onPointerUp}"), true);
  assertEquals(composerSource.includes("onClick={imageDeleteTap.onClick}"), true);
  assertEquals(composerSource.includes("onPointerUp={imagePreviewTap.onPointerUp}"), true);
  const imageActions = composerSource.slice(
    composerSource.indexOf('aria-label="Image actions"'),
    composerSource.indexOf(
      "<SessionActionConfirmDialog",
      composerSource.indexOf('aria-label="Image actions"'),
    ),
  );
  assertEquals(
    imageActions.match(/onMouseDown=\{\(event\): void => event\.preventDefault\(\)\}/g)?.length,
    2,
  );
  assertEquals(
    imageActions.includes(
      "event.preventDefault();\n                  imagePreviewTap.onPointerDown",
    ),
    false,
  );
  assertEquals(
    imageActions.includes(
      "event.preventDefault();\n                  imageDeleteTap.onPointerDown",
    ),
    false,
  );
});

test("pending cards preview token-backed images inline instead of a second chip", () => {
  assertEquals(
    composerSource.includes("attachmentTrayForSurface(seedAttachments, seedText)"),
    true,
  );
  assertEquals(
    composerSource.includes("<MessagePreview text={seedText} attachments={seedAttachments} />"),
    true,
  );
});

test("pending inline images open the lightbox instead of starting an edit", () => {
  assertEquals(
    messagePreviewSource.includes(
      '"& .cm-inline-image": { pointerEvents: "auto", cursor: "pointer" }',
    ),
    true,
  );
  assertEquals(
    inlineImagesSource.includes('img.dataset.pendingContentAction = "attachment-preview"'),
    true,
  );
  assertEquals(
    inlineImagesSource.includes("const readOnly = !view.state.facet(EditorView.editable)"),
    true,
  );
  // Activation is on click: a mouse-press open put the lightbox under the
  // pointer and the release dismissed it as a backdrop tap (Desktop).
  assertEquals(inlineImagesSource.includes("if (readOnly) return;"), true);
  assertEquals(inlineImagesSource.includes("if (readOnly) activatePreview();"), true);
  assertEquals(inlineImagesSource.includes("getInlineImageElementAttachment(img)"), true);
});

test("pending edit surfaces retain previews for attachments without inline tokens", () => {
  assertEquals(
    composerSource.includes("promoteUnplacedImageTokens(message.text, message.attachments)"),
    true,
  );
  assertEquals(
    /const editTrayAttachments = attachmentTrayForSurface\(\s*editAttachments,\s*draft,?\s*\);/u.test(
      composerSource,
    ),
    true,
  );
  assertEquals(composerSource.includes("touchInput && editTrayAttachments.length > 0"), true);
  assertEquals(/attachmentsSlot=\{\s*editTrayAttachments\.length > 0/u.test(composerSource), true);
  assertEquals(composerSource.match(/attachments={editTrayAttachments}/g)?.length, 2);
});

test("attachment-only pending rows retain a full content edit target", () => {
  assertEquals(
    queuedAttachmentSource.includes('data-pending-content-action="attachment-preview"'),
    true,
  );
  assertEquals(queuedAttachmentSource.includes('flexWrap: compact ? "nowrap" : "wrap"'), true);
  assertEquals(composerSource.includes("const pendingEditTap = useReliableTouchTap"), true);
  assertEquals(
    composerSource.includes(
      "data-pending-edit-target\n        {...(!message.schedule && pendingEditTap)}",
    ),
    true,
  );
  assertEquals(composerSource.includes("suppressPendingEditTap"), true);
  assertEquals(composerSource.includes("pendingContentCleared"), true);
  assertEquals(composerSource.includes('target?.closest("[data-pending-content-action]")'), false);
  assertEquals(
    composerSource.includes(
      "\"button, a, input, select, textarea, [role='button'], [data-pending-content-action]\"",
    ),
    true,
  );
  assertEquals(composerSource.includes('data-pending-content-action="row-actions"'), true);
  assertEquals(
    composerSource.includes(
      'cursor: message.schedule ? "default" : touchInput ? "pointer" : "text"',
    ),
    true,
  );
});

test("desktop parked attachments use a bounded strip without changing mobile wrapping", () => {
  assertEquals(queuedAttachmentSource.includes('overflowX: "auto"'), true);
  assertEquals(queuedAttachmentSource.includes("height: compact ? uiSize(44) : 38"), true);
  assertEquals(queuedAttachmentSource.includes("a.compact === b.compact"), true);
});
