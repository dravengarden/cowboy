import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

/**
 * Steps `fit` up until the strip no longer overflows. More room — the bar
 * growing, a sibling chip shrinking or leaving, or the global font scale
 * changing the root font size (L50) — restarts from full detail; less room
 * (the strip itself squeezed) re-measures and sheds. The overflow check runs
 * only when `fit`, the accounts or a measurement changes, never on every
 * render.
 */
export function useQuotaFit(
  ref: RefObject<HTMLButtonElement | null>,
  /** Identity changes restart from full detail. */
  accounts: unknown,
  /** The last fit step (most shedding). */
  maxFit: number,
): number {
  const [fit, setFit] = useState(0);
  const [epoch, setEpoch] = useState(0);
  useLayoutEffect(() => {
    setFit(0);
  }, [accounts]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && fit < maxFit && el.scrollWidth > el.clientWidth + 1.5) setFit(fit + 1);
  }, [ref, fit, maxFit, epoch, accounts]);
  useEffect(() => {
    const el = ref.current;
    const host = el?.closest<HTMLElement>("[data-ui-chrome-bar]") ?? el?.parentElement;
    if (!el || !host) return undefined;
    const refit = (): void => {
      setFit(0);
      setEpoch((n) => n + 1);
    };
    const remeasure = (): void => setEpoch((n) => n + 1);
    // Room the strip may take: the host minus what everything else beside it
    // needs, at every level between the strip and the host — its own
    // siblings in `ChromeBar.trailing` and the bar's other sections
    // (`leading`, `center`). A rigid box counts with its width; a growing box
    // (a flex-grow spacer, `ChromeBar.leading` with `yieldSide="trailing"`)
    // only fills what is left, so it counts with its content: when the
    // leading segments shrink, the strip regains room (R3-18).
    const inFlow = (node: Element): node is HTMLElement => {
      if (!(node instanceof HTMLElement)) return false;
      const position = getComputedStyle(node).position;
      return position !== "absolute" && position !== "fixed";
    };
    const isYieldFirst = (node: HTMLElement): boolean =>
      node.dataset.uiYieldFirst === "true" ||
      node.querySelector(':scope > [data-ui-yield-first="true"]') !== null;
    const neighbours = (): { node: HTMLElement; grows: boolean }[] => {
      const out: { node: HTMLElement; grows: boolean }[] = [];
      for (let at: HTMLElement | null = el; at && at !== host; at = at.parentElement) {
        for (const sib of Array.from(at.parentElement?.children ?? [])) {
          if (sib === at || !inFlow(sib) || isYieldFirst(sib)) continue;
          out.push({ node: sib, grows: Number.parseFloat(getComputedStyle(sib).flexGrow) > 0 });
        }
      }
      return out;
    };
    const contentWidth = (node: HTMLElement): number => {
      let width = 0;
      for (const child of Array.from(node.children)) {
        if (inFlow(child)) width += child.getBoundingClientRect().width;
      }
      return width;
    };
    const room = (): number => {
      let used = 0;
      for (const { node, grows } of neighbours()) {
        used += grows ? contentWidth(node) : node.getBoundingClientRect().width;
      }
      return host.clientWidth - used;
    };
    let lastRoom = room();
    let elWidth = el.clientWidth;
    let rootFont = getComputedStyle(document.documentElement).fontSize;
    const check = (): void => {
      const nextRoom = room();
      const nextEl = el.clientWidth;
      // Keep the last meaningful measurement so small changes accumulate
      // without repeatedly restarting the fit over fractional-pixel noise.
      if (nextRoom > lastRoom + 1.5) {
        lastRoom = nextRoom;
        refit();
      } else if (nextRoom < lastRoom - 1.5) {
        lastRoom = nextRoom;
        remeasure();
      } else if (nextEl < elWidth - 1.5) {
        remeasure();
      }
      if (Math.abs(nextEl - elWidth) > 1.5) elWidth = nextEl;
    };
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(check);
    // Siblings appearing or leaving change the room without resizing the host.
    const children =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver(() => {
            observeAll();
            check();
          });
    const observeAll = (): void => {
      resize?.disconnect();
      children?.disconnect();
      resize?.observe(host);
      resize?.observe(el);
      for (let at: HTMLElement | null = el; at && at !== host; at = at.parentElement) {
        if (at.parentElement) children?.observe(at.parentElement, { childList: true });
      }
      for (const { node, grows } of neighbours()) {
        resize?.observe(node);
        if (!grows) continue;
        // A growing box keeps its width while its content shrinks: watch the content.
        children?.observe(node, { childList: true });
        for (const child of Array.from(node.children)) resize?.observe(child);
      }
    };
    observeAll();
    const scale =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver(() => {
            const next = getComputedStyle(document.documentElement).fontSize;
            if (next !== rootFont) {
              rootFont = next;
              refit();
            }
          });
    scale?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    return () => {
      resize?.disconnect();
      children?.disconnect();
      scale?.disconnect();
    };
  }, [ref]);
  return fit;
}
