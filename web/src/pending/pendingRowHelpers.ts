import { cssTint, tokenVar } from "../ui/themes/variables";
import { type Theme } from "@mui/material";
import type { Dispatch, SetStateAction } from "react";
import { flushSync } from "react-dom";
import {
  type Attachment,
  filesToAttachments,
  fileToAttachment,
  pendingImageAttachment,
  settlePendingAttachments,
  stripImageTokens,
} from "../attachments";
import {
  type NativeClipboardImagePasteRequest,
  runNativeClipboardImagePaste,
} from "../composer/nativeClipboardImagePaste";
import type {
  ComposerEditorHandle,
  ComposerEditorSelection,
} from "../composer/PlatformComposerEditor";
import { desktopItemFocusBoxShadow } from "../desktop/desktopFocusPrimitives";
import { registerInlineAttachment } from "../inlineImages";
import { beginPendingEditEncoding, type PendingEditEncode } from "../pendingEditStore";

export interface PendingEditController {
  isDirty: () => boolean;
  save: () => Promise<void>;
  discard: () => void;
}

// Container-query breakpoint for a row's secondary actions (see PendingPanel's
// containerName). Defined once so the header Reorder toggle, the row's inline
// actions, the kebab, and the always-visible drag grips all flip at the exact
// same panel width.
export const ROW_ACTIONS_INLINE = "@container pendingPanel (min-width: 520px)";

/** Desktop Queue/Draft rows read as lines of the Prompt, not cards: flat,
 *  hairline-separated, with the current row marked by a paint-only 1px
 *  perimeter border instead of a leading left bar or outlined capsule. */
export function desktopPendingRowSx(index: number, reorderable: boolean) {
  const current = {
    bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), 0.05),
    boxShadow: desktopItemFocusBoxShadow,
  };
  return {
    position: "relative",
    pl: reorderable ? "20px" : 0,
    borderTop: index > 0 ? 1 : 0,
    borderColor: "divider",
    outline: "none",
    transition: "background-color 120ms ease, box-shadow 120ms ease",
    "&:hover": {
      bgcolor: (_t: Theme) => cssTint(tokenVar("accent.solid"), 0.025),
    },
    "&:focus, &:focus-within, &[data-desktop-current='true']": current,
    "&:hover .cowboy-pending-grip, &:focus .cowboy-pending-grip, &:focus-within .cowboy-pending-grip":
      { opacity: 1 },
  } as const;
}

export function pendingContentCleared(text: string, attachments: Attachment[]): boolean {
  return stripImageTokens(text).trim() === "" && attachments.length === 0;
}

export function addPendingEditFiles({
  sessionId,
  kind,
  messageId,
  files,
  options = {},
  activeEditEditor,
  setEditAttachments,
}: {
  sessionId: string;
  kind: "queued" | "draft";
  messageId: string;
  files: File[];
  options?: { preserveFocus?: boolean; selection?: ComposerEditorSelection };
  activeEditEditor: () => ComposerEditorHandle | null;
  setEditAttachments: Dispatch<SetStateAction<Attachment[]>>;
}): void {
  if (files.length === 0) return;
  let remaining = files;
  if (options.preserveFocus) {
    const images = remaining.filter((file) => (file.type || "").startsWith("image/"));
    const rest = remaining.filter((file) => !(file.type || "").startsWith("image/"));
    if (images.length > 0) {
      // Match the primary Composer's iOS paste path: place every image and
      // its caret synchronously while the native Paste gesture is live, then
      // replace the object-URL placeholders with durable ACP bytes. Waiting
      // for raster encoding first unmounts the textarea outside UIKit's
      // activation window and loses the keyboard/selection.
      const pending = images.map((file) => pendingImageAttachment(file));
      const settleRecord = beginPendingEditEncoding(sessionId, kind, messageId, pending);
      pending.forEach(registerInlineAttachment);
      setEditAttachments((previous) => [...previous, ...pending]);
      activeEditEditor()?.insertImages(pending, options.selection);
      void Promise.allSettled(
        images.map((file, index) => fileToAttachment(file, pending[index]!.id)),
      ).then((settled) => {
        const completed = settled.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        );
        completed.forEach(registerInlineAttachment);
        settleRecord(completed);
        const completedById = new Map(completed.map((item) => [item.id, item]));
        const failed = pending.filter((item) => !completedById.has(item.id));
        const editor = activeEditEditor();
        failed.forEach((item) => editor?.deleteImage(item.id));
        setEditAttachments((current) => settlePendingAttachments(current, pending, completed));
        editor?.refreshImages();
      });
    }
    if (rest.length === 0) return;
    remaining = rest;
  }
  const settleFiles = beginPendingEditEncoding(sessionId, kind, messageId, []);
  void filesToAttachments(remaining)
    .catch((): Attachment[] => [])
    .then((added) => {
      settleFiles(added);
      if (added.length === 0) return;
      // Mirror addFiles: register bytes BEFORE inserting the token so the
      // inline decoration resolves synchronously, keep editAttachments as the
      // send source, then drop an inline `cowboy-att:` token at the caret.
      added.forEach(registerInlineAttachment);
      setEditAttachments((prev) => [
        ...prev,
        ...added.filter((attachment) => !prev.some((held) => held.id === attachment.id)),
      ]);
      // Insert the token into whichever editor is actually MOUNTED.
      activeEditEditor()?.insertImages(added);
    });
}

export function pastePendingEditClipboardImages({
  sessionId,
  kind,
  messageId,
  request,
  activeEditEditor,
  setEditAttachments,
}: {
  sessionId: string;
  kind: "queued" | "draft";
  messageId: string;
  request: NativeClipboardImagePasteRequest;
  activeEditEditor: () => ComposerEditorHandle | null;
  setEditAttachments: Dispatch<SetStateAction<Attachment[]>>;
}): Promise<void> {
  // Every stage of one paste belongs to the edit it started in.
  const stages: { encode: PendingEditEncode; ids: Set<string> }[] = [];
  return runNativeClipboardImagePaste(request, {
    stage: (pending, selection): void => {
      if (stages[0] !== undefined && !stages[0].encode.alive()) return;
      const editor = activeEditEditor();
      // Extras staged after the editor unmounted get no token from it;
      // the store places them when they settle.
      stages.push({
        encode: beginPendingEditEncoding(sessionId, kind, messageId, editor ? pending : []),
        ids: new Set(pending.map((attachment) => attachment.id)),
      });
      pending.forEach(registerInlineAttachment);
      flushSync(() => {
        setEditAttachments((previous) => [...previous, ...pending]);
        editor?.insertImages(pending, selection);
      });
    },
    settle: (pending, completed): void => {
      completed.forEach(registerInlineAttachment);
      for (const stage of stages) {
        stage.encode(completed.filter((attachment) => stage.ids.has(attachment.id)));
      }
      const completedById = new Map(completed.map((attachment) => [attachment.id, attachment]));
      const editor = activeEditEditor();
      pending
        .filter((attachment) => !completedById.has(attachment.id))
        .forEach((attachment) => editor?.deleteImage(attachment.id));
      setEditAttachments((current) => settlePendingAttachments(current, pending, completed));
      editor?.refreshImages();
    },
  }).finally(() => {
    // A read that failed before settling leaves nothing to wait for.
    for (const stage of stages) stage.encode([]);
  });
}
