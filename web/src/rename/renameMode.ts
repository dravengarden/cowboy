import { useSyncExternalStore } from "react";
import { isInputVimNormal, subscribeInputVimMode } from "../desktop/vim/inputVim";
import { renameController } from "./renameController";

function subscribe(listener: () => void) {
  const offEdit = renameController.subscribe(listener);
  const offVim = subscribeInputVimMode(listener);
  return () => {
    offEdit();
    offVim();
  };
}

/** Only mode transitions invalidate the status line, not each keystroke. */
function readMode(): "insert" | "normal" | null {
  if (!renameController.get().editing) return null;
  return isInputVimNormal(document.activeElement) ? "normal" : "insert";
}

export function useInlineRenameMode() {
  return useSyncExternalStore(subscribe, readMode, () => null);
}
