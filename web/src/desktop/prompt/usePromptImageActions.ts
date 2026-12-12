import { useCallback, useEffect, useState } from "react";
import type { ComposerEditorHandle } from "../../ComposerEditor";
import { getInlineImageElementAttachment, setImageTapHandler } from "../../inlineImages";
import { openLightbox } from "../../ResourceLightbox";
import { useReliableTouchTap } from "../../useReliableTouchTap";
import { exclusiveLayerOpen } from "../commands/desktopKeyOwnership";
import { shortcutKey } from "../commands/imeShortcut";

/** The active CM6 buffer already owns attachment reconciliation. Delete its
 * token through the existing imperative editor command, never the hidden
 * new-Prompt attachment list when a pending row is selected. */
export function usePromptImageActions(editorRef: React.RefObject<ComposerEditorHandle | null>) {
  const [imgSel, setImgSel] = useState<{
    id: string;
    el: HTMLElement;
    x: number;
    y: number;
  } | null>(null);
  const closeImgSel = useCallback((): void => {
    setImgSel((previous) => {
      previous?.el.classList.remove("cm-inline-image-selected");
      return null;
    });
  }, []);
  useEffect(() => {
    setImageTapHandler((id, el, x, y) => {
      if (!el.closest('[data-desktop-active-editor="true"]')) return;
      setImgSel((previous) => {
        previous?.el.classList.remove("cm-inline-image-selected");
        el.classList.add("cm-inline-image-selected");
        return { id, el, x, y };
      });
    });
    return () => setImageTapHandler(null);
  }, []);
  useEffect(() => {
    if (!imgSel) return;
    const key = (event: KeyboardEvent): void => {
      if (
        exclusiveLayerOpen() ||
        shortcutKey(event) !== "Escape" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeImgSel();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [imgSel, closeImgSel]);
  const imagePreviewTap = useReliableTouchTap<HTMLButtonElement>(() => {
    const attachment = imgSel && getInlineImageElementAttachment(imgSel.el);
    if (attachment) openLightbox([attachment], 0);
    closeImgSel();
  });
  const imageDeleteTap = useReliableTouchTap<HTMLButtonElement>(() => {
    if (imgSel?.el.isConnected && imgSel.el.closest('[data-desktop-active-editor="true"]'))
      editorRef.current?.deleteImage(imgSel.id);
    closeImgSel();
  });
  return { imgSel, closeImgSel, imagePreviewTap, imageDeleteTap };
}
