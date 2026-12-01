import { Compartment, type Extension } from "@codemirror/state";
import {
  EditorView,
  placeholder as placeholderExt,
  ViewPlugin,
} from "@codemirror/view";

export interface DynamicPlaceholderController {
  /** Extension slot to include once in the memoized CM6 extension list. */
  extension: (initialText: string) => Extension;
  /** Apply or defer a placeholder text change without rebuilding sibling plugins. */
  sync: (view: EditorView | null | undefined, nextText: string) => void;
}

/**
 * Keeps CM6's placeholder in its own Compartment so dynamic placeholder
 * transitions (e.g. a starting session becoming ready, or agent-context switch)
 * never trigger a full `@uiw/react-codemirror` `StateEffect.reconfigure` that
 * destroys sibling ViewPlugins or aborts an active CJK IME composition.
 */
export function createDynamicPlaceholderController(): DynamicPlaceholderController {
  const compartment = new Compartment();
  let desiredText = "";
  let appliedText = "";
  let activeView: EditorView | null = null;
  let flushScheduled = false;

  const applyIfIdle = (view: EditorView | null | undefined): void => {
    if (!view || view !== activeView || view.composing) return;
    if (appliedText === desiredText) return;
    appliedText = desiredText;
    view.dispatch({
      effects: compartment.reconfigure(placeholderExt(appliedText)),
    });
  };

  const scheduleFlush = (view: EditorView): void => {
    if (flushScheduled) return;
    flushScheduled = true;
    queueMicrotask(() => {
      flushScheduled = false;
      applyIfIdle(view);
    });
  };

  return {
    extension: (initialText: string): Extension => {
      desiredText = initialText;
      appliedText = initialText;
      return [
        compartment.of(placeholderExt(initialText)),
        ViewPlugin.define((view) => {
          activeView = view;
          if (appliedText !== desiredText && !view.composing) {
            scheduleFlush(view);
          }
          return {
            update: (update): void => {
              if (!update.view.composing && appliedText !== desiredText) {
                scheduleFlush(update.view);
              }
            },
            destroy: (): void => {
              if (activeView === view) activeView = null;
            },
          };
        }),
        EditorView.domEventHandlers({
          compositionend: (_event, view) => {
            if (appliedText !== desiredText) scheduleFlush(view);
            return false;
          },
        }),
      ];
    },
    sync: (view: EditorView | null | undefined, nextText: string): void => {
      desiredText = nextText;
      applyIfIdle(view);
    },
  };
}
