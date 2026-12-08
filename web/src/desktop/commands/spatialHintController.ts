import { EditorView } from "@codemirror/view";
import { flushSync } from "react-dom";
import { getCM, Vim } from "@replit/codemirror-vim";
import type { useDesktopWorkspace } from "../DesktopWorkspaceController";
import {
  getTopDesktopFocusLayer,
  pushDesktopFocusLayer,
  removeDesktopFocusLayer,
  updateDesktopFocusLayer,
} from "../desktopLayerFocusStore";
import { focusLayerStore } from "../../ui/primitives/KeyScope";
import { clearDesktopCount } from "./desktopCountBuffer";
import {
  dispatchLeaderDisarm,
  isEditableTarget,
  nativeToggleOwnsSpace,
  regionClaimsKey,
} from "./desktopKeyOwnership";
import { isModifierKey } from "./desktopCommandHelpers";
import { remoteViewerOwnsKey } from "./desktopShortcutScope";
import {
  bindSpatialHintKeyCapture,
  clearSpatialSurfaceG,
  observeSpatialHintG,
} from "./desktopSurfaceKeydown";
import { topmostModal } from "./hintTargets";
import { shortcutKey } from "./imeShortcut";
import { desktopCompositionActive } from "./keyIntent";
import { lockEditableForLeader, unlockEditableForLeader } from "./leaderInputLock";
import {
  activateSpatialHint,
  collectSpatialHints,
  createSpatialGChord,
  resolveSpatialHintPlane,
  sameSpatialHintPlane,
  SPATIAL_HINT_EVENT,
  SPATIAL_HINT_KEYS,
  SPATIAL_HINT_LAYER_ID,
  spatialHintDisposition,
  spatialHintInput,
  spatialHintStillVisible,
  type SpatialHint,
  type SpatialHintPlane,
} from "./spatialHintJump";
import {
  DESKTOP_WORKSPACE_KEYS,
  desktopWorkspaceContinuationKey,
  isDesktopLeaderSpace,
  matchesDesktopWorkspacePrefix,
} from "./workspaceShortcuts";
import { vimSinkAwaitsInput } from "../vim/vimSinkInput";

export interface SpatialHintReading {
  readonly hints: readonly SpatialHint[];
  readonly prefix: string;
}
interface HintSession {
  reading: SpatialHintReading;
  plane: SpatialHintPlane;
  previousFocus: HTMLElement | null;
}
interface HintHost {
  register: () => () => void;
  workspace: () => Pick<ReturnType<typeof useDesktopWorkspace>, "mode" | "selectedSplitter">;
  execute: () => boolean;
  publish: (reading: SpatialHintReading | null) => void;
}

