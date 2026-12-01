// One HTML stage per page (docs/widget-html.md §8.1, §10, I6): it owns the
// single live frame and the slot it sits in (the inline row, the Desktop
// panel or the immersive modal). A move between slots reparents the frame
// with `Element.moveBefore()`, which keeps its document; where that is
// missing the document restarts with the state-loss notice. The frame is
// never in two places, nothing starts by itself, and a frame left without a
// visible slot, or on a hidden page, is stopped after a short grace.

import type { Theme } from "@mui/material/styles";
import type { FullAppClaim } from "../dom/fullAppOwner";
import {
  type HtmlHostContext,
  type HtmlScheme,
  hostCss,
  hostStyleVariables,
  layoutVariables,
} from "./hostStyles";
import type { HtmlAppHandle, HtmlAppLauncher } from "./htmlAppHost";
import {
  frameLayout,
  type HtmlStagePlacement,
  type HtmlStageTarget,
  presetWidth,
  type ViewportPresetId,
} from "./htmlStageModel";

export const OUT_OF_VIEW_GRACE_MS = 1500;
/** `requestDisplayMode` is honoured this long after a pointer focus (§5). */
export const DISPLAY_MODE_WINDOW_MS = 1000;
/** Two Escapes this close leave the frame for the stage toolbar (§5). */
export const DOUBLE_ESCAPE_MS = 400;
export const STATE_DISCARDED = "The app's state was discarded.";

export type HtmlStageStatus = "idle" | "loading" | "running" | "stopped";

export type HtmlStageSnapshot = {
  target: HtmlStageTarget | null;
  placement: HtmlStagePlacement | null;
  status: HtmlStageStatus;
  /** Why the document stopped, or a notice about the last restart. */
  message: string | null;
  /** The frame-only scheme; `null` follows the app (§6). */
  frameTheme: HtmlScheme | null;
  preset: ViewportPresetId;
  /** The verified source of the running version (view, copy, download). */
  source: string | null;
  /** A guest send waiting for the person's confirmation (§10). */
  pendingSend: string | null;
  droppedSends: number;
  /** Bumped when two Escapes ask for the stage toolbar. */
  toolbarRequest: number;
  /** How far the stage shrinks the preset viewport (§8.2). */
  scale: number;
};

export type HtmlStageDeps = {
  launch: HtmlAppLauncher;
  /** The version's source, verified against `target.sha256`. */
  load: (target: HtmlStageTarget) => Promise<string>;
  /** Takes the page's full-app ownership; a later claim stops this one. */
  claim: (stop: () => void) => FullAppClaim;
  /** A runtime slot shared with phase A apps, or null when none is free. */
  reserve: () => Promise<(() => void) | null>;
  now?: () => number;
};

/** What the page host supplies: the app scheme and a theme per scheme. */
export type HtmlStageEnvironment = {
  appScheme: HtmlScheme;
  themeFor: (scheme: HtmlScheme) => Theme;
  locale: string;
  timeZone: string;
};

type Slot = { element: HTMLElement; width: number; height: number; visible: boolean };

const IDLE: HtmlStageSnapshot = {
  target: null,
  placement: null,
  status: "idle",
  message: null,
  frameTheme: null,
  preset: "fit",
  source: null,
  pendingSend: null,
  droppedSends: 0,
  toolbarRequest: 0,
  scale: 1,
};

type Movable = HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };

/** Whether this engine keeps a frame's document across a reparent. */
export function canMoveFrames(element: unknown): boolean {
  return typeof (element as Movable | null)?.moveBefore === "function";
}

export class HtmlStageStore {
  #snapshot: HtmlStageSnapshot = IDLE;
  readonly #listeners = new Set<() => void>();
  readonly #slots = new Map<HtmlStagePlacement, Slot>();
  #app: HtmlAppHandle | null = null;
  #frame: HTMLIFrameElement | null = null;
  #dock: HTMLElement | null = null;
  #claim: FullAppClaim | null = null;
  #release: (() => void) | null = null;
  #run = 0;
  #grace: ReturnType<typeof setTimeout> | null = null;
  #environment: HtmlStageEnvironment | null = null;
  #touched = false;
  #focusAt = Number.NEGATIVE_INFINITY;
  #escapeAt = Number.NEGATIVE_INFINITY;
  #lastContext = "";
  readonly #now: () => number;
  /** Whether a page host renders the panel and the modal (Desktop only). */
  hosted = 0;
  /** Whether the Conversation pane is wide enough for the panel (§8.2). */
  panelFits = true;

