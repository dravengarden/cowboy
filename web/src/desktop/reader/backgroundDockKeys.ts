import { consumeDesktopCount, feedDesktopCountDigit } from "../commands/desktopCountBuffer";
import { shortcutKey } from "../commands/imeShortcut";

export function handleBackgroundDockMotion(
  event: KeyboardEvent,
  focusPrompt: () => void,
  focusTranscript: () => void,
): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented || event.isComposing)
    return false;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const line = target?.closest<HTMLElement>("[data-background-line]");
  const chip = target?.closest<HTMLElement>("[data-background-line-chip]");
  if (!line || !chip) return false;
  const chips = [...line.querySelectorAll<HTMLElement>("[data-background-line-chip]")];
  const key = shortcutKey(event);
  const action = (el: HTMLElement, verb: string) =>
    el.dispatchEvent(new CustomEvent("background-line-action", { detail: verb }));
  if (feedDesktopCountDigit(event)) {
    // Prefix is consumed by the following motion.
  } else if (key === "h" || key === "l") {
    const i = chips.indexOf(chip) + (key === "h" ? -1 : 1) * consumeDesktopCount();
    chips[Math.max(0, Math.min(chips.length - 1, i))]?.focus({ preventScroll: true });
  } else if (key === "j" || key === "k") {
    const rect = chip.getBoundingClientRect();
    const candidates = chips.filter((el) =>
      key === "j" ? el.offsetTop > chip.offsetTop : el.offsetTop < chip.offsetTop,
    );
    const nextTop =
      key === "j"
        ? Math.min(...candidates.map((el) => el.offsetTop))
        : Math.max(...candidates.map((el) => el.offsetTop));
    const next = candidates
      .filter((el) => el.offsetTop === nextTop)
      .sort(
        (a, b) =>
          Math.abs(a.getBoundingClientRect().left - rect.left) -
          Math.abs(b.getBoundingClientRect().left - rect.left),
      )[0];
    if (next) next.focus({ preventScroll: true });
    else if (key === "j") focusPrompt();
    else focusTranscript();
  } else if (key === "Escape") focusPrompt();
  else if (key === "Enter") {
    if (!event.repeat) chip.click();
  } else if (key === "A") {
    if (!event.repeat) line.dispatchEvent(new Event("background-line-ack-all"));
  } else if (
    (key === "a" && chip.dataset.lineAck) ||
    (key === "x" && chip.dataset.lineStop) ||
    (key === "L" && chip.dataset.lineLocate)
  ) {
    if (!event.repeat) action(chip, key);
  } else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}
