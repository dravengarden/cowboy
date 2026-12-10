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
    // Read every layout position once, before picking or moving focus.
    const origin = chip.getBoundingClientRect();
    const geometry = chips.map((el) => ({ el, rect: el.getBoundingClientRect() }));
    const candidates = geometry.filter(({ rect }) =>
      key === "j" ? rect.top > origin.top : rect.top < origin.top,
    );
    const nextTop =
      key === "j"
        ? Math.min(...candidates.map(({ rect }) => rect.top))
        : Math.max(...candidates.map(({ rect }) => rect.top));
    const next = candidates
      .filter(({ rect }) => rect.top === nextTop)
      .sort(
        (a, b) => Math.abs(a.rect.left - origin.left) - Math.abs(b.rect.left - origin.left),
      )[0]?.el;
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