  constructor(private readonly deps: HtmlStageDeps) {
    this.#now = deps.now ?? (() => performance.now());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  getSnapshot = (): HtmlStageSnapshot => this.#snapshot;

  #set(patch: Partial<HtmlStageSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  /** The page host's theme and locale; a change is a context update. */
  setEnvironment(environment: HtmlStageEnvironment): void {
    this.#environment = environment;
    this.#sendContext();
  }

  /** Whether `target` is the document this stage shows. */
  shows(target: Pick<HtmlStageTarget, "sessionId" | "widgetId">): boolean {
    const current = this.#snapshot.target;
    return current?.sessionId === target.sessionId && current.widgetId === target.widgetId;
  }

  /** Run (inline), Fullscreen (panel) or Immersive (§8.1): starts the
   *  document, or moves the live one when it is already this version. */
  open(target: HtmlStageTarget, placement: HtmlStagePlacement): void {
    const current = this.#snapshot.target;
    if (
      current &&
      this.shows(target) &&
      current.version === target.version &&
      this.#snapshot.status !== "stopped"
    ) {
      this.move(placement);
      return;
    }
    this.#stopApp();
    this.#releaseOwnership();
    this.#set({
      ...IDLE,
      target,
      placement,
      status: "loading",
      frameTheme: this.#snapshot.frameTheme,
      preset: this.#snapshot.preset,
      toolbarRequest: this.#snapshot.toolbarRequest,
    });
    this.#start(null);
  }

  /** Moves the live frame to another slot (§8.1). */
  move(placement: HtmlStagePlacement): void {
    if (!this.#snapshot.target || this.#snapshot.placement === placement) return;
    this.#set({ placement });
    const slot = this.#slots.get(placement);
    if (slot) this.#place(slot);
    this.#sendContext();
  }

  /** Close: the document is destroyed, not kept (§10). */
  close(): void {
    this.#stopApp();
    this.#releaseOwnership();
    this.#set({
      ...IDLE,
      frameTheme: this.#snapshot.frameTheme,
      preset: this.#snapshot.preset,
      toolbarRequest: this.#snapshot.toolbarRequest,
    });
  }

  /** Reload restarts the document; it is the only restart after a stop. */
  reload(): void {
    if (!this.#snapshot.target) return;
    const notice = this.#touched ? STATE_DISCARDED : null;
    this.#stopApp();
    this.#releaseOwnership();
    this.#set({ status: "loading", message: null, pendingSend: null });
    this.#start(notice);
  }

  setFrameTheme(scheme: HtmlScheme | null): void {
    this.#set({ frameTheme: scheme });
    this.#sendContext();
  }

  setPreset(preset: ViewportPresetId): void {
    this.#set({ preset });
    this.#layout();
  }

  /** The person answered the pending send (confirmed or not). */
  settleSend(): void {
    this.#set({ pendingSend: null });
  }

  focusFrame(): void {
    this.#frame?.focus();
  }

  /** The frame took focus from a pointer press (§5): the state-loss rule
   *  and `requestDisplayMode` both read it. */
  frameFocused(): void {
    this.#touched = true;
    this.#focusAt = this.#now();
  }

  /** A slot of `placement` mounted at `element`; returns its detach. */
  attach(placement: HtmlStagePlacement, element: HTMLElement): () => void {
    const slot: Slot = { element, width: 0, height: 0, visible: true };
    this.#slots.set(placement, slot);
    if (this.#snapshot.placement === placement) this.#place(slot);
    return () => {
      if (this.#slots.get(placement) === slot) this.#slots.delete(placement);
      // Before React removes the slot's element: park the frame, keeping
      // its document, so the next slot can take it in the same commit.
      if (this.#frame && this.#frame.parentElement === element) this.#park();
    };
  }

  /** A slot's size changed. */
  measure(placement: HtmlStagePlacement, width: number, height: number): void {
    const slot = this.#slots.get(placement);
    if (!slot) return;
    slot.width = width;
    slot.height = height;
    if (this.#snapshot.placement === placement) this.#layout();
  }

  /** A slot came into or left view (IntersectionObserver, page visibility). */
  visibility(placement: HtmlStagePlacement, visible: boolean): void {
    const slot = this.#slots.get(placement);
    if (!slot) return;
    slot.visible = visible;
    this.#reviewVisibility();
  }

  /** The page's own visibility changed. */
  pageVisibility(): void {
    this.#reviewVisibility();
  }

  #start(notice: string | null): void {
    const run = (this.#run += 1);
    const target = this.#snapshot.target;
    if (!target) return;
    this.#touched = false;
    // Ownership is taken when the person acts, so an earlier start still
    // loading cannot displace a later one (fullAppOwner.ts).
    this.#claim = this.deps.claim(() => this.#stopFrame("Another full app started."));
    const claim = this.#claim;
    void (async () => {
      let release: (() => void) | null = null;
      try {
        release = await this.deps.reserve();
        const html = release ? await this.deps.load(target) : "";
        if (run !== this.#run || !claim.owns()) {
          release?.();
          return;
        }
        if (!release) {
          this.#releaseOwnership();
          this.#set({
            status: "stopped",
            message: "Too many apps are running on this page. Close one, then run this again.",
          });
          return;
        }
        this.#release = release;
        this.#launch(html, notice);
      } catch (error: unknown) {
        release?.();
        if (run !== this.#run) return;
        this.#releaseOwnership();
        this.#set({
          status: "stopped",
          message: error instanceof Error ? error.message : "The document could not be loaded.",
        });
      }
    })();
  }

  #launch(html: string, notice: string | null): void {
    const host = this.#hostFor();
    if (!host) {
      this.#stopFrame("The stage is not ready.");
      return;
    }
    const run = this.#run;
    this.#lastContext = JSON.stringify(host.context);
    const app = this.deps.launch(
      { html, styles: [host.css], context: host.context },
      {
        onWritten: () => {
          if (run === this.#run) this.#set({ status: "running" });
        },
        onSend: (text) => {
          if (run !== this.#run) return;
          if (this.#snapshot.pendingSend !== null) {
            this.#set({ droppedSends: this.#snapshot.droppedSends + 1 });
          } else this.#set({ pendingSend: text });
        },
        onKey: () => {
          const now = this.#now();
          if (now - this.#escapeAt <= DOUBLE_ESCAPE_MS) {
            this.#escapeAt = Number.NEGATIVE_INFINITY;
            this.#set({ toolbarRequest: this.#snapshot.toolbarRequest + 1 });
          } else this.#escapeAt = now;
        },
        onDisplayMode: (mode) => {
          if (this.#now() - this.#focusAt > DISPLAY_MODE_WINDOW_MS) return;
          if (mode === "inline") this.move("inline");
          else this.move(this.panelFits ? "panel" : "immersive");
        },
        onStopped: (reason) => {
          if (run !== this.#run) return;
          this.#app = null;
          this.#frame = null;
          this.#releaseOwnership();
          if (reason !== "closed")
            this.#set({ status: "stopped", message: reason, pendingSend: null });
        },
      },
    );
    this.#app = app;
    this.#frame = app.frame;
    this.#set({ source: html, message: notice });
    const slot = this.#snapshot.placement ? this.#slots.get(this.#snapshot.placement) : undefined;
    if (slot) this.#place(slot);
    else this.#park();
  }

  #hostFor(): { css: string; context: HtmlHostContext } | null {
    const environment = this.#environment;
    const target = this.#snapshot.target;
    if (!environment || !target) return null;
    const scheme = this.#snapshot.frameTheme ?? environment.appScheme;
    const slot = this.#snapshot.placement ? this.#slots.get(this.#snapshot.placement) : undefined;
    const layout = frameLayout(this.#snapshot.preset, {
      width: slot?.width ?? 0,
      height: slot?.height ?? 0,
    });
    const variables = hostStyleVariables(environment.themeFor(scheme));
    const base = {
      safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
      containerDimensions: { width: layout.width, height: layout.height, scale: layout.scale },
    };
    const allVariables = { ...variables, ...layoutVariables(base) };
    const context: HtmlHostContext = {
      theme: scheme,
      displayMode: this.#snapshot.placement === "inline" ? "inline" : "fullscreen",
      availableDisplayModes: ["inline", "fullscreen"],
      ...base,
      locale: environment.locale,
      timeZone: environment.timeZone,
      platform: "desktop",
      deviceCapabilities: { touch: false, hover: true },
      styles: { variables: allVariables },
      cowboy: {
        widget: target.handle ?? target.widgetId,
        version: target.version,
        viewport: presetWidth(this.#snapshot.preset) ? this.#snapshot.preset : "fit",
      },
    };
    return { css: hostCss(scheme, allVariables), context };
  }

  #sendContext(): void {
    if (!this.#app) return;
    const host = this.#hostFor();
    if (!host) return;
    const key = JSON.stringify(host.context);
    if (key === this.#lastContext) return;
    this.#lastContext = key;
    this.#app.context(host.context, host.css);
  }

  #layout(): void {
    const placement = this.#snapshot.placement;
    const slot = placement ? this.#slots.get(placement) : undefined;
    const frame = this.#frame;
    if (slot) {
      const { scale } = frameLayout(this.#snapshot.preset, slot);
      if (scale !== this.#snapshot.scale) this.#set({ scale });
    }
    if (frame && slot && frame.parentElement === slot.element) {
      const layout = frameLayout(this.#snapshot.preset, slot);
      frame.style.width = `${layout.width}px`;
      frame.style.height = `${layout.height}px`;
      frame.style.transform = layout.scale < 1 ? `scale(${layout.scale})` : "";
      frame.style.transformOrigin = "top left";
    }
    this.#sendContext();
  }

  /** Puts the frame into `slot`, keeping its document where the engine can. */
  #place(slot: Slot): void {
    const frame = this.#frame;
    if (!frame || frame.parentElement === slot.element) return;
    if (!frame.isConnected) slot.element.append(frame);
    else if (canMoveFrames(slot.element)) (slot.element as Movable).moveBefore?.(frame, null);
    else {
      // Reparenting would reload the frame, which counts as a navigation.
      const notice = this.#touched ? STATE_DISCARDED : null;
      this.#stopApp();
      this.#releaseOwnership();
      this.#set({ status: "loading" });
      this.#start(notice);
      return;
    }
    this.#layout();
    this.#reviewVisibility();
  }

  /** Holds the frame, document intact, while no slot shows it. */
  #park(): void {
    const frame = this.#frame;
    if (!frame || typeof document === "undefined") return;
    if (!this.#dock) {
      const dock = document.createElement("div");
      dock.setAttribute("aria-hidden", "true");
      dock.setAttribute("data-html-frame-dock", "");
      dock.style.cssText =
        "position:fixed;left:-10000px;top:0;width:1px;height:1px;overflow:hidden;pointer-events:none";
      document.body.append(dock);
      this.#dock = dock;
    }
    if (!frame.isConnected) this.#dock.append(frame);
    else if (canMoveFrames(this.#dock)) (this.#dock as Movable).moveBefore?.(frame, null);
    else frame.remove();
    this.#reviewVisibility();
  }

  /** Stops the document after a grace while it is out of view (§10). */
  #reviewVisibility(): void {
    const frame = this.#frame;
    const placement = this.#snapshot.placement;
    const slot = placement ? this.#slots.get(placement) : undefined;
    const pageVisible = typeof document === "undefined" || document.visibilityState !== "hidden";
    const shown = !!frame && !!slot && frame.parentElement === slot.element && slot.visible;
    if (!frame || (shown && pageVisible)) {
      if (this.#grace) clearTimeout(this.#grace);
      this.#grace = null;
      return;
    }
    this.#grace ??= setTimeout(() => {
      this.#grace = null;
      this.#stopFrame("This app was stopped while it was out of view.");
    }, OUT_OF_VIEW_GRACE_MS);
  }

  /** Stops the document but keeps the stage (Reload restarts it). */
  #stopFrame(reason: string): void {
    if (!this.#app && this.#snapshot.status !== "loading") return;
    this.#run += 1;
    this.#stopApp();
    this.#releaseOwnership();
    this.#set({ status: "stopped", message: reason, pendingSend: null });
  }

  #stopApp(): void {
    if (this.#grace) clearTimeout(this.#grace);
    this.#grace = null;
    const app = this.#app;
    this.#app = null;
    this.#frame = null;
    app?.stop("closed");
  }

  #releaseOwnership(): void {
    this.#claim?.release();
    this.#claim = null;
    this.#release?.();
    this.#release = null;
  }
}
