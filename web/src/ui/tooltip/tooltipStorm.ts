/** Layer T's hover admission policy. This module owns no DOM, React state or
 * focus plane. One coordinator per viewport arbitrates pending/visible hints. */
export type TooltipGroup = "toolbar" | "list" | "diagnostic";

export const TOOLTIP_ENTER_DELAY: Readonly<Record<TooltipGroup, number>> = {
  toolbar: 450,
  list: 550,
  diagnostic: 320,
};
export const TOOLBAR_HANDOFF_DELAY = 140;
export const TOOLBAR_HANDOFF_WINDOW = 250;
export const TOOLTIP_POINTER_REST_MS = 60;
export const TOOLTIP_POINTER_REST_PX = 6;
export const TOOLTIP_COOLDOWN_MS = 400;

interface StormClock {
  now(): number;
  /** Schedule once and return its cancellation function. */
  schedule(delay: number, run: () => void): () => void;
}

const browserClock: StormClock = {
  now: () => performance.now(),
  schedule: (delay, run) => {
    const timer = setTimeout(run, delay);
    return () => clearTimeout(timer);
  },
};

export interface TooltipIntent {
  /** Unique mount identity (not a caller-supplied tooltip DOM id). */
  readonly id: string;
  readonly group: TooltipGroup;
  /** Explicitly controlled hints can omit pointer ownership. */
  readonly containsPointer?: ((target: EventTarget | null) => boolean) | undefined;
  readonly leaveDelay: number;
  readonly onShow: () => void;
  readonly onDismiss: (event: Event) => void;
}

interface Candidate {
  intent: TooltipIntent;
  visible: boolean;
  cancelEnter?: (() => void) | undefined;
  cancelLeave?: (() => void) | undefined;
}

/** Require a brief rest inside the anchor, not simply a long dwell on a
 * large moving target. Accumulate small displacements until they cross the
 * threshold; tiny jitter doesn't restart the timer. No move samples means
 * no sweep (including synthetic enter-only events). */
export class PointerRestGate {
  private origin: { x: number; y: number } | undefined;
  private movedAt = -Infinity;

  move(x: number, y: number, now: number): void {
    if (
      !this.origin ||
      Math.hypot(x - this.origin.x, y - this.origin.y) >= TOOLTIP_POINTER_REST_PX
    ) {
      this.origin = { x, y };
      this.movedAt = now;
    }
  }

  wait(now: number): number {
    return Math.max(0, this.movedAt + TOOLTIP_POINTER_REST_MS - now);
  }

  reset(): void {
    this.origin = undefined;
    this.movedAt = -Infinity;
  }
}

export class TooltipStorm {
  private current: Candidate | undefined;
  private handoff: { id: string; at: number } | undefined;
  private cooldownUntil = -Infinity;
  private readonly rest = new PointerRestGate();

  constructor(private readonly clock: StormClock = browserClock) {}

  /** Both pending and visible intents are exclusive. Hints cannot accumulate
   * independent timers while sweeping across neighbouring rows. */
  enter(intent: TooltipIntent): boolean {
    if (this.clock.now() < this.cooldownUntil) return false;
    if (this.current?.intent.id === intent.id) return true;
    this.dismiss(new Event("tooltip-handoff"), true);
    const now = this.clock.now();
    const warm =
      intent.group === "toolbar" &&
      this.handoff &&
      this.handoff.id !== intent.id &&
      now - this.handoff.at <= TOOLBAR_HANDOFF_WINDOW;
    // Only adjacent toolbar hints share a warm handoff. A list/diagnostic
    // visit, even one that never opens, breaks that sequence.
    if (intent.group !== "toolbar") this.handoff = undefined;
    this.rest.reset();
    const candidate: Candidate = { intent, visible: false };
    this.current = candidate;
    this.scheduleEnter(candidate, warm ? TOOLBAR_HANDOFF_DELAY : TOOLTIP_ENTER_DELAY[intent.group]);
    return true;
  }

  private scheduleEnter(candidate: Candidate, delay: number): void {
    candidate.cancelEnter = this.clock.schedule(delay, () => {
      if (this.current !== candidate) return;
      const rest = this.rest.wait(this.clock.now());
      if (rest > 0) {
        this.scheduleEnter(candidate, rest);
      } else {
        candidate.cancelEnter = undefined;
        candidate.visible = true;
        candidate.intent.onShow();
      }
    });
  }

  move(x: number, y: number): void {
    if (this.current && !this.current.visible) this.rest.move(x, y, this.clock.now());
  }

  /** Capture pointerover as well as anchor leave, since moving DOM can lose
   * a mouseleave. An interactive card only gets grace to cross its gap. */
  pointerOver(event: Event, target = event.target): void {
    const current = this.current;
    if (current?.intent.containsPointer) {
      this.leave(current.intent.id, target, event);
    }
  }

  leave(id: string, target: EventTarget | null, event: Event): void {
    const current = this.current;
    if (current?.intent.id !== id) return;
    if (current.intent.containsPointer?.(target)) {
      current.cancelLeave?.();
      current.cancelLeave = undefined;
      return;
    }
    if (current.visible && current.intent.leaveDelay > 0) {
      current.cancelLeave ??= this.clock.schedule(current.intent.leaveDelay, () => {
        if (this.current === current) this.dismiss(event, true);
      });
    } else {
      this.dismiss(event, true);
    }
  }

  /** All interaction invalidates the current intent and all warmup, even
   * if nothing is showing. Entries during cooldown are ignored, not queued. */
  interact(event: Event): void {
    this.cooldownUntil = this.clock.now() + TOOLTIP_COOLDOWN_MS;
    this.handoff = undefined;
    this.dismiss(event, false);
  }

  cancel(id: string, event: Event): void {
    if (this.current?.intent.id === id) {
      this.handoff = undefined;
      this.dismiss(event, false);
    }
  }

  /** An unmount has no React owner left to notify. Never warm another hint
   * on unmount, suppression, or a programmatic close. */
  release(id: string): void {
    if (this.current?.intent.id === id) {
      this.clearCurrent();
      this.handoff = undefined;
    }
  }

  private clearCurrent(): Candidate | undefined {
    const current = this.current;
    this.current = undefined;
    current?.cancelEnter?.();
    current?.cancelLeave?.();
    this.rest.reset();
    return current;
  }

  private dismiss(event: Event, handoff: boolean): void {
    const current = this.clearCurrent();
    if (!current) return;
    if (current.visible) {
      this.handoff =
        handoff && current.intent.group === "toolbar"
          ? { id: current.intent.id, at: this.clock.now() }
          : undefined;
      current.intent.onDismiss(event);
    }
  }
}

export const tooltipStorm = new TooltipStorm();
