import { Prec, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { getCM, Vim, vim } from "@replit/codemirror-vim";
import { registerVimSink } from "./vimSinkInput";
import { clearImeStatus, setImeCommitted, setImeComposing } from "./imeStatusStore";
import { clearVimMacroRecording, setVimMacroRecording } from "./macroStatusStore";
import { vimCommandKey } from "./vimCommandKey";
import { syncVimCursorOwnership } from "./vimCursorOwnership";
import { connectVimRegisterController } from "./vimRegister";
import { getVimConfigSource, subscribeVimConfigSource } from "../../vimSetting";
import { parseVimConfig } from "./vimConfig";
import { getInsertEscapeConfig, ImeInsertEscapeTracker } from "./imeInsertEscape";
import { isImeKeyEvent } from "../../imeKey";
import { clearNativeCompositionHold } from "../commands/keyIntent";
import { isBrowserChord } from "../commands/desktopKeyOwnership";
import { DESKTOP_EDITOR_INSERT_EVENT } from "../editorInsert";

/** `␣I` (editorInsert.ts): the first Vim editor of the region the leader
 *  addresses takes focus and Vim's `i` at its caret, unless already in Insert. */
const editorInsert = ViewPlugin.define((view) => {
  const onInsert = (event: Event): void => {
    const target = event.target;
    if (event.defaultPrevented || !(target instanceof Node)) return;
    if (!target.contains(view.dom)) return;
    event.preventDefault();
    view.focus();
    const cm = getCM(view);
    if (!cm || cm.state.vim?.insertMode) return;
    Vim.handleKey(cm, "<Esc>", "user");
    Vim.handleKey(cm, "i", "user");
  };
  document.addEventListener(DESKTOP_EDITOR_INSERT_EVENT, onInsert);
  return {
    destroy: () =>
      document.removeEventListener(DESKTOP_EDITOR_INSERT_EVENT, onInsert),
  };
});

/** Apply the user's Vim configuration to codemirror-vim's global keymap.
 *  `mapclear` removes only user mappings, so re-applying after an edit
 *  replaces the previous set instead of stacking it. */
function applyUserVimConfig(): void {
  const config = parseVimConfig(getVimConfigSource());
  Vim.mapclear();
  for (const mapping of config.mappings) {
    try {
      if (mapping.recursive) Vim.map(mapping.lhs, mapping.rhs, mapping.mode as string);
      else Vim.noremap(mapping.lhs, mapping.rhs, mapping.mode as string);
    } catch {
      // One unusable line must not keep the rest of the config from loading.
    }
  }
  Vim.setOption("insertModeEscKeysTimeout", config.timeoutMs);
}
applyUserVimConfig();
subscribeVimConfigSource(applyUserVimConfig);

// Bridge `@replit/codemirror-vim`'s unnamed register with native text fields
// (`inputVim.ts`) so `y`/`d`/`p` flow seamlessly across Prompt, Draft, Review,
// and native inputs without requiring browser clipboard-read permission.
connectVimRegisterController({
  read: () => {
    const reg = Vim.getRegisterController().unnamedRegister;
    return { text: reg.toString(), linewise: reg.linewise };
  },
  write: (text, linewise) => {
    Vim.getRegisterController().pushText(null, "yank", text, linewise);
  },
});

const DIRECT_INSERT_KEYS = new Set(["i", "I", "a", "A", "o", "O", "s", "S", "C", "R"]);
// These commands can replace/create an empty line whose DOM is not available
// until the next layout cycle. Plain i/I/a/A/R only move the logical caret and
// must not schedule a later Selection rewrite that can race fast IME startup.
const STRUCTURAL_INSERT_KEYS = new Set(["o", "O", "s", "S", "C"]);
const VISUAL_INSERT_KEYS = new Set(["A", "c", "C", "I", "s", "S", "R"]);

export function vimMacroRegisterFromMessage(message: string | null | undefined): string | null {
  return /^recording @(.+)$/i.exec(message?.trim() ?? "")?.[1] ?? null;
}

function visualSelectionDecorations(
  view: EditorView,
  visual: boolean,
  linewise: boolean,
): DecorationSet {
  if (!visual) return Decoration.none;
  const ranges = view.state.selection.ranges.flatMap((range) => {
    if (range.empty) return [];
    if (!linewise) {
      return [
        Decoration.mark({ class: "cm-vim-visual-selection" }).range(range.from, range.to),
      ];
    }
    const lines = [];
    let line = view.state.doc.lineAt(range.from);
    const last = view.state.doc.lineAt(Math.max(range.from, range.to - 1));
    while (line.number <= last.number) {
      lines.push(Decoration.line({ class: "cm-vim-visual-line" }).range(line.from));
      if (line.number === last.number) break;
      line = view.state.doc.line(line.number + 1);
    }
    return lines;
  });
  return Decoration.set(ranges, true);
}

/**
 * Desktop-only Vim with composition-aware mode ownership.
 *
 * Keep CodeMirror's contenteditable node stable at all times. When the OS starts
 * a real IME composition outside Insert/Replace, treat that as typing intent and
 * enter Insert before codemirror-vim's own normal-mode input handler can force-end
 * the composition by detaching contenteditable.
 */
export function createImeAutoInsertVim(): {
  extension: Extension;
  getCM: typeof getCM;
} {
  // Native IME owns focus and DOM Selection from compositionstart through
  // compositionend. Vim may change mode in that window, but Cowboy must not
  // move focus or stabilize the caret until the browser commits marked text.
  let composing = false;
  interface CompositionBridge {
    onCompositionStart: () => void;
    onCompositionUpdate: (data: string) => void;
    onCompositionEnd: (data: string) => boolean;
    onCompositionSettled: () => void;
  }
  const bridges = new WeakMap<EditorView, CompositionBridge>();
  // A structural Vim insert command may queue DOM-caret repair for a line that
  // does not exist yet. The first physical key of a native IME reaches the
  // contenteditable before `compositionstart` on macOS. Treat ANY subsequent
  // native input as ownership transfer: every queued RAF/measure from the Vim
  // command must become a no-op, even if compositionstart arrives a frame late.
  let nativeInputEpoch = 0;
  const autoInsert = Prec.highest(EditorView.domEventHandlers({
    compositionstart: (_event, view): boolean => {
      nativeInputEpoch++;
      composing = true;
      const cm = getCM(view);
      const state = cm?.state?.vim;
      setImeComposing(!!cm && !!state && !state.insertMode);
      if (cm && state && !state.insertMode) {
        const region = view.dom.closest<HTMLElement>("[data-desktop-region]");
        if (!region || region.dataset.desktopFocused === "true") {
          // Visual/operator-pending interpret `i` as part of a command. Esc first
          // normalizes every non-insert state and clears partial commands.
          Vim.handleKey(cm, "<Esc>", "user");
          Vim.handleKey(cm, "i", "user");
        }
      }
      bridges.get(view)?.onCompositionStart();
      return false; // Never cancel the native composition.
    },
    compositionupdate: (event, view): boolean => {
      bridges.get(view)?.onCompositionUpdate(event.data ?? "");
      return false;
    },
    compositionend: (event, view): boolean => {
      composing = false;
      const bridge = bridges.get(view);
      if (bridge?.onCompositionEnd(event.data ?? "")) {
        clearImeStatus();
        clearNativeCompositionHold();
        return false;
      }
      setImeCommitted();
      bridge?.onCompositionSettled();
      return false;
    },
    blur: (): boolean => {
      // macOS may transiently blur contenteditable while its candidate window
      // still owns marked text. Clearing `composing` here lets focusout send a
      // Vim Escape before compositionend, stranding the underlined pre-edit
      // text with a dead input channel. The plugin defers a true editor exit
      // until compositionend; an unmount is cleaned up by destroy().
      if (!composing) clearImeStatus();
      return false;
    },
  }));

  const commandSink = ViewPlugin.fromClass(class {
    readonly sink: HTMLDivElement;
    private cm: ReturnType<typeof getCM> = null;
    private focusFrame: number | null = null;
    private modeHandler: (() => void) | null = null;
    private pendingFocusExit = false;
    private originalOpenDialog: NonNullable<ReturnType<typeof getCM>>["openDialog"] | null = null;
    private readonly imeEscape = new ImeInsertEscapeTracker();
    private imeAnchor: { from: number; tailLen: number; replaced: string } | null = null;
    private pendingImeEscape: {
      anchor: { from: number; tailLen: number; replaced: string };
      committedData: string;
      retried: boolean;
      abortTimer: number | null;
      timer: number | null;
    } | null = null;

    constructor(readonly view: EditorView) {
      this.sink = document.createElement("div");
      this.sink.tabIndex = 0;
      this.sink.setAttribute("role", "application");
      this.sink.setAttribute("aria-label", "Vim Normal mode command input");
      this.sink.setAttribute("data-vim-command-sink", "");
      Object.assign(this.sink.style, {
        height: "1px",
        opacity: "0",
        overflow: "hidden",
        pointerEvents: "none",
        position: "absolute",
        width: "1px",
      });
      registerVimSink(this.sink, () => {
        const input = this.cm?.state?.vim?.inputState as
          | { operator?: unknown; keyBuffer?: unknown; selectedCharacter?: unknown }
          | undefined;
        const buffer = input?.keyBuffer as string | readonly string[] | undefined;
        return Boolean(input?.operator) || (buffer?.length ?? 0) > 0;
      });
      this.sink.addEventListener("focus", this.onSinkFocus);
      this.sink.addEventListener("blur", this.onSinkBlur);
      this.sink.addEventListener("keydown", this.onKeyDown);
      // Capture runs before CodeMirror's input pipeline. In particular, the
      // first pinyin key can precede compositionstart, so composition guards
      // alone cannot protect a queued Selection rewrite.
      view.contentDOM.addEventListener("keydown", this.onContentKeyDown, true);
      view.contentDOM.addEventListener("beforeinput", this.onNativeInput, true);
      // Hand Normal-mode focus to the sink from the native focus event, not
      // from CodeMirror's focusChanged update. CM6 reports focus changes from a
      // 10ms timer that compares against the last notified state: a second
      // focus of contentDOM inside that window (a Session switch hands focus
      // to the new Prompt through more than one rAF path) makes the pending
      // blur report a no-op, so no update ever arrives and
      // the editable keeps focus in Normal. The next `i` then reaches macOS
      // as editable input and opens the candidate window.
      view.contentDOM.addEventListener("focus", this.onContentFocus);
      view.dom.addEventListener("focusout", this.onFocusOut);
      view.dom.append(this.sink);
      bridges.set(view, {
        onCompositionStart: this.onImeCompositionStart,
        onCompositionUpdate: this.onImeCompositionUpdate,
        onCompositionEnd: this.onImeCompositionEnd,
        onCompositionSettled: this.onCompositionSettled,
      });
      queueMicrotask(() => this.connect());
    }

    update(): void {
      if (!this.cm) this.connect();
    }

    destroy(): void {
      clearImeStatus();
      // Never rewrite native focus/Selection while an active composition is
      // being torn down. The editor DOM is leaving anyway.
      if (!composing && !this.view.composing) this.normalizeVimState();
      if (this.pendingImeEscape?.abortTimer !== null && this.pendingImeEscape?.abortTimer !== undefined) {
        globalThis.clearTimeout(this.pendingImeEscape.abortTimer);
      }
      if (this.pendingImeEscape?.timer !== null && this.pendingImeEscape?.timer !== undefined) {
        globalThis.clearTimeout(this.pendingImeEscape.timer);
      }
      this.pendingImeEscape = null;
      bridges.delete(this.view);
      if (this.cm && this.modeHandler) {
        this.cm.off?.("vim-mode-change", this.modeHandler);
      }
      if (this.focusFrame !== null) cancelAnimationFrame(this.focusFrame);
      this.sink.removeEventListener("focus", this.onSinkFocus);
      this.sink.removeEventListener("blur", this.onSinkBlur);
      this.sink.removeEventListener("keydown", this.onKeyDown);
      this.view.contentDOM.removeEventListener("keydown", this.onContentKeyDown, true);
      this.view.contentDOM.removeEventListener("beforeinput", this.onNativeInput, true);
      this.view.contentDOM.removeEventListener("focus", this.onContentFocus);
      this.view.dom.removeEventListener("focusout", this.onFocusOut);
      if (this.cm && this.originalOpenDialog) {
        this.cm.openDialog = this.originalOpenDialog;
      }
      this.view.dom.classList.remove("cm-vim-command-focused");
      syncVimCursorOwnership(this.view.dom, false);
      this.sink.remove();
    }

    private connect(): void {
      if (this.cm) return;
      this.cm = getCM(this.view);
      if (!this.cm) return;
      this.installMacroStatusBridge();
      this.modeHandler = (): void => this.syncFocusToMode();
      this.cm.on?.("vim-mode-change", this.modeHandler);
      syncVimCursorOwnership(this.view.dom, !!this.cm.state?.vim?.insertMode);
      this.focusSinkIfNormal();
    }

    private installMacroStatusBridge(): void {
      if (!this.cm || this.originalOpenDialog) return;
      const original = this.cm.openDialog.bind(this.cm);
      this.originalOpenDialog = original;
      this.cm.openDialog = (template, callback, options) => {
        const register = vimMacroRegisterFromMessage(template.textContent);
        if (!register) return original(template, callback, options);
        const stop = (): void => {
          Vim.getVimGlobalState_().macroModeState.exitMacroRecordMode();
        };
        setVimMacroRecording(register, stop);
        return (): void => clearVimMacroRecording(register);
      };
    }

    private clearVimInsertKeyBuffer(): void {
      const inputState = this.cm?.state?.vim?.inputState as { keyBuffer?: string[]; changeQueue?: unknown } | undefined;
      if (inputState?.keyBuffer) inputState.keyBuffer.length = 0;
      if (inputState && "changeQueue" in inputState) inputState.changeQueue = undefined;
    }

    private normalizeVimState(preserveMode = false): void {
      if (composing || this.view.composing) {
        this.pendingFocusExit = true;
        return;
      }
      this.imeEscape.reset();
      this.imeAnchor = null;
      const macro = Vim.getVimGlobalState_().macroModeState;
      if (macro.isRecording) macro.exitMacroRecordMode();
      clearVimMacroRecording();
      if (!this.cm?.state?.vim) return;
      const state = this.cm.state.vim;
      const inputState = state.inputState as
        | { operator?: unknown; keyBuffer?: string[]; changeQueue?: unknown }
        | undefined;
      if (preserveMode && state.insertMode) {
        // Keep Insert mode across Desktop region focus moves, but drop any
        // pending insert-escape prefix (`j` of `jj`) so returning later cannot
        // accidentally pair with the next typed `j`.
        this.clearVimInsertKeyBuffer();
        return;
      }
      const partialCommand = Boolean(inputState?.operator) ||
        (inputState?.keyBuffer?.length ?? 0) > 0;
      if (partialCommand || (!preserveMode && (state.insertMode || state.visualMode))) {
        Vim.handleKey(this.cm, "<Esc>", "user");
      }
    }

    private syncFocusToMode(): void {
      const insertMode = !!this.cm?.state?.vim?.insertMode;
      if (!composing && !this.pendingImeEscape) {
        this.imeEscape.reset();
        this.imeAnchor = null;
      }
      // Vim mode is the cursor authority. Do this before focus transfer so a
      // WebView frame with stale `.cm-focused` state cannot paint both the old
      // Vim layer and the native Insert caret.
      syncVimCursorOwnership(this.view.dom, insertMode);
      if (insertMode) {
        this.focusEditorCaret();
      } else {
        this.focusSinkIfNormal();
      }
    }

    private focusEditorCaret(): void {
      this.view.dom.classList.remove("cm-vim-command-focused");
      // Re-focusing or rewriting Selection after compositionstart detaches
      // macOS marked text from its input context. The editable is already the
      // native composition host, so let the browser own it until commit.
      if (composing || this.view.composing) return;
      // Direct Insert commands focus CodeMirror before Vim mutates its logical
      // selection. The mode-change callback and the explicit post-command sync
      // both arrive afterward; focusing the same contenteditable again is not
      // harmless on macOS because the first IME key can land between those
      // calls. Once the native editable already owns focus, it is the sole
      // focus/Selection owner until the user leaves Insert.
      if (document.activeElement === this.view.contentDOM) return;
      this.view.contentDOM.focus({ preventScroll: true });
    }

    /**
     * An empty CM6 document is represented by a real `.cm-line` containing only
     * the placeholder widgets and a `<br>`. Focusing contentDOM can leave the
     * browser Selection on the content root instead of that line, which gives
     * the native Insert caret no paintable anchor. Repair it synchronously in
     * the Vim keydown handoff, before a following native/IME key can arrive.
     */
    private stabilizeEmptyNativeCaret(): void {
      if (
        this.view.state.doc.length !== 0 ||
        document.activeElement !== this.view.contentDOM ||
        composing || this.view.composing
      ) return;
      const line = this.view.contentDOM.querySelector<HTMLElement>(".cm-line");
      if (!line) return;
      window.getSelection()?.collapse(line, 0);
    }

    private scheduleNativeCaretStabilization(): void {
      if (this.focusFrame !== null) cancelAnimationFrame(this.focusFrame);
      const epoch = nativeInputEpoch;
      this.focusFrame = requestAnimationFrame(() => {
        this.focusFrame = null;
        if (
          epoch !== nativeInputEpoch || !this.cm?.state?.vim?.insertMode ||
          composing || this.view.composing
        ) return;
        this.stabilizeNativeCaret(0, epoch);
      });
    }

    /**
     * Vim's direct Insert commands may edit the document before their mode
     * transition. In particular, o/O create a new empty line. The logical CM6
     * selection is ready synchronously, but the matching `.cm-line` can arrive
     * one layout cycle later. A one-shot domAtPos then returns contentDOM and
     * leaves WebKit/Chromium without a paintable native caret. Run inside CM6's
     * measure queue and retry only while the DOM point is still the root.
     */
    private stabilizeNativeCaret(attempt: number, epoch: number): void {
      this.view.requestMeasure({
        read: () => {
          const head = this.view.state.selection.main.head;
          const dom = this.view.domAtPos(head);
          return { dom, head, atContentRoot: dom.node === this.view.contentDOM };
        },
        write: ({ dom, head, atContentRoot }) => {
          if (
            epoch !== nativeInputEpoch || !this.cm?.state?.vim?.insertMode ||
            composing || this.view.composing
          ) return;
          this.view.contentDOM.focus({ preventScroll: true });
          const selection = window.getSelection();
          if (selection) selection.collapse(dom.node, dom.offset);
          if (atContentRoot && attempt < 2) {
            this.focusFrame = requestAnimationFrame(() => {
              this.focusFrame = null;
              if (
                epoch !== nativeInputEpoch || !this.cm?.state?.vim?.insertMode ||
                composing || this.view.composing
              ) return;
              this.view.dispatch({ selection: { anchor: head } });
              this.stabilizeNativeCaret(attempt + 1, epoch);
            });
          }
        },
      });
    }

    private focusSinkIfNormal(): void {
      // Never acquire focus merely because an editor mounted in Normal mode.
      // The sink may replace focus only while THIS editor still owns it.
      const ownsFocus = this.view.hasFocus || this.view.dom.contains(document.activeElement);
      if (
        ownsFocus && this.cm && !this.cm.state?.vim?.insertMode &&
        document.activeElement !== this.sink
      ) {
        queueMicrotask(() => {
          const stillOwnsFocus = this.view.hasFocus ||
            this.view.dom.contains(document.activeElement);
          if (
            stillOwnsFocus && this.cm && !this.cm.state?.vim?.insertMode &&
            !composing && !this.view.composing
          ) {
            this.sink.focus();
            this.view.dom.classList.add("cm-vim-command-focused");
          }
        });
      }
    }

    private readonly onKeyDown = (event: KeyboardEvent): void => {
      // If a Normal key arrives immediately after an IME `jj` escape, flush
      // the pending cleanup synchronously so the key runs in Normal right away.
      if (this.pendingImeEscape) this.finalizeImeEscape();
      // This sink is non-editable and cannot own marked text. macOS may still
      // report isComposing/229 for physical Normal-mode keys under a CJK input
      // source, so trust the editor's real composition lifecycle instead.
      // The first focus update can precede codemirror-vim's compatibility
      // handle. Reconnect synchronously so the first Normal command is not
      // dropped merely because the sink appeared one microtask early.
      if (!this.cm) this.connect();
      if (
        !this.cm || this.cm.state?.vim?.insertMode || composing ||
        this.view.composing
      ) return;
      const region = this.view.dom.closest<HTMLElement>("[data-desktop-region]");
      if (region && region.dataset.desktopFocused !== "true") return;
      // The global hub yields browser chords; the Normal sink must yield too.
      if (isBrowserChord(event, { normal: true })) return;
      const key = vimCommandKey(event);
      if (!key) return;
      event.preventDefault();
      event.stopPropagation();

      // Commands such as `a` and `o` move the selection or edit the document
      // before entering Insert. Run those with CodeMirror focused so it can
      // synchronize the native DOM selection/caret. The triggering keydown is
      // already consumed by the non-editable sink, so focusing here cannot
      // start an IME composition for this command.
      const wasVisual = !!this.cm.state?.vim?.visualMode;
      const changing = this.cm.state?.vim?.inputState?.operator === "change";
      // o/O are motions in Visual mode (swap the active end), not Insert
      // commands. Conversely c/s/S/C/I/A/R replace a Visual selection and must
      // hand focus to the native editable before codemirror-vim mutates it.
      const directInsert = wasVisual
        ? VISUAL_INSERT_KEYS.has(key)
        : DIRECT_INSERT_KEYS.has(key);
      if (directInsert || changing) this.view.focus();
      Vim.handleKey(this.cm, key, "user");
      const enteredInsert = !!this.cm.state?.vim?.insertMode;
      this.syncFocusToMode();
      if (enteredInsert) this.stabilizeEmptyNativeCaret();
      if (enteredInsert && (STRUCTURAL_INSERT_KEYS.has(key) || wasVisual || changing)) {
        this.scheduleNativeCaretStabilization();
      }
    };

    private readonly onContentFocus = (): void => {
      // A direct Insert command focuses contentDOM before Vim enters Insert in
      // the same keydown; focusSinkIfNormal re-checks the mode in a microtask,
      // after that command has run, so it leaves Insert focus alone.
      if (!this.cm) this.connect();
      else this.focusSinkIfNormal();
    };

    private captureDocAnchor(): { from: number; tailLen: number; replaced: string } {
      const sel = this.view.state.selection.main;
      return {
        from: sel.from,
        tailLen: this.view.state.doc.length - sel.to,
        replaced: this.view.state.sliceDoc(sel.from, sel.to),
      };
    }

    private beginImeEscapeAbort(): void {
      if (this.pendingImeEscape) return;
      const anchor = this.imeAnchor ?? this.captureDocAnchor();
      this.imeAnchor = null;
      // Defer the focus move past the current event turn: blurring synchronously
      // inside `compositionupdate` (or a Process/229 keydown whose SetComposition
      // is still on the C++ stack) makes Chromium refocus `contentDOM` during the
      // paired `beforeinput`/`input` and leave the composition stuck open.
      const pending = {
        anchor,
        committedData: "",
        retried: false,
        abortTimer: null as number | null,
        timer: globalThis.setTimeout(() => this.finalizeImeEscape(), 180),
      };
      this.pendingImeEscape = pending;
      pending.abortTimer = globalThis.setTimeout(() => {
        pending.abortTimer = null;
        if (this.pendingImeEscape !== pending || !this.view.dom.isConnected) return;
        this.view.contentDOM.blur();
        this.sink.focus({ preventScroll: true });
      }, 0);
    }

    private scheduleImeEscapeFinalize(): void {
      const pending = this.pendingImeEscape;
      if (!pending) return;
      if (pending.timer !== null) globalThis.clearTimeout(pending.timer);
      pending.timer = globalThis.setTimeout(() => this.finalizeImeEscape(), 0);
    }

    private finalizeImeEscape(): void {
      const pending = this.pendingImeEscape;
      if (!pending) return;
      if (pending.abortTimer !== null) {
        globalThis.clearTimeout(pending.abortTimer);
        pending.abortTimer = null;
      }
      if (pending.timer !== null) {
        globalThis.clearTimeout(pending.timer);
        pending.timer = null;
      }
      const deleteTo = this.view.state.doc.length - pending.anchor.tailLen;
      if (
        !pending.retried &&
        pending.committedData.length > 0 &&
        deleteTo === pending.anchor.from &&
        pending.anchor.replaced.length === 0
      ) {
        pending.retried = true;
        requestAnimationFrame(() => this.finalizeImeEscape());
        return;
      }
      this.pendingImeEscape = null;
      this.imeEscape.reset();
      this.imeAnchor = null;
      composing = false;
      if (deleteTo >= pending.anchor.from && deleteTo <= this.view.state.doc.length) {
        const targetPos = pending.anchor.from + pending.anchor.replaced.length;
        this.view.dispatch({
          changes: { from: pending.anchor.from, to: deleteTo, insert: pending.anchor.replaced },
          selection: { anchor: targetPos },
          userEvent: "input",
        });
      }
      if (!this.cm) this.connect();
      if (this.cm?.state?.vim?.insertMode) {
        Vim.handleKey(this.cm, "<Esc>", "user");
      }
      clearImeStatus();
      clearNativeCompositionHold();
      this.syncFocusToMode();
    }

    private readonly onContentKeyDown = (event: KeyboardEvent): void => {
      this.onNativeInput();
      if (!this.cm) this.connect();
      if (!this.cm?.state?.vim?.insertMode || this.pendingImeEscape) return;
      // Drop any pending codemirror-vim insert keyBuffer while IME owns keys so
      // browsers that emit literal `key: "j"` with `keyCode: 229` (Safari/WebKit)
      // cannot pair a prior key across composition boundaries.
      if (composing || isImeKeyEvent(event)) this.clearVimInsertKeyBuffer();
      const { sequences, timeoutMs } = getInsertEscapeConfig();
      const action = this.imeEscape.onKeyDown(event, composing, sequences, timeoutMs);
      if (action === "arm") {
        if (!composing || !this.imeAnchor) this.imeAnchor = this.captureDocAnchor();
      } else if (action === "escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.beginImeEscapeAbort();
      }
    };

    private readonly onImeCompositionStart = (): void => {
      this.clearVimInsertKeyBuffer();
      if (this.pendingImeEscape) return;
      if (this.imeEscape.onCompositionStart()) {
        if (!this.imeAnchor) this.imeAnchor = this.captureDocAnchor();
      } else {
        this.imeAnchor = null;
      }
    };

    private readonly onImeCompositionUpdate = (data: string): void => {
      if (!this.cm?.state?.vim?.insertMode || this.pendingImeEscape) return;
      const { sequences, timeoutMs } = getInsertEscapeConfig();
      if (this.imeEscape.onCompositionUpdate(data, sequences, timeoutMs) === "escape") {
        this.beginImeEscapeAbort();
      }
    };

    private readonly onImeCompositionEnd = (data: string): boolean => {
      this.clearVimInsertKeyBuffer();
      this.imeEscape.onCompositionEnd();
      if (!this.pendingImeEscape) {
        this.imeAnchor = null;
        return false;
      }
      this.pendingImeEscape.committedData = data;
      this.scheduleImeEscapeFinalize();
      return true;
    };

    private readonly onNativeInput = (): void => {
      nativeInputEpoch++;
      if (this.focusFrame !== null) {
        cancelAnimationFrame(this.focusFrame);
        this.focusFrame = null;
      }
    };

    private readonly onFocusOut = (): void => {
      // Focus can move between CodeMirror's contenteditable and the IME-safe
      // command sink while changing Vim modes. Only a true exit from this editor
      // normalizes it. Defer until the browser has committed activeElement so a
      // programmatic Desktop region jump and a pointer click share one path.
      queueMicrotask(() => {
        if (!this.view.dom.isConnected || this.view.dom.contains(document.activeElement)) return;
        if (composing || this.view.composing) {
          this.pendingFocusExit = true;
          return;
        }
        clearImeStatus();
        // Workspace-prefix navigation is focus movement, not an implicit Vim
        // Escape. Preserve Insert/Visual mode, selection, and caret while
        // another Cowboy region owns focus. Partial operators and macro
        // recording still end here so they cannot leak into another region.
        if (
          document.activeElement instanceof Element &&
          document.activeElement.closest("[data-desktop-region]") !== null
        ) {
          this.normalizeVimState(true);
          return;
        }
        this.normalizeVimState();
      });
    };

    private readonly onCompositionSettled = (): void => {
      if (!this.pendingFocusExit) return;
      this.pendingFocusExit = false;
      // compositionend can precede the final activeElement update. Normalize
      // only when focus truly remained outside; a candidate-window focus bounce
      // that returned inside must preserve the editor's current Vim mode.
      queueMicrotask(() => {
        if (
          !this.view.dom.isConnected || this.view.dom.contains(document.activeElement)
        ) return;
        clearImeStatus();
        if (
          document.activeElement instanceof Element &&
          document.activeElement.closest("[data-desktop-region]") !== null
        ) {
          this.normalizeVimState(true);
          return;
        }
        this.normalizeVimState();
      });
    };

    private readonly onSinkFocus = (): void => {
      this.view.dom.classList.add("cm-vim-command-focused");
    };

    private readonly onSinkBlur = (): void => {
      this.view.dom.classList.remove("cm-vim-command-focused");
    };
  });

  // Normal/Visual intentionally focus the non-editable command sink so the OS
  // input method cannot open a candidate window. Native browser selection is
  // not painted while that sink owns focus, which made v/V change Vim state but
  // look inert. Paint only the Visual range as a Desktop decoration. Do not use
  // CM6 drawSelection(): it hides the native Insert caret and breaks IME marked
  // text, the reason this runtime has a command sink in the first place.
  const visualSelection = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    private cm: ReturnType<typeof getCM> = null;
    private visual = false;
    private linewise = false;
    private modeHandler: ((event: { mode?: string }) => void) | null = null;

    constructor(readonly view: EditorView) {
      this.decorations = Decoration.none;
      queueMicrotask(() => this.connect());
    }

    update(update: ViewUpdate): void {
      if (!this.cm) this.connect();
      if (update.selectionSet || update.docChanged) {
        this.linewise = !!this.cm?.state?.vim?.visualLine;
        this.decorations = visualSelectionDecorations(
          update.view,
          this.visual,
          this.linewise,
        );
      }
    }

    destroy(): void {
      if (this.cm && this.modeHandler) this.cm.off?.("vim-mode-change", this.modeHandler);
    }

    private connect(): void {
      if (this.cm) return;
      this.cm = getCM(this.view);
      if (!this.cm) return;
      this.visual = !!this.cm.state?.vim?.visualMode;
      this.linewise = !!this.cm.state?.vim?.visualLine;
      this.decorations = visualSelectionDecorations(this.view, this.visual, this.linewise);
      this.modeHandler = (event): void => {
        this.visual = event.mode === "visual";
        this.linewise = !!this.cm?.state?.vim?.visualLine;
        this.decorations = visualSelectionDecorations(
          this.view,
          this.visual,
          this.linewise,
        );
        // The mode can change without a document/selection transaction (plain
        // `v` at a caret). An empty dispatch asks CM6 to read the new plugin
        // decorations without moving focus or native Selection.
        queueMicrotask(() => {
          if (this.view.dom.isConnected) this.view.dispatch({});
        });
      };
      this.cm.on?.("vim-mode-change", this.modeHandler);
    }
  }, {
    decorations: (plugin) => plugin.decorations,
  });

  return { extension: [autoInsert, vim(), commandSink, visualSelection, editorInsert], getCM };
}
