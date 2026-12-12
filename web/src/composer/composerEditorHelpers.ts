import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Theme } from "@mui/material";
import { useMemo } from "react";
import type { Attachment } from "../attachments";
import { createLoadedDesktopVimRuntime } from "../desktop/vim/runtimeLoader";
import type { VimEscapeState } from "../desktop/vim/vimEscapeOwnership";
import { deleteEmptyCodeFenceBackward, deleteTokenBackward } from "../fileTokenWidget";
import { deleteImageTokenBackward, ensureTrailingImageLine } from "../inlineImages";

export function initialComposerSelection(text: string, position: number | undefined) {
  if (position === undefined) return undefined;
  return { selection: { anchor: Math.min(Math.max(0, position), ensureTrailingImageLine(text).length) } };
}

export interface ComposerEditorSelection {
  anchor: number;
  head: number;
}

export interface ComposerEditorHandle {
  focus: () => void;
  hasFocus: () => boolean;
  revealSelection: () => void;
  getValue: () => string;
  editorIdentity?: () => object | undefined;
  removeLeadingText?: (length: number) => boolean;
  applyRemoteText: (next: string) => boolean;
  isComposing?: () => boolean;
  getSelection: () => ComposerEditorSelection;
  focusSelection: (selection: ComposerEditorSelection) => void;
  escapeBelongsToApp: () => boolean;
  focusEnd: () => void;
  insertTrigger: (ch: string) => void;
  insertText: (text: string, selection?: ComposerEditorSelection) => void;
  insertImage: (a: Attachment) => void;
  insertImages: (attachments: Attachment[], selection?: ComposerEditorSelection) => void;
  getInlineAttachment?: (id: string) => Attachment | undefined;
  refreshImages: () => void;
  deleteImage: (id: string) => void;
  clear: () => void;
  consumeSelectedSlashCommand: () => string | null;
  wrap: (before: string, after: string) => void;
  toggleWrap: (marker: string) => void;
  indent: () => void;
  outdent: () => void;
  toggleLinePrefix: (prefix: string) => void;
  cycleHeading: () => void;
  setHeading: (level: number) => void;
  toggleCheckbox: () => void;
  insertLink: () => void;
  insertCodeBlock: () => void;
  undo: () => void;
  redo: () => void;
}

// Just above @codemirror/autocomplete's default 75ms interactionDelay.
export const COMPLETION_ACCEPT_DELAY_MS = 90;

export function completionListVisible(view: EditorView): boolean {
  return view.dom.querySelector(".cm-tooltip-autocomplete") !== null;
}

export function revealFocusedSelection(view: EditorView): void {
  if (!view.hasFocus || !view.dom.isConnected) return;
  view.dispatch({
    effects: EditorView.scrollIntoView(view.state.selection.main.head, {
      y: "nearest",
      yMargin: 12,
    }),
  });
}

export type VimModeEvent = { mode?: string; subMode?: string };
export type CmVimHandle = {
  state?: { vim?: VimEscapeState };
  on?: (event: "vim-mode-change", handler: (e: VimModeEvent) => void) => void;
  off?: (event: "vim-mode-change", handler: (e: VimModeEvent) => void) => void;
};
export type VimApi = {
  getCM: (view: EditorView) => CmVimHandle | null;
};

const EMPTY_PAIR_MARKERS = ["**", "~~", "==", "`", "*", "_"];
export function deleteEmptyMarkerPairBackward(view: EditorView): boolean {
  const { state } = view;
  const r = state.selection.main;
  if (!r.empty) return false;
  const pos = r.head;
  for (const m of EMPTY_PAIR_MARKERS) {
    const k = m.length;
    if (pos - k < 0 || pos + k > state.doc.length) continue;
    if (state.sliceDoc(pos - k, pos) === m && state.sliceDoc(pos, pos + k) === m) {
      view.dispatch({
        changes: { from: pos - k, to: pos + k },
        selection: { anchor: pos - k },
        userEvent: "delete.backward",
      });
      return true;
    }
  }
  return false;
}

export function backspaceChain(view: EditorView): boolean {
  return (
    deleteEmptyMarkerPairBackward(view) ||
    deleteImageTokenBackward(view) ||
    deleteEmptyCodeFenceBackward(view) ||
    deleteTokenBackward(view)
  );
}

export function useVimExtension(
  enabled: boolean,
  apiRef: { current: VimApi | null },
): Extension | null {
  const runtime = useMemo(() => {
    const desktop =
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: fine) and (hover: hover)").matches;
    return enabled && desktop ? createLoadedDesktopVimRuntime() : null;
  }, [enabled]);
  apiRef.current = runtime ? { getCM: runtime.getCM as VimApi["getCM"] } : null;
  return runtime?.extension ?? null;
}

export function buildComposerEditorBoxSx({
  theme,
  fill,
  endInset,
  flushRightScrollbar,
  disabled,
  borderless,
}: {
  theme: Theme;
  fill: boolean;
  endInset: number;
  flushRightScrollbar: boolean;
  disabled: boolean;
  borderless: boolean;
}): Record<string, unknown> {
  return {
    position: "relative",
    borderRadius: `${theme.shape.borderRadius}px`,
    bgcolor: "transparent",
    ...(fill && {
      flex: 1,
      minHeight: 0,
      display: "flex",
      flexDirection: "column",
      "& > *, & .cm-theme-none, & .cm-editor, & .cm-scroller": {
        flex: 1,
        minHeight: 0,
        height: "100%",
      },
    }),
    "& .cm-content": {
      boxSizing: "border-box",
      minHeight: fill ? "100%" : "24px",
      paddingTop: "8.5px",
      paddingBottom: "8.5px",
      paddingLeft: "14px",
      paddingRight: `${String(14 + endInset)}px`,
    },
    ...(flushRightScrollbar && { pr: 0 }),
    cursor: "text",
    "&:hover .composer-notch": disabled || borderless ? {} : { borderColor: "text.primary" },
    "&:focus-within .composer-notch": borderless
      ? {}
      : {
          borderColor: "primary.main",
          borderWidth: "2px",
        },
  };
}

export function buildComposerNotchSx(theme: Theme, disabled: boolean): Record<string, unknown> {
  const restBorder =
    "color-mix(in oklch, var(--cb-text-primary) 23%, transparent)";
  return {
    position: "absolute",
    inset: 0,
    m: 0,
    p: 0,
    pointerEvents: "none",
    borderRadius: "inherit",
    borderStyle: "solid",
    borderWidth: "1px",
    borderColor: disabled ? "action.disabled" : restBorder,
    transition: theme.transitions.create(["border-color", "border-width"], {
      duration: theme.transitions.duration.shorter,
    }),
  };
}
