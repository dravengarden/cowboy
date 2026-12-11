import type { TooltipIntent, TooltipStorm } from "./tooltipStorm";
import { tooltipStorm } from "./tooltipStorm";

/** A marker registers its persistent row, not its transient Portal buttons.
 * The shared Layer T observer admits at most one hover host alongside an
 * explicit cursor-owned card. Resting rows need neither timers nor observers
 * nor state updates. */
export interface ContextDockHost {
  anchor: HTMLElement;
  intent: TooltipIntent;
  /** Commands remain row-owned even when the exterior surface is dismissed. */
  invoke: (key: string) => boolean;
  hasAction: (key: string) => boolean;
}

const hosts = new WeakMap<HTMLElement, ContextDockHost>();

function hostFor(target: EventTarget | null): ContextDockHost | undefined {
  let element = typeof Element !== "undefined" && target instanceof Element ? target : null;
  for (; element; element = element.parentElement) {
    const host = hosts.get(element as HTMLElement);
    if (host) return host.anchor.hasAttribute("data-ui-inline-editing") ? undefined : host;
  }
  return undefined;
}

export function registerContextDock(host: ContextDockHost): () => void {
  hosts.set(host.anchor, host);
  return () => {
    if (hosts.get(host.anchor) === host) hosts.delete(host.anchor);
    tooltipStorm.release(host.intent.id);
  };
}

export function contextDockOwnsHint(target: Element): boolean {
  return Boolean(target.closest("[data-ui-context-dock], [data-ui-inline-editing]") || hostFor(target));
}

export function hasContextDockAction(anchor: HTMLElement, key: string): boolean {
  return hosts.get(anchor)?.hasAction(key) ?? false;
}

export function invokeContextDockAction(anchor: HTMLElement, key: string): boolean {
  return hosts.get(anchor)?.invoke(key) ?? false;
}

export function enterContextDock(storm: TooltipStorm, event: MouseEvent, layerLive: boolean): void {
  if (!layerLive || event.buttons !== 0) return;
  const host = hostFor(event.target);
  if (!host || host === hostFor(event.relatedTarget)) return;
  if (host.intent.dock?.containsSurface(event.relatedTarget)) return;
  storm.enter(host.intent);
}

const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

export function contextDockFocusIn(
  storm: TooltipStorm,
  event: FocusEvent,
  layerLive: boolean,
): void {
  const host = hostFor(event.target);
  if (!layerLive || !host || host === hostFor(event.relatedTarget)) return;
  if (
    typeof Element !== "undefined" &&
    event.target instanceof Element &&
    event.target.closest(EDITABLE)
  )
    return;
  storm.focusDock(host.intent);
}

export function restoreContextDockFocus(storm: TooltipStorm, target: EventTarget | null): void {
  const host = hostFor(target);
  if (host && target instanceof Element && !target.closest(EDITABLE)) storm.focusDock(host.intent);
}

export function contextDockFocusOut(storm: TooltipStorm, event: FocusEvent): void {
  const host = hostFor(event.target);
  if (host && host !== hostFor(event.relatedTarget)) storm.blurDock(host.intent.id);
}
