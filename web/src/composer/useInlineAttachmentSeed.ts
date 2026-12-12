import type { EditorView } from "@codemirror/view";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { Attachment } from "../attachments";
import { inlineAttachmentSource, seedInlineAttachments } from "../inlineImages";

export function useInlineAttachmentSeed(
  attachments: readonly Attachment[] | undefined,
) {
  const view = useRef<EditorView | undefined>(undefined);
  const source = useRef(attachments);
  source.current = attachments;
  const extension = useMemo(() => inlineAttachmentSource.of(() => source.current), []);
  useLayoutEffect(() => {
    if (view.current && attachments) seedInlineAttachments(view.current, attachments);
  }, [attachments]);
  const onCreateEditor = useCallback((created: EditorView) => {
    view.current = created;
    if (source.current) seedInlineAttachments(created, source.current);
  }, []);
  return { extension, onCreateEditor };
}
