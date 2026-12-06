import { useEffect, useMemo, useState } from "react";
import { resolveSessionAction } from "../../agentCommands";
import { notifyLineageChanged } from "../../ancestorHistory";
import { fetchSessionCacheMetrics, type SessionCacheMetricsResponse } from "../../cacheMetricsApi";
import {
  compactTooltip,
  recordedContextUsageAt,
  serverContextReading,
} from "../../contextUsageRecord";
import { importantHaptic } from "../../haptic";
import type { Status } from "../../protocol";
import { useProviderCatalog } from "../../providerCatalog";
import { cancelTurn, currentSessions, notify, resetSession, submitPrompt } from "../../store";
import { useCompactionContext } from "../../useCompactionContext";
import { describeCacheImpact } from "../cacheImpactPolicy";
import { useDesktopSessionById, useDesktopTopBarTimeline } from "../useDesktopStoreControllers";
import { useDesktopCommandActions, type DesktopCommand } from "../commands/DesktopCommandProvider";
import { DESKTOP_SHORTCUTS } from "../commands/workspaceShortcuts";

type ActionKind = "compact" | "clear" | "stop";
const STOP_EVENT = "cowboy:desktop-prompt-stop-confirm";
export function requestPromptStop(sessionId: string): void {
  globalThis.dispatchEvent(new CustomEvent(STOP_EVENT, { detail: sessionId }));
}

export function usePromptSessionActions(sessionId: string, status: Status) {
  // Lifecycle actions depend on the exact signed catalog entry. Re-resolve
  // when that asynchronously loaded entry changes, not on the next turn.
  useProviderCatalog();
  const session = useDesktopSessionById(sessionId);
  const timeline = useDesktopTopBarTimeline(sessionId);
  const [open, setOpen] = useState<ActionKind | null>(null);
  const [cache, setCache] = useState<{
    sessionId: string;
    data: SessionCacheMetricsResponse;
  } | null>(null);
  const resolve = (kind: "compact" | "clear") =>
    resolveSessionAction(
      kind,
      session?.provider ?? "",
      timeline.availableCommands,
      session?.provider_version,
      session?.provider_generation_digest,
    );
  const compact = resolve("compact");
  const clear = resolve("clear");
  const busy = status === "busy";
  const compacting = busy && timeline.compactingTail;
  const context = useCompactionContext({
    sessionId,
    status,
    ...serverContextReading(session),
    completionSeq: timeline.completionSeq,
  });
  useEffect(() => {
    if (!open || open === "stop") return;
    const controller = new AbortController();
    void fetchSessionCacheMetrics(sessionId, 5, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setCache({ sessionId, data });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [open, sessionId]);
  useEffect(() => {
    if (!busy) setOpen((action) => (action === "stop" ? null : action));
    const stop = (event: Event) => {
      if ((event as CustomEvent<string>).detail === sessionId && busy) setOpen("stop");
    };
    globalThis.addEventListener(STOP_EVENT, stop);
    return () => globalThis.removeEventListener(STOP_EVENT, stop);
  }, [busy, sessionId]);
  const hasCompact = compact !== null;
  const hasClear = clear !== null;
  const registry = useDesktopCommandActions();
  const commands = useMemo<DesktopCommand[]>(
    () => [
      {
        id: "prompt.compact",
        title: "Compact Conversation",
        group: "Prompt",
        shortcut: DESKTOP_SHORTCUTS.compact,
        contexts: ["prompt"],
        regions: ["prompt.composer"],
        allowInEditor: true,
        when: () => hasCompact && !compacting,
        run: () => setOpen("compact"),
      },
      {
        id: "prompt.clear",
        title: "Clear Conversation",
        group: "Prompt",
        shortcut: DESKTOP_SHORTCUTS.clear,
        contexts: ["prompt"],
        regions: ["prompt.composer"],
        allowInEditor: true,
        when: () => hasClear,
        run: () => setOpen("clear"),
      },
      {
        id: "session.stop",
        title: "Stop Current Turn",
        group: "Global",
        shortcut: DESKTOP_SHORTCUTS.stop,
        allowInEditor: true,
        consumeWhenDisabled: true,
        when: () => busy,
        run: () => setOpen("stop"),
      },
    ],
    [busy, compacting, hasClear, hasCompact],
  );
  useEffect(() => {
    const cleanup = commands.map(registry.register);
    return () => cleanup.forEach((unregister) => unregister());
  }, [commands, registry]);
  const confirm = (): void => {
    const action = open;
    setOpen(null);
    const current = currentSessions().find((entry) => entry.id === sessionId);
    if (!action || !current || current.system || current.closing || current.trashed_at_ms) return;
    if (action === "stop") {
      if (current.status === "busy") {
        importantHaptic();
        cancelTurn(sessionId);
      }
    } else if (action === "clear" && clear) {
      void resetSession(sessionId)
        .then(() => notifyLineageChanged(sessionId))
        .catch((error: Error) => notify(error.message));
    } else if (action === "compact" && compact?.command) {
      context.beginRefresh();
      void submitPrompt(sessionId, compact.command, []).catch((error: Error) => {
        context.cancelRefresh();
        notify(error.message);
      });
    }
  };
  return {
    actions: {
      ...(hasCompact && {
        compact: {
          used: context.used,
          size: context.size,
          stale: context.stale,
          running: compacting,
          title: context.refreshing
            ? "Updating context usage…"
            : compactTooltip(context, recordedContextUsageAt(session)),
          open: () => setOpen("compact"),
        },
      }),
      ...(hasClear && { clear: { open: () => setOpen("clear") } }),
      stop: {
        busy,
        open: () => {
          if (busy) setOpen("stop");
        },
      },
    },
    confirmation: {
      open,
      close: () => setOpen(null),
      confirm,
      sessionId,
      compact,
      clear,
      busy,
      cache: describeCacheImpact(cache?.sessionId === sessionId ? cache.data : null),
      used: context.used,
      size: context.size,
      stale: context.stale,
    },
  };
}
