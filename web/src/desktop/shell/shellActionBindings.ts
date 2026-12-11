import type { DesktopShellResilienceHostProps } from "../DesktopShellResilienceHost";
import { sameEffect } from "./resilienceModel";
import { canCheckDelivery } from "../../nativeDeliveryState";

export type ShellActionKey =
  | "⌘R"
  | "Esc"
  | "␣."
  | "␣TA"
  | "␣TR"
  | "␣TU"
  | "␣A"
  | "␣,"
  | "␣NS"
  | "␣K"
  | "R"
  | "⌘↵";
export interface ShellActionInputs extends DesktopShellResilienceHostProps {
  retrySync?: () => void;
  verifySession?: () => void;
  /** Fenced sync never retries silently. */
  fenced?: boolean;
}

/** Context-sensitive callback table for the stage's existing command owner.
 * A visible decision/modal exclusively owns its action keys; do not dispatch a
 * background command if a modal is pending, or a stale effect was captured. */
export function shellActionBinding(
  input: ShellActionInputs,
  key: ShellActionKey,
): (() => void) | undefined {
  const uncertain = input.uncertain;
  if (uncertain) {
    if (uncertain.saving) return undefined;
    if (key === "Esc") return uncertain.dismiss;
    if (key === "⌘↵" && sameEffect(uncertain.captured, uncertain.current))
      return () => uncertain.confirm(uncertain.captured);
    return undefined;
  }
  const prior = input.priorSend;
  if (prior) {
    if (prior.saving) return undefined;
    return key === "Esc"
      ? prior.dismiss
      : key === "R" && prior.rows.some(canCheckDelivery)
        ? prior.retry
        : key === "⌘↵"
          ? prior.ignore
          : undefined;
  }
  const update = input.update?.update;
  const account = input.account?.recovery;
  switch (key) {
    case "⌘R":
      return update?.reload;
    case "Esc":
      return update?.phase === "countdown" ? update.pause : undefined;
    case "␣.":
      return input.fenced ? undefined :
        (input.hold && canCheckDelivery(input.hold.message) ? input.hold.retry : input.retrySync);
    case "␣TA":
      return input.verifySession;
    case "␣TR":
      return account?.kind === "exhausted" ? account.manage : undefined;
    case "␣TU":
      return account?.kind === "exhausted" ? account.refresh : undefined;
    case "␣A":
      return account?.kind === "uncertain" ? account.acknowledge : undefined;
    case "␣,":
      return account?.kind !== "exhausted" && account ? account.manage : input.empty?.settings;
    case "␣NS":
      return input.empty?.newSession;
    case "␣K":
      return input.empty?.commands;
    default:
      return undefined;
  }
}

/** Callers route ordinary commands only when the shell does not own the key.
 * Disabled modal actions are consumed, not replayed against the stage. */
export function resolveShellAction(input: ShellActionInputs, key: ShellActionKey) {
  const action = shellActionBinding(input, key);
  const owned =
    action !== undefined ||
    !!input.uncertain ||
    !!input.priorSend ||
    (key === "␣." && input.fenced === true);
  return { owned, action };
}
