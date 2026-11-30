import type { EditorView } from "@codemirror/view";
import { clipboardFiles } from "../attachments";
import {
  markdownLinkForPastedUrl,
  pastedTextBeatsFiles,
} from "./clipboardPastePolicy";
import { clipboardHtmlToMarkdown } from "./htmlToMarkdown";
import { hasNativeClipboardBridge } from "./clipboardPort";
import { readWebClipboard } from "./webClipboard";
import {
  reportRichTextPaste,
  type RichTextSurface,
} from "./richtextTelemetry";
import { sanitizeUiTraceId } from "../uiTelemetry";

/** Handles Obsidian-ordered CM6 paste (URL link, desktop HTML->Markdown,
 *  image files, empty-DataTransfer touch fallback) with RichText telemetry. */
export function handleComposerPasteEvent(
  event: ClipboardEvent,
  view: EditorView,
  opts: {
    touchInput: boolean;
    sessionId?: string | undefined;
    onPasteFiles?: ((files: File[]) => void) | undefined;
  },
): boolean {
  const cb = event.clipboardData;
  if (!cb) return false;
  const surface: RichTextSurface = opts.touchInput ? "mobile" : "desktop";
  const traceId = sanitizeUiTraceId("ed", opts.sessionId);
  const text = cb.getData("text/plain") || cb.getData("text/uri-list");
  const files = pastedTextBeatsFiles(cb) ? [] : clipboardFiles(cb);
  const consumesFiles = files.length > 0 && !!opts.onPasteFiles;

  const main = view.state.selection.main;
  const link = files.length === 0 && !view.composing
    ? markdownLinkForPastedUrl(view.state.sliceDoc(main.from, main.to), text)
    : null;
  if (link !== null) {
    event.preventDefault();
    view.dispatch({
      changes: { from: main.from, to: main.to, insert: link },
      selection: { anchor: main.from + link.length },
      scrollIntoView: true,
      userEvent: "input.paste",
    });
    reportRichTextPaste({
      traceId,
      surface,
      kind: "url_link",
      insertedLen: link.length,
      headBefore: main.head,
      headAfter: view.state.selection.main.head,
      docLenAfter: view.state.doc.length,
    });
    return true;
  }
  const markdown = !opts.touchInput && files.length === 0 && !view.composing
    ? clipboardHtmlToMarkdown(cb.getData("text/html"))
    : null;
  if (markdown !== null) {
    event.preventDefault();
    view.dispatch({
      changes: { from: main.from, to: main.to, insert: markdown },
      selection: { anchor: main.from + markdown.length },
      scrollIntoView: true,
      userEvent: "input.paste",
    });
    reportRichTextPaste({
      traceId,
      surface,
      kind: "html_markdown",
      insertedLen: markdown.length,
      headBefore: main.head,
      headAfter: view.state.selection.main.head,
      docLenAfter: view.state.doc.length,
    });
    return true;
  }
  if (consumesFiles) {
    event.preventDefault();
    opts.onPasteFiles?.(files);
    reportRichTextPaste({
      traceId,
      surface,
      kind: "images",
      insertedLen: 0,
      fileCount: files.length,
      headBefore: main.head,
      headAfter: view.state.selection.main.head,
      docLenAfter: view.state.doc.length,
    });
    return true;
  }
  if (text !== "" || files.length > 0) return false;
  event.preventDefault();
  if (opts.touchInput && opts.onPasteFiles && !hasNativeClipboardBridge()) {
    void readWebClipboard().then((contents) => {
      if (contents.files.length > 0) opts.onPasteFiles?.(contents.files);
    });
  }
  reportRichTextPaste({
    traceId,
    surface,
    kind: "empty_fallback",
    insertedLen: 0,
    headBefore: main.head,
    headAfter: view.state.selection.main.head,
    docLenAfter: view.state.doc.length,
  });
  return true;
}
