import { isImeKeyEvent } from "./imeKey";
import { isMac } from "./platform";
import { shortcutKey } from "./desktop/commands/imeShortcut";
import { popupListMotion } from "./desktop/commands/menuNavigation";
import { optionHalfPageSize } from "./ui/workbench/InputPickerChrome";
import type { DesktopFocusLayerEntry } from "./desktop/desktopLayerFocusStore";
import type { DeliveryPickerState } from "./wrapUpDelivery";

/** Shared scoped command table. The extra Desktop verbs are enabled only
 * inside a Desktop picker; the Mobile hardware-key path is unchanged. */
export const DELIVERY_PICKER_COMMANDS = [
  { id: "delivery.activate", keys: ["Enter", "Mod+Enter", "l"] },
  { id: "delivery.next", keys: ["ArrowDown", "j", "Ctrl+J"] },
  { id: "delivery.previous", keys: ["ArrowUp", "k", "Ctrl+K"] },
  { id: "delivery.first", keys: ["Home", "g g"] },
  { id: "delivery.last", keys: ["End", "G"] },
  { id: "delivery.queueFirst", keys: ["Shift+J"] },
  { id: "delivery.saveDraft", keys: ["Mod+S", "d"] },
  { id: "delivery.stop", keys: ["Mod+."] },
  { id: "delivery.close", keys: ["Escape", "h"] },
  { id: "delivery.page", keys: ["Ctrl+D", "Ctrl+U"] },
] as const;

export function desktopIdleDeliveryMenu({
  desktop,
  idleReady = true,
  busy,
  paused,
  queueCount,
  queued,
  queuedEditor,
}: {
  desktop: boolean;
  idleReady?: boolean | undefined;
  busy: boolean;
  paused: boolean;
  queueCount: number;
  queued?: boolean | undefined;
  queuedEditor?: boolean | undefined;
}): boolean {
  return (
    desktop && idleReady && !busy && !paused && queueCount === 0 && (!queued || !!queuedEditor)
  );
}

export interface DeliveryPickerKeys {
  desktop?: boolean;
  saveDraft?: boolean;
  queueFirst?: boolean;
}

export function deliveryPickerLayer(
  id: string,
  saveDraft: boolean,
  busy: boolean,
): DesktopFocusLayerEntry {
  return {
    id,
    kind: "popup",
    label: "Choose delivery",
    mode: "NORMAL",
    hints: [
      { keys: "J/K", label: "Move" },
      { keys: "↵", label: "Choose" },
      ...(saveDraft ? [{ keys: "D", label: "Save to Draft" }] : []),
      ...(busy ? [{ keys: isMac ? "⌘." : "Ctrl+.", label: "Stop turn" }] : []),
      { keys: "Esc", label: "Close" },
    ],
  };
}

export type DeliveryRowId =
  | "steer"
  | "checkpoint"
  | "wrap_up"
  | "next"
  | "front"
  | "pause"
  | "save_draft"
  | "stop";
export interface DeliveryRow {
  id: DeliveryRowId;
  title: string;
  detail?: string | undefined;
  disabled?: boolean;
  shortcut?: string;
}

interface LifecycleRowsInput {
  compactIdle: boolean;
  busy: boolean;
  paused: boolean;
  queued: boolean;
  queuedEditor: boolean;
  queueCount: number;
  saveDraft: boolean;
  contextReady?: boolean;
  /** Keep a once-visible action present (but disabled) if its route expires. */
  visibleRoutes: ReadonlySet<DeliveryRowId>;
  policy: DeliveryPickerState;
}

/** Desktop Cockpit's explicit lifecycle vocabulary. Legacy/Mobile callers
 * keep their original delivery rows and touch geometry. */
