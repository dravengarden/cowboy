import { useEffect, useRef, useState } from "react";
import { CircularProgress, keyframes, Stack, Typography } from "@mui/material";
import type React from "react";
import type { RenderItem } from "../derive";
import { providerPresentation } from "../providerPresentation";
import { ProviderRuntimeSurface } from "../ProviderSurface";
import { type QueuedMessage, sessionTurnActivityAt } from "../store";
import { quietMinutes, waitingActivityLabel } from "../turnWaiting";

export const EMPTY_OPTIMISTIC_MESSAGES: QueuedMessage[] = [];
// A byte-bounded history page can contain only a few tall tool/Markdown rows.
// Permit a small chain so a phone viewport is actually filled after opening,
// while retaining a hard ceiling that prevents downloading a whole session.
// Tool-heavy ACP histories can consume several 64-event pages while collapsing
// to only a handful of visible cards. Three pages still left a tall iPad
// viewport half empty. Keep the bootstrap bounded because one history page may
// approach 512 KiB, but allow enough cursor steps to reach useful prose/tool
// boundaries; geometry stops the chain immediately once the viewport fills.
// Pages are fetched one at a time and only while the measured skeleton still
// has meaningful height. This is a safety limit, not a preload target: ordinary
// sessions stop after one or two pages; pathological non-rendering histories
// cannot turn a mount into an unbounded full-log download.
export const VIEWPORT_BACKFILL_PAGE_LIMIT = 24;
export const VIEWPORT_BACKFILL_SETTLE_MS = 96;
// One upward gesture should reveal a useful reading batch, not three isolated
// tool cards. Count rendered transcript rows rather than assuming a byte page
// has a stable visual density; tool-heavy pages can collapse to very little UI.
export const SCROLLBACK_FILL_MINIMUM_ROWS = 10;
export const SCROLLBACK_FILL_PAGE_LIMIT = 10;
export const SCROLLBACK_FILL_SETTLE_MS = 96;
export const SCROLLBACK_IDLE_BOUNDARY_HEIGHT = 132;
export const VISIBLE_SCROLLBACK_SETTLE_FRAME_LIMIT = 120;

// Soft opacity breathing — used both for the in-flight tool card and the
// Claude "thinking" spark. CSS keyframes instead of a JS animation lib so it's
// free on bundle size and runs on the compositor (smooth on low-end phones).
export function isRunningTool(item: RenderItem): boolean {
  return item.kind === "tool" && (item.status === "pending" || item.status === "in_progress");
}

export const toolLocateFlash = keyframes`
  0% { box-shadow: 0 0 0 0 transparent; }
  18% { box-shadow: 0 0 0 3px currentColor; }
  100% { box-shadow: 0 0 0 0 transparent; }
`;

const THINKING_FALLBACK = <CircularProgress data-session-activity="true" size="1rem" />;

export function ThinkingIndicator({
  provider,
  providerVersion,
  providerDigest,
  activityKey,
}: {
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  activityKey: string;
}): React.JSX.Element {
  const agentName = providerPresentation(provider, providerVersion, providerDigest).agent;
  return (
    <Stack spacing={0.25} sx={{ alignSelf: "flex-start" }}>
      <ProviderRuntimeSurface
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
        slot="loading"
        fallback={THINKING_FALLBACK}
      />
      <WaitingElapsedCaption agentName={agentName} activityKey={activityKey} />
    </Stack>
  );
}

export function WaitingElapsedCaption({
  agentName,
  activityKey,
}: {
  agentName: string;
  activityKey: string;
}): React.JSX.Element {
  const startedAtRef = useRef(Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    const timer = globalThis.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1_000)));
    }, 1_000);
    return () => globalThis.clearInterval(timer);
  }, [activityKey]);
  return (
    <Typography data-agent-waiting-label variant="caption" color="text.secondary">
      {waitingActivityLabel(agentName, elapsedSeconds)}
    </Typography>
  );
}

