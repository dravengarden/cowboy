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
export const CONTEXT_DOCK_ENTER_MS = 80;

export type ContextDockPhase = "hover" | "fused" | "focus";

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
  /** An exterior action dock is a staged Layer T intent, not another
   * floating-box coordinator. The same owner survives compact → fused. */
  readonly dock?:
    | {
        readonly onPhase: (phase: ContextDockPhase) => void;
        readonly canFuse: (target: EventTarget | null) => boolean;
        readonly fuseOnHover?: boolean | undefined;
        readonly containsSurface: (target: EventTarget | null) => boolean;
        /** A joined, pointer-transparent surface can cover another item.
         * Keep its hover intent across that paint without intercepting clicks. */
        readonly coversPointer?: ((event: Event) => boolean) | undefined;
        readonly containsAction: (target: EventTarget | null) => boolean;
        readonly containsFocus: (target: EventTarget | null) => boolean;
      }
    | undefined;
}

interface Candidate {
  intent: TooltipIntent;
  visible: boolean;
  readonly enteredAt: number;
  focusedAt?: number | undefined;
  fused?: boolean | undefined;
  pointerTarget?: EventTarget | null;
  coveredPointer?: boolean | undefined;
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
    if (this.current?.coveredPointer && this.current.intent.id !== intent.id) return false;
    if (this.current?.intent.id === intent.id) {
      const current = this.current;
      if (current.focusedAt !== undefined && intent.dock) {
        current.focusedAt = undefined;
        this.rest.reset();
        if (intent.dock.fuseOnHover && intent.dock.canFuse(current.pointerTarget ?? null)) {
          current.fused = true;
          intent.dock.onPhase("fused");
        } else {
          intent.dock.onPhase("hover");
          this.scheduleFusion(current, TOOLTIP_ENTER_DELAY.list);
        }
      }
      return true;
    }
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
    const candidate: Candidate = { intent, visible: false, enteredAt: now };
    this.current = candidate;
    this.scheduleEnter(
      candidate,
      intent.dock
        ? CONTEXT_DOCK_ENTER_MS
        : warm
          ? TOOLBAR_HANDOFF_DELAY
          : TOOLTIP_ENTER_DELAY[intent.group],
    );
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
        const dock = candidate.intent.dock;
        if (dock?.fuseOnHover && dock.canFuse(candidate.pointerTarget ?? null)) {
          candidate.fused = true;
          dock.onPhase("fused");
        } else {
          candidate.intent.onShow();
          if (dock && this.current === candidate) {
            this.scheduleFusion(
              candidate,
              Math.max(0, candidate.enteredAt + TOOLTIP_ENTER_DELAY.list - this.clock.now()),
            );
          }
        }
      }
    });
  }

  private scheduleFusion(candidate: Candidate, delay: number): void {
    const dock = candidate.intent.dock;
    if (!dock) return;
    candidate.cancelEnter = this.clock.schedule(delay, () => {
      if (this.current !== candidate) return;
      const rest = this.rest.wait(this.clock.now());
      if (rest > 0) {
        this.scheduleFusion(candidate, rest);
        return;
      }
      candidate.cancelEnter = undefined;
      // Do not unfold under a pointer already aiming at an action. A
      // subsequent genuine host entry can start a new hover dwell.
      if (dock.canFuse(candidate.pointerTarget ?? null)) {
        candidate.fused = true;
        dock.onPhase("fused");
      }
    });
  }

  /** Actual item focus is not hover. It wins immediately (also during
   * keydown's hover cooldown), with no card delay or entrance animation. */
  focusDock(intent: TooltipIntent): void {
    if (!intent.dock) return;
    if (this.current?.intent.id === intent.id && this.current.focusedAt !== undefined) return;
    this.dismiss(new Event("context-dock-focus"), false);
    this.handoff = undefined;
    this.current = {
      intent,
      visible: true,
      enteredAt: this.clock.now(),
      focusedAt: this.clock.now(),
    };
    intent.dock.onPhase("focus");
  }

  blurDock(id: string): void {
    if (this.current?.intent.id === id && this.current.focusedAt !== undefined)
      this.cancel(id, new Event("context-dock-blur"));
  }

  move(x: number, y: number): void {
    const current = this.current;
    if (current && (!current.visible || (current.intent.dock && current.cancelEnter)))
      this.rest.move(x, y, this.clock.now());
  }

  /** Capture pointerover as well as anchor leave, since moving DOM can lose
   * a mouseleave. An interactive card only gets grace to cross its gap. */
  pointerOver(event: Event, target = event.target): void {
    const current = this.current;
    if (!current?.intent.containsPointer) return;
    const previous = current.pointerTarget ?? null;
    current.pointerTarget = target;
    const dock = current.intent.dock;
    current.coveredPointer =
      current.visible && target !== null && dock?.coversPointer?.(event) === true;
    if (current.coveredPointer) {
      current.cancelLeave?.();
      current.cancelLeave = undefined;
      return;
    }
    this.leave(current.intent.id, target, event);
    if (
      this.current === current &&
      dock?.fuseOnHover &&
      current.focusedAt !== undefined &&
      this.clock.now() >= this.cooldownUntil &&
      current.intent.containsPointer(target) &&
      !dock.containsSurface(target) &&
      dock.canFuse(target)
    ) {
      current.focusedAt = undefined;
      current.fused = true;
      dock.onPhase("fused");
      return;
    }
    if (
      this.current === current &&
      dock &&
      current.focusedAt === undefined &&
      current.visible &&
      !current.fused &&
      !current.cancelEnter &&
      dock.containsSurface(previous) &&
      current.intent.containsPointer(target) &&
      !dock.containsSurface(target)
    ) {
      this.rest.reset();
      if (dock.fuseOnHover && dock.canFuse(target)) {
        current.fused = true;
        dock.onPhase("fused");
      } else {
        this.scheduleFusion(current, TOOLTIP_ENTER_DELAY.list);
      }
    }
  }

  leave(id: string, target: EventTarget | null, event: Event): void {
    const current = this.current;
    if (current?.intent.id !== id || current.focusedAt !== undefined) return;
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
    const current = this.current;
    const dock = current?.intent.dock;
    if (current && dock) {
      // Pointer activation must survive capture-phase pointerdown until
      // click. Drag/scroll/layer changes still dismiss the entire surface.
      if (event.type === "pointerdown" && dock.containsAction(event.target)) {
        current.cancelEnter?.();
        current.cancelEnter = undefined;
        return;
      }
      // A motion or focus handoff from window-capture routing (e.g. ^H/^L,
      // ␣SS, gs, Enter) may finish while the row already owns focus. Preserve
      // the pure focus dock whenever focus stays on the dock's anchor; Esc,
      // blur, outside pointerdown, drag, wheel, typing and layer changes still
      // dismiss it cleanly.
      if (current.focusedAt !== undefined) {
        if (
          event.type === "keydown" &&
          (event as KeyboardEvent).key !== "Escape" &&
          dock.containsFocus(event.target)
        ) {
          current.focusedAt = this.clock.now();
          return;
        }
        if (event.type === "pointerdown" && dock.containsFocus(event.target)) {
          current.cancelEnter?.();
          current.cancelEnter = undefined;
          return;
        }
        if (event.type === "scroll" && this.clock.now() - current.focusedAt < 100) return;
      }
    }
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