export function desktopLifecycleRows({
  compactIdle,
  busy,
  paused,
  queued,
  queuedEditor,
  queueCount,
  saveDraft,
  contextReady = true,
  visibleRoutes,
  policy,
}: LifecycleRowsInput): DeliveryRow[] {
  const rows: DeliveryRow[] = [];
  if (!compactIdle) {
    if (visibleRoutes.has("steer"))
      rows.push({
        id: "steer",
        title: "Steer now",
        detail: policy.steer ? (paused ? "Queue stays paused" : undefined) : policy.unavailable,
        disabled: !policy.steer,
      });
    if (visibleRoutes.has("checkpoint"))
      rows.push({
        id: "checkpoint",
        title: "Next checkpoint",
        detail: policy.checkpoint
          ? paused
            ? "Queue stays paused"
            : undefined
          : policy.unavailable,
        disabled: !policy.checkpoint,
      });
    if (visibleRoutes.has("wrap_up"))
      rows.push({
        id: "wrap_up",
        title: "Wrap up",
        detail: policy.wrapUp ? "Finish current step, then send next" : policy.wrapUpUnavailable,
        disabled: !policy.wrapUp,
      });
    const runNext = busy && !queued && queueCount > 0;
    rows.push({
      id: "front",
      title: queued ? "Move to #1" : runNext ? "Run next · queue first" : "Queue next (#1)",
      ...(runNext ? { shortcut: "Shift+J" } : {}),
      detail:
        queued && queueCount === 0 ? "Already first" : paused ? "Queue stays paused" : undefined,
      disabled: queued && queueCount === 0,
    });
  }
  if (!queued || queuedEditor)
    rows.push({
      id: "next",
      title: compactIdle ? "Send now" : queuedEditor ? "Keep queue position" : "Queue at end",
      detail: paused ? "Queue stays paused" : undefined,
      ...(compactIdle ? { shortcut: "Enter" } : {}),
    });
  if (!queued)
    rows.push({
      id: "pause",
      title: "Queue & pause drain",
      detail: !contextReady
        ? "Resolve the pending agent context first"
        : busy
          ? "Current turn continues"
          : "Queue stays paused",
      disabled: !contextReady,
    });
  if (saveDraft) rows.push({ id: "save_draft", title: "Save to Draft", shortcut: "Mod+S" });
  if (busy || visibleRoutes.has("stop"))
    rows.push({ id: "stop", title: "Stop turn", shortcut: "Mod+.", disabled: !busy });
  return rows;
}

interface PickerCommands {
  interact: () => void;
  activate: (id: string | undefined) => void;
  close: () => void;
  stop: () => void;
  keys?: DeliveryPickerKeys;
}
const owners = new WeakMap<HTMLElement, () => PickerCommands>();
const pendingGo = new WeakMap<HTMLElement, number>();

export function registerDeliveryPickerCommands(
  root: HTMLElement,
  commands: () => PickerCommands,
): void {
  owners.set(root, commands);
}

/** Desktop's central dispatcher and mobile's local menu scope call this same
 * controller. Only the focused registered picker can own these commands. */
