import type { HtmlStageStore } from "../widgets/html/htmlStageStore";

/** Wall-clock reads for relative ages and timestamps shown in Views. */
export interface Clock {
  /** Milliseconds since the epoch, like `Date.now()`. */
  now(): number;
}

/** Scripted HTML widgets (docs/widget-html.md §8): the page's one stage and
 *  whether this client may run them at all. */
export interface HtmlApps {
  stage: HtmlStageStore;
  /** An admitted engine and a Controller with `widgets.html_apps` on. */
  available(): Promise<boolean>;
}

/**
 * What containers read from the outside world through `useServices()`.
 * Production uses the defaults; scenes and tests inject fakes with
 * `ServicesProvider`. Grow this seam one dependency at a time, when a
 * container that a scene needs is split (design/app/audits/0001-html-widget.md).
 */
export interface Services {
  clock: Clock;
  htmlApps: HtmlApps;
}