// A persistent strip pinned at the BOTTOM of the transcript (just above the
// composer), shown only when the session is NOT live. The timeline's lifecycle
// entry scrolls away; this stays put, so an interrupted / crashed / dormant
// session is always visible. Hue matches the navbar StatusDot palette (App.tsx
// statusColor) so the dot and the bar read as one signal. Returns null in the
// live states (running/busy/starting).
//
// Deliberately STATUS-only — it does NOT react to the WS `connected` flag. A
// flaky link (cellular) flaps connected on/off constantly; gating the bar on it
// would strobe a "disconnected" banner and is exactly the kind of transient
// noise that must never distract from a working session. Connection state is
// already surfaced — DEBOUNCED — by the app-level reconnect banner (the shared
// connection store's reconnectBannerThreshold; see store.ts `conn`). This bar
// tracks only the authoritative session status, which a blip never changes.
//
// The key signal (the user's ask): a daemon restart that caught a turn in flight
// surfaces as `interrupted` (amber, "didn't finish"), distinct from the normal
// `exited` dormant (grey, "completed, asleep") — completed vs interrupted at a
// glance, no percentage.
export function latestCrash(items: RenderItem[]): { key: string; detail: string } | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "lifecycle" && item.status === "crashed" && !item.recovered) {
      return item.detail ? { key: item.key, detail: item.detail } : null;
    }
  }
  return null;
}

/** After a Busy turn has been quiet (no timeline growth, no live terminal
 *  output, no open tool) this many minutes, show a count-up "still waiting"
 *  badge. A live exec that only streams Codex `terminal_output_delta` is still
 *  working — those frames never become a render item, so last-item size alone
 *  would lie. cowboy still does not auto-kill a silent turn from the UI. */

/** Activity signature without serializing tool payloads. A screenshot-bearing
 * tool result can be tens of megabytes; JSON.stringify here used to block the
 * main thread again on every unrelated Transcript render. */
export function itemProgressSignature(item: RenderItem | undefined, count: number): string {
  if (!item) return "";
  switch (item.kind) {
    case "message":
      return `${count}:${item.key}:m:${item.chunks
        .map((chunk) =>
          chunk.type === "text"
            ? chunk.text.length
            : chunk.type === "image"
              ? chunk.src.length
              : chunk.name.length,
        )
        .join(",")}`;
    case "thought":
      return `${count}:${item.key}:t:${item.sections.map((section) => section.length).join(",")}`;
    case "tool":
      return `${count}:${item.key}:tool:${item.status}:${item.title}`;
    case "permission":
      return `${count}:${item.key}:permission:${item.resolved}:${item.chosen ?? ""}`;
    case "subagent":
      return `${count}:${item.key}:subagent:${item.subagent.revision}:${item.subagent.state}`;
    case "call":
      return `${count}:${item.key}:call:${item.callId}`;
    case "lifecycle":
      return `${count}:${item.key}:lifecycle:${item.status}:${item.recovered ?? false}`;
    case "cleared":
      return `${count}:${item.key}:cleared:${item.at}`;
    case "forked":
      return `${count}:${item.key}:forked`;
    case "compaction":
      return `${count}:${item.key}:compaction:${item.status}:${item.summary.length}`;
    case "notice":
      return `${count}:${item.key}:notice:${item.title}:${item.widget?.stateVersion ?? ""}`;
  }
}

/** Whole minutes of silence on the current Busy turn. Last-item growth, live
 *  terminal deltas (even when dropped from the transcript), and a newly
 *  started turn all reset the clock. An in-flight tool is not silence. */
export function useQuietMinutes(
  sessionId: string,
  signature: string,
  working: boolean,
  waitingOnHuman: boolean,
): number {
  const changedAt = useRef(Date.now());
  const prevSig = useRef(signature);
  const prevWorking = useRef(working);
  const [, tick] = useState(0);
  if (working && !prevWorking.current) {
    changedAt.current = Date.now();
    prevSig.current = signature;
  }
  prevWorking.current = working;
  if (signature !== prevSig.current) {
    prevSig.current = signature;
    changedAt.current = Date.now();
  }
  const liveAt = sessionTurnActivityAt(sessionId);
  if (liveAt !== undefined && liveAt > changedAt.current) {
    changedAt.current = liveAt;
  }
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  if (!working || waitingOnHuman) return 0;
  return quietMinutes(Date.now(), changedAt.current);
}