export function handleDeliveryPickerKey(event: KeyboardEvent): boolean {
  const focused = event.target instanceof HTMLElement ? event.target : null;
  const root = focused?.closest<HTMLElement>("[data-delivery-picker]");
  const commands = root && owners.get(root)?.();
  if (!root || !commands) return false;
  // MUI MenuItem otherwise interprets an unhandled composition Enter as click.
  let command = deliveryPickerKey(event, commands.keys);
  if (commands.keys?.desktop) {
    if (command === "go") {
      if (event.repeat) command = "consume";
      else {
        const now = Date.now();
        const previous = pendingGo.get(root);
        command = previous !== undefined && now - previous <= 1200 ? "first" : "consume";
        if (command === "first") pendingGo.delete(root);
        else pendingGo.set(root, now);
      }
    } else if (!["Alt", "Control", "Meta", "Shift"].includes(event.key)) pendingGo.delete(root);
  }
  if (
    command === null &&
    (event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter") &&
    (isImeKeyEvent(event) || shortcutKey(event) === null)
  ) {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  if (!command) {
    if (commands.keys?.desktop && shortcutKey(event) === "Escape") {
      // Modified Esc stays with the OS/browser, not MUI's dismiss handler.
      event.stopPropagation();
      return true;
    }
    if (commands.keys?.desktop && shortcutKey(event) === null) {
      // Non-editable popup chrome must not let MUI typeahead or arrows move
      // its cursor during a native composition/post-commit hold.
      event.stopPropagation();
      return true;
    }
    // Legacy Mobile callers already use any user key to pin initial focus.
    if (!commands.keys?.desktop) commands.interact();
    return false;
  }
  commands.interact();
  event.preventDefault();
  event.stopPropagation();
  if (command === "close") commands.close();
  else if (command === "stop") commands.stop();
  else if (command === "save_draft" || command === "front") commands.activate(command);
  else if (command === "activate") {
    commands.activate(
      focused?.closest<HTMLElement>("[data-delivery-command]")?.dataset.deliveryCommand,
    );
  } else if (
    command === "next" ||
    command === "previous" ||
    command === "first" ||
    command === "last" ||
    command === "halfDown" ||
    command === "halfUp"
  ) {
    const rows = Array.from(root.querySelectorAll<HTMLElement>("[data-delivery-command]"));
    if (rows.length === 0) return true;
    const index = rows.indexOf(
      focused?.closest<HTMLElement>("[data-delivery-command]") as HTMLElement,
    );
    const halfPage = command === "halfDown" || command === "halfUp";
    const down = command === "next" || command === "halfDown";
    const next =
      rows[
        command === "first"
          ? 0
          : command === "last"
            ? rows.length - 1
            : index < 0
              ? down
                ? 0
                : rows.length - 1
              : halfPage
                ? Math.max(
                    0,
                    Math.min(
                      rows.length - 1,
                      index + (down ? 1 : -1) * optionHalfPageSize(root, rows[index]),
                    ),
                  )
                : (index + (down ? 1 : rows.length - 1)) % rows.length
      ];
    next?.focus();
    if (commands.keys?.desktop) next?.scrollIntoView({ block: "nearest" });
  }
  return true;
}

export function deliveryPickerKey(
  event: KeyboardEvent,
  { desktop = false, saveDraft = false, queueFirst = false }: DeliveryPickerKeys = {},
):
  | "activate"
  | "next"
  | "previous"
  | "first"
  | "last"
  | "go"
  | "halfDown"
  | "halfUp"
  | "stop"
  | "close"
  | "save_draft"
  | "front"
  | "consume"
  | null {
  const key = shortcutKey(event);
  // On Desktop chrome the shared classifier distinguishes idle CJK markers
  // from native composition; the legacy Mobile Enter guard remains intact.
  if (key === null || (!desktop && key === "Enter" && isImeKeyEvent(event))) return null;
  const mod = event.metaKey || event.ctrlKey;
  if (key === "Escape") {
    if (desktop && (event.shiftKey || mod || event.altKey)) return null;
    return desktop && event.repeat ? "consume" : "close";
  }
  if (mod && key === ".") return event.repeat ? "consume" : "stop";
  if (key === "Enter") {
    if (event.repeat || event.shiftKey) return "consume";
    if (!event.altKey) return "activate";
    return "consume";
  }
  if (
    saveDraft &&
    !event.altKey &&
    ((!mod && key.toLowerCase() === "d") || (mod && !event.shiftKey && key === "s"))
  )
    return event.repeat ? "consume" : "save_draft";
  // Lower-case j (and Ctrl+j) is still movement. The capital J
  // mnemonic is a separate, immediate priority action.
  if (desktop && queueFirst && !mod && !event.altKey && key === "J")
    return event.repeat ? "consume" : "front";
  if (desktop) {
    const motion = popupListMotion(event);
    if (motion === "ArrowDown") return "next";
    if (motion === "ArrowUp") return "previous";
    if (motion === "Escape") return event.repeat ? "consume" : "close";
    if (motion === "Enter") return event.repeat ? "consume" : "activate";
    if (motion === "halfDown" || motion === "halfUp") return motion;
    if (motion === "End") return "last";
    if (motion === "g") return "go";
  }
  if (mod || event.altKey || event.shiftKey) return null;
  if (desktop) {
    if (key === "Home") return "first";
    if (key === "End") return "last";
  }
  if (key === "ArrowDown" || key === "j") return "next";
  if (key === "ArrowUp" || key === "k") return "previous";
  return null;
}
