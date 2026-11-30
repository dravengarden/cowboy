/** Wall-clock reads for relative ages and timestamps shown in Views. */
export interface Clock {
  /** Milliseconds since the epoch, like `Date.now()`. */
  now(): number;
}

/**
 * What containers read from the outside world through `useServices()`.
 * Production uses the defaults; scenes and tests inject fakes with
 * `ServicesProvider`. Grow this seam one dependency at a time, when a
 * container that a scene needs is split (design/app/audits/0001-html-widget.md).
 */
export interface Services {
  clock: Clock;
}
