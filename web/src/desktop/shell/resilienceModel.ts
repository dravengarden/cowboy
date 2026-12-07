import { connectionNotice, type ConnectionNotice } from "../connectionNotice";
import { syncStatusLabel, type SyncPhase, type SyncStatus } from "../../syncStatus";
export type UpdatePhase =
  | "downloading"
  | "countdown"
  | "held"
  | "manual"
  | "failed"
  | "rejected"
  | "native";
export interface ShellUpdate {
  phase: UpdatePhase;
  version: string;
  progress?: number;
  seconds?: number;
  requested?: boolean;
  paused?: boolean;
  reload: () => void;
  pause?: () => void;
}

export function updatePresentation(update: ShellUpdate) {
  const version = `New version ${update.version}`;
  switch (update.phase) {
    case "downloading":
      return {
        title: version,
        detail: update.progress === undefined ? "Downloading" : `Downloading ${update.progress}%`,
        action: update.requested ? "Cancel" : "Reload when ready",
        danger: false,
      };
    case "countdown":
      return {
        title: `${version} ready`,
        detail: update.paused ? "Paused" : `Reloading in ${update.seconds ?? 0} s`,
        action: "Reload now",
        danger: false,
      };
    case "held":
      return {
        title: `${version} ready`,
        detail: "Held while typing or active",
        action: "Reload",
        danger: false,
      };
    case "manual":
      return {
        title: `${version} ready`,
        detail: "Downloaded and cached locally",
        action: "Reload",
        danger: false,
      };
    case "failed":
      return {
        title: version,
        detail: "Download paused · Staying on current build",
        action: "Retry",
        danger: true,
      };
    case "rejected":
      return {
        title: "The new version did not start",
        detail: "Rolled back to the build that works",
        action: "Try again",
        danger: true,
      };
    case "native":
      return {
        title: `Matrix Desktop ${update.version} ready`,
        detail: "Active agent sessions keep running",
        action: "Restart app",
        danger: false,
      };
  }
}

export interface UncertainEffect {
  session: string;
  method: string;
  sequence: string;
}
export function sameEffect(a: UncertainEffect, b: UncertainEffect | null): boolean {
  return (
    b !== null && a.session === b.session && a.method === b.method && a.sequence === b.sequence
  );
}
export interface HeldMessage {
  id: string;
  text: string;
  attachments?: number;
}

export function shellConnectionNotice(
  status: SyncStatus,
  presented: SyncPhase | "recovered" | null,
  now: number,
): (Omit<ConnectionNotice, "tone"> & { tone: ConnectionNotice["tone"] | "error" }) | null {
  if (presented === "fenced")
    return {
      tone: "error",
      title: "Stale authority",
      hint: "Reload to reconnect to the current authority.",
      meta: null,
      countdown: null,
      canRetry: false,
    };
  if (presented === "connecting")
    return {
      tone: "warning",
      title: syncStatusLabel(status, now) ?? "Reconnecting…",
      hint: null,
      meta: null,
      countdown: null,
      canRetry: true,
    };
  return connectionNotice(status, presented, now);
}
