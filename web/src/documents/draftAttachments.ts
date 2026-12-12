import type { MutableRefObject } from "react";
import { type Attachment, fileToAttachment, pendingImageAttachment } from "../attachments";
import type {
  ComposerEditorHandle,
  ComposerEditorSelection,
} from "../composer/PlatformComposerEditor";
import { finishInlineImageEncoding } from "../inlineImages";
import { draftAttachmentsFit } from "./model";

export function attachDraftFiles({
  files,
  selection,
  deleted,
  attachmentsRef,
  setAttachments,
  editor,
  mounted,
  setError,
  encoding,
  schedule,
}: {
  files: File[];
  selection?: ComposerEditorSelection | undefined;
  deleted: boolean;
  attachmentsRef: MutableRefObject<readonly Attachment[]>;
  setAttachments: (next: readonly Attachment[]) => void;
  editor: MutableRefObject<ComposerEditorHandle | null>;
  mounted: MutableRefObject<boolean>;
  setError: (message: string) => void;
  encoding: MutableRefObject<Set<Promise<void>>>;
  schedule: () => void;
}): void {
  if (deleted || !files.length) return;
  const pending = files
    .filter((file) => file.type.startsWith("image/"))
    .map((file) => ({ file, attachment: pendingImageAttachment(file) }));
  const placeholders = pending.map((item) => item.attachment);
  attachmentsRef.current = [...attachmentsRef.current, ...placeholders];
  setAttachments(attachmentsRef.current);
  if (placeholders.length) {
    editor.current?.insertImages(placeholders, selection);
  }
  const task = (async () => {
    for (const file of files) {
      const placeholder = pending.find((item) => item.file === file)?.attachment;
      try {
        const attached = await fileToAttachment(file, placeholder?.id);
        if (placeholder && !attachmentsRef.current.some((a) => a.id === placeholder.id)) {
          finishInlineImageEncoding([placeholder], [attached]);
          continue;
        }
        const next = [...attachmentsRef.current.filter((a) => a.id !== attached.id), attached];
        // Refuse here what the server would refuse on every later save.
        if (!draftAttachmentsFit(next.filter((a) => !a.pending))) {
          throw new Error(
            `${
              file.name || "This file"
            } does not fit. A draft holds up to 100 attachments and 8 MB in total.`,
          );
        }
        attachmentsRef.current = next;
        if (placeholder) finishInlineImageEncoding([placeholder], [attached]);
        if (mounted.current) {
          setAttachments(attachmentsRef.current);
          editor.current?.refreshImages();
        }
      } catch (cause) {
        if (placeholder) {
          finishInlineImageEncoding([placeholder], []);
          attachmentsRef.current = attachmentsRef.current.filter((a) => a.id !== placeholder.id);
          editor.current?.deleteImage(placeholder.id);
        }
        if (mounted.current) {
          setError(cause instanceof Error ? cause.message : "Could not attach file");
        }
      }
    }
  })();
  encoding.current.add(task);
  void task.finally(() => {
    encoding.current.delete(task);
    if (mounted.current) schedule();
  });
}
