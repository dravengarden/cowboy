import { useSyncExternalStore } from "react";
import { desktopKeyIntent } from "./keyIntent";
import { isEditableTarget } from "./desktopKeyOwnership";

export function createDesktopCountBuffer() {
  let prefix = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: string) => {
    if (prefix === next) return;
    prefix = next;
    for (const listener of listeners) listener();
  };
  const clear = () => {
    const pending = prefix !== "";
    clearTimeout(timer);
    publish("");
    return pending;
  };
  const peek = () => (prefix === "" ? null : Number(prefix));
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => prefix,
    peek,
    clear,
    consume(defaultCount = 1) {
      const count = peek() ?? defaultCount;
      clear();
      return count;
    },
    feed(event: KeyboardEvent) {
      if (
        event.shiftKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        desktopKeyIntent(event).owner !== "command" ||
        isEditableTarget(event.target)
      )
        return false;
      const digit = /^(?:Digit|Numpad)([0-9])$/.exec(event.code)?.[1];
      if (digit === undefined || (!prefix && digit === "0")) return false;
      publish(String(Math.min(999, Number(prefix + digit))));
      clearTimeout(timer);
      timer = setTimeout(clear, 1200);
      return true;
    },
  };
}

const buffer = createDesktopCountBuffer();
export const feedDesktopCountDigit = buffer.feed;
export const consumeDesktopCount = buffer.consume;
export const peekDesktopCount = buffer.peek;
export const clearDesktopCount = buffer.clear;

if (typeof window !== "undefined") {
  window.addEventListener("blur", clearDesktopCount);
  window.addEventListener("pointerdown", clearDesktopCount, true);
  window.addEventListener("compositionstart", clearDesktopCount, true);
}

export function useDesktopCountPrefix(): string {
  return useSyncExternalStore(buffer.subscribe, buffer.snapshot, () => "");
}
