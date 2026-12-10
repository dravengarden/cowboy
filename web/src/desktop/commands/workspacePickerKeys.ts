import type React from "react";
import { desktopImeOwnsKey, shortcutKey } from "./imeShortcut";
import { consumeInputPickerKey } from "./inputPickerNavigation";
import { popupListChordMotion } from "./menuNavigation";

export function handleWorkspaceOptionsKey(
  event: React.KeyboardEvent,
  {
    move,
    jump,
    activate,
    back,
    close,
    focusSearch,
    fromSearch,
    halfPage,
    go,
  }: {
    move: (delta: number) => void;
    jump: (end: boolean) => void;
    activate: () => void;
    back: () => void;
    close: () => void;
    focusSearch: () => void;
    fromSearch: boolean;
    halfPage: () => number;
    go: { current: number | null };
  },
): void {
  const native = event.nativeEvent;
  if (desktopImeOwnsKey(native)) {
    go.current = null;
    event.stopPropagation();
    return;
  }
  const motion = popupListChordMotion(native, go, { search: fromSearch });
  const raw =
    !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      ? shortcutKey(native)
      : null;
  const key = motion ?? raw;
  if (key === "g" && motion) consumeInputPickerKey(event);
  else if (!fromSearch && (key === "Home" || key === "End")) {
    consumeInputPickerKey(event);
    jump(key === "End");
  } else if (key === "halfDown" || key === "halfUp") {
    consumeInputPickerKey(event);
    move((key === "halfDown" ? 1 : -1) * halfPage());
  } else if (key === "ArrowDown" || key === "ArrowUp") {
    consumeInputPickerKey(event);
    move(key === "ArrowDown" ? 1 : -1);
  } else if (key === "Enter" || (!fromSearch && key === "ArrowRight")) {
    consumeInputPickerKey(event);
    if (!event.repeat) activate();
  } else if ((motion === "Escape" && raw !== "Escape") || (!fromSearch && key === "ArrowLeft")) {
    consumeInputPickerKey(event);
    if (!event.repeat) back();
  } else if (!fromSearch && key === "/") {
    consumeInputPickerKey(event);
    focusSearch();
  } else if (key === "Escape") {
    consumeInputPickerKey(event);
    if (!event.repeat) close();
  }
}