function consume(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const currentFocus = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;

function clearEditorG(target: EventTarget | null): void {
  if (!(target instanceof HTMLElement) || !target.matches("[data-vim-command-sink]")) return;
  const dom = target.closest<HTMLElement>(".cm-editor");
  const view = dom && EditorView.findFromDOM(dom);
  const cm = view && getCM(view);
  // gs is reserved only after an unclaimed, plain Normal g. Clear just
  // its pending Vim command (including a count); do not blur or enter Insert.
  if (cm && !cm.state.vim?.insertMode && !cm.state.vim?.visualMode)
    Vim.handleKey(cm, "<Esc>", "user");
}

function legacyModalOwnsLeader(event: KeyboardEvent): boolean {
  const modal = topmostModal();
  return (
    !!modal &&
    event.target instanceof Node &&
    modal.contains(event.target) &&
    !(
      modal.matches("[data-desktop-shortcut-scope='exclusive']") &&
      !modal.matches("[data-run-config-panel]")
    ) &&
    !modal.querySelector(
      "[data-desktop-modal-keys='own'], [data-delete-session-name], [data-delete-folder-item]",
    )
  );
}

function leaderSpaceAvailable(event: KeyboardEvent): boolean {
  return (
    isDesktopLeaderSpace(event) &&
    !isEditableTarget(event.target) &&
    !nativeToggleOwnsSpace(event.target) &&
    !regionClaimsKey(event.target, "Space") &&
    !vimSinkAwaitsInput(event.target)
  );
}

/** Only the explicitly reserved ; continuation can cross a popup/modal
 * boundary. Other keys keep the local grammar (including the legacy
 * dialog's ordinary leader labels). Insert uses the platform leader, so
 * typing a literal space or semicolon into an editor never starts it. */
function createOverlayPrefix(run: () => void) {
  let armed: { plane: SpatialHintPlane; owner: HTMLElement | null; lock: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let swallowSpace = false;
  function reset() {
    clearTimeout(timer);
    if (armed?.lock && document.documentElement.dataset.desktopLeader !== "armed")
      unlockEditableForLeader();
    armed = null;
  }
  return {
    reset,
    blur() {
      reset();
      swallowSpace = false;
    },
    keyup(event: KeyboardEvent) {
      if (!swallowSpace || event.code !== "Space") return;
      swallowSpace = false;
      if (shortcutKey(event) !== null) consume(event);
    },
    keydown(event: KeyboardEvent, key: string | null): boolean {
      if (key === null) {
        reset();
        return false;
      }
      if (isModifierKey(key)) return false;
      if (armed) {
        const valid =
          sameSpatialHintPlane(armed.plane, resolveSpatialHintPlane()) &&
          armed.owner === currentFocus();
        const continuation = desktopWorkspaceContinuationKey(event);
        reset();
        if (
          valid &&
          continuation === DESKTOP_WORKSPACE_KEYS.spatialHintJump &&
          !event.shiftKey &&
          !event.repeat
        ) {
          consume(event);
          run();
          return true;
        }
      }
      if (event.repeat || (!matchesDesktopWorkspacePrefix(event) && !leaderSpaceAvailable(event)))
        return false;
      const plane = resolveSpatialHintPlane();
      if (!plane.modal && !plane.popup && !plane.blocked) return false;
      const legacy = legacyModalOwnsLeader(event) && !plane.popup;
      armed = { plane, owner: currentFocus(), lock: !legacy };
      if (legacy) return false; // The existing modal leader still renders its labels.
      lockEditableForLeader();
      consume(event);
      swallowSpace = event.code === "Space";
      // Unlike the legacy leader there is no which-key panel in these
      // exclusive surfaces; do not leave an invisible prefix/lock armed.
      timer = setTimeout(reset, 1800);
      return true;
    },
  };
}

function dismissPopup(popup: HTMLElement): void {
  const active = currentFocus();
  (active && popup.contains(active) ? active : popup).dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
}

/** The controller snapshots targets just once when entering HINT; no
 * interactive layout subscriptions or hit-testing during ordinary typing. */
class SpatialHintController {
  private session: HintSession | null = null;
  private openingFrame: number | null = null;
  private pickingFrame: number | null = null;
  private dismissing = false;
  private swallowSpace = false;
  private readonly g = createSpatialGChord();
  private readonly overlayPrefix = createOverlayPrefix(() => this.host().execute());

  constructor(private readonly host: () => HintHost) {}

  private cancelOpening(): void {
    if (this.openingFrame === null) return;
    cancelAnimationFrame(this.openingFrame);
    this.openingFrame = null;
  }
  private cancelPick(): void {
    if (this.pickingFrame === null) return;
    cancelAnimationFrame(this.pickingFrame);
    this.pickingFrame = null;
  }
  private finish(restore: boolean): void {
    const previous = this.session;
    if (!previous) return;
    this.session = null;
    unlockEditableForLeader();
    removeDesktopFocusLayer(SPATIAL_HINT_LAYER_ID);
    this.host().publish(null);
    if (
      restore &&
      previous.previousFocus?.isConnected &&
      previous.previousFocus !== currentFocus() &&
      sameSpatialHintPlane(previous.plane, resolveSpatialHintPlane())
    ) {
      previous.previousFocus.focus({ preventScroll: true });
    }
  }
  private cancel(restore = true): void {
    this.cancelOpening();
    this.cancelPick();
    this.g.reset();
    clearSpatialSurfaceG();
    this.overlayPrefix.reset();
    this.finish(restore);
  }

  private start = (): void => {
    this.openingFrame = null;
    if (desktopCompositionActive()) return;
    const before = resolveSpatialHintPlane();
    if (before.blocked) return;
    // Zen restores the status bar for a live layer. Commit that geometry
    // before measuring the target corners, not after painting their labels.
    flushSync(() =>
      pushDesktopFocusLayer({
        id: SPATIAL_HINT_LAYER_ID,
        kind: "popup",
        label: "HINT",
        hints: SPATIAL_HINT_KEYS,
      }),
    );
    const plane = resolveSpatialHintPlane();
    const hints =
      sameSpatialHintPlane(before, plane) && getTopDesktopFocusLayer()?.id === SPATIAL_HINT_LAYER_ID
        ? collectSpatialHints(plane)
        : [];
    if (hints.length === 0) {
      removeDesktopFocusLayer(SPATIAL_HINT_LAYER_ID);
      return;
    }
    const reading: SpatialHintReading = { hints, prefix: "" };
    // Same native-input lock used by the ordinary leader. Preserve the
    // caret and Vim mode but keep idle CJK markers out of the text client.
    const previousFocus = currentFocus();
    lockEditableForLeader();
    this.session = { reading, plane, previousFocus };
    this.host().publish(reading);
  };

  private open = (): void => {
    if (this.session || this.openingFrame !== null || desktopCompositionActive()) return;
    this.cancelPick();
    dispatchLeaderDisarm();
    this.overlayPrefix.reset();
    this.g.reset();
    clearSpatialSurfaceG();
    clearDesktopCount();
    // The ordinary leader (or the command palette that invoked us) can
    // still be painted until React commits its close. Sample the revealed
    // plane, not the retiring menu.
    this.openingFrame = requestAnimationFrame(this.start);
  };

  private pickOutsidePopup(hint: SpatialHint, original: SpatialHintPlane): void {
    const popup = original.popup;
    if (!popup) return;
    // Closing a MUI popup may asynchronously restore its anchor's focus
    // and aria-hidden siblings. Wait for that close before activating the
    // chosen control; a new user interaction cancels this one-shot handoff.
    const expiry = performance.now() + 1000;
    const tick = () => {
      this.pickingFrame = null;
      if (!hint.element.isConnected || desktopCompositionActive() || performance.now() >= expiry)
        return;
      const plane = resolveSpatialHintPlane();
      if (plane.modal !== original.modal && !plane.blocked) return;
      if (
        plane.blocked ||
        plane.popup === popup ||
        (popup.isConnected && popup.getClientRects().length)
      ) {
        this.pickingFrame = requestAnimationFrame(tick);
        return;
      }
      if (
        spatialHintDisposition(hint.element, plane) === "inside" &&
        spatialHintStillVisible(hint.element, plane)
      )
        activateSpatialHint(hint.element);
    };
    this.dismissing = true;
    try {
      dismissPopup(popup);
    } finally {
      this.dismissing = false;
    }
    this.pickingFrame = requestAnimationFrame(tick);
  }

  private pick(hint: SpatialHint): void {
    const plane = this.session!.plane;
    this.finish(false);
    const current = resolveSpatialHintPlane();
    if (!sameSpatialHintPlane(plane, current) || !spatialHintStillVisible(hint.element, current))
      return;
    if (hint.dismissPopup) this.pickOutsidePopup(hint, plane);
    else activateSpatialHint(hint.element);
  }

  private handleHintKey(event: KeyboardEvent, key: string | null): void {
    if (key === null) {
      this.cancel(false);
      return;
    }
    if (isModifierKey(key)) return;
    // No key behind the mode may run (including Enter/Space on the
    // previously focused button). Genuine composition remains native.
    consume(event);
    if (event.code === "Space") this.swallowSpace = true;
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    const reading = this.session!.reading;
    const input = spatialHintInput(reading.hints, reading.prefix, key);
    if (input.kind === "cancel") this.finish(true);
    else if (input.kind === "pick") {
      const hint = reading.hints.find((candidate) => candidate.label === input.label);
      if (hint) this.pick(hint);
    } else if (input.prefix !== reading.prefix) {
      this.session!.reading = { ...reading, prefix: input.prefix };
      updateDesktopFocusLayer(SPATIAL_HINT_LAYER_ID, { subLabel: input.prefix });
      if (this.session) this.host().publish(this.session.reading);
    }
  }

  private keydown = (event: KeyboardEvent): void => {
    if (this.dismissing) return;
    if (remoteViewerOwnsKey(event)) {
      this.cancel(false);
      return;
    }
    const key = shortcutKey(event);
    if (this.session) {
      this.handleHintKey(event, key);
      return;
    }
    if (this.openingFrame !== null) {
      if (key === null) this.cancel(false);
      else if (!isModifierKey(key)) {
        consume(event);
        if (event.code === "Space") this.swallowSpace = true;
        if (key === "Escape") this.cancelOpening();
      }
      return;
    }
    if (this.pickingFrame !== null) this.cancelPick();
    if (event.defaultPrevented) {
      this.g.reset();
      this.overlayPrefix.reset();
      return;
    }
    if (this.overlayPrefix.keydown(event, key)) {
      this.g.reset();
      return;
    }
    if (observeSpatialHintG(event, this.host().workspace(), this.g, key)) {
      consume(event);
      clearEditorG(event.target);
      this.host().execute();
    }
  };

  private keyup = (event: KeyboardEvent): void => {
    if (this.swallowSpace && event.code === "Space") {
      this.swallowSpace = false;
      if (shortcutKey(event) !== null && !remoteViewerOwnsKey(event)) consume(event);
      return;
    }
    this.overlayPrefix.keyup(event);
  };

  private onPointer = () => this.cancel();
  private onScroll = () => {
    if (this.session || this.openingFrame !== null) this.cancel();
  };
  private onBlur = () => {
    this.cancel();
    this.swallowSpace = false;
    this.overlayPrefix.blur();
  };
  private onComposition = () => this.cancel(false);
  private onFocus = () => {
    if (this.session && currentFocus() !== this.session.previousFocus) this.finish(false);
    this.g.reset();
    clearSpatialSurfaceG();
    this.overlayPrefix.reset();
  };
  private onLayer = () => {
    if (
      this.session &&
      (getTopDesktopFocusLayer()?.id !== SPATIAL_HINT_LAYER_ID ||
        !sameSpatialHintPlane(this.session.plane, resolveSpatialHintPlane()))
    )
      this.finish(false);
  };

  install(): () => void {
    const releaseCommand = this.host().register();
    const releaseKeys = bindSpatialHintKeyCapture({ keydown: this.keydown, keyup: this.keyup });
    const releaseLayer = focusLayerStore.subscribe(this.onLayer);
    window.addEventListener(SPATIAL_HINT_EVENT, this.open);
    window.addEventListener("pointerdown", this.onPointer, true);
    window.addEventListener("click", this.onPointer, true);
    window.addEventListener("scroll", this.onScroll, true);
    window.addEventListener("resize", this.onScroll);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("compositionstart", this.onComposition, true);
    window.addEventListener("focusin", this.onFocus, true);
    return () => {
      releaseCommand();
      releaseKeys();
      releaseLayer();
      this.cancel(false);
      window.removeEventListener(SPATIAL_HINT_EVENT, this.open);
      window.removeEventListener("pointerdown", this.onPointer, true);
      window.removeEventListener("click", this.onPointer, true);
      window.removeEventListener("scroll", this.onScroll, true);
      window.removeEventListener("resize", this.onScroll);
      window.removeEventListener("blur", this.onBlur);
      window.removeEventListener("compositionstart", this.onComposition, true);
      window.removeEventListener("focusin", this.onFocus, true);
    };
  }
}

/** The legacy command host and the production tiling shell are normally
 * mutually exclusive. Keep a single capture/paint owner even during a shell
 * handoff or a fixture that happens to mount both. */
const hosts = new Set<HintHost>();
let releaseController: (() => void) | null = null;

export function mountSpatialHintHost(host: HintHost): () => void {
  hosts.add(host);
  if (!releaseController)
    releaseController = new SpatialHintController(() => hosts.values().next().value!).install();
  return () => {
    if (hosts.values().next().value === host) {
      // Dispose before dropping the current publisher. Never leave a
      // stale HINT layer or an input lock on the outgoing shell.
      releaseController?.();
      releaseController = null;
    }
    hosts.delete(host);
    if (hosts.size && !releaseController)
      releaseController = new SpatialHintController(() => hosts.values().next().value!).install();
  };
}
