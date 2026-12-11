import { documentNotice } from "../../documents/DocumentNotifications";
import { pinDocument } from "../../pinnedDocs/library";
import type { CreatePinnedDoc } from "../../api/pinnedDocsApi";
import { migrateAnnotationsToDocId } from "../docReview/annotations";
import { showSessionReview } from "./usePinnedStageRoutes";
import { useEffect, useRef, useState } from "react";
import { fetchArtifactFile, type ArtifactFileResponse } from "../../api/artifactBrowserApi";
import { composerTimelineSlice, sameComposerTimelineSlice } from "../../composerTimelineSlice";
import { useStoreSelector } from "../../store";
import { useDraftDocument } from "../../documents/store";
import {
  captureTranscriptViewportAnchor,
  setTranscriptProjection,
} from "../../explore/exploreStore";
import { useSubagentTranscript } from "../../SubagentTranscript";
import { useBackgroundTasks } from "../../useBackgroundTasks";
import {
  dispatchLocateTask,
  dispatchOpenTaskOriginTool,
  focusTaskApprovalSurface,
  quoteTaskToPrompt,
} from "../../tasks/taskEvents";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useDesktopStage, useOptionalStage } from "./stageContext";
import { useDesktopAttention } from "../attention";
import { agentTab, stageSessionTab, pinnedReviewTab } from "./stageModel";
import type { SessionMeta } from "../../protocol";
import type { PaneSlotId, WorkPaneTab } from "../stage/tilingStore";
import type { BackgroundTasks } from "../../useBackgroundTasks";
import { isMessageDocTab, messageDocTitles, sameMessageDocTitles, stageMessageDoc } from "./messageDocModel";

export function usePlanSurface(sessionId: string) {
  return useStoreSelector(
    (snapshot) => composerTimelineSlice(snapshot.timelines.get(sessionId)),
    sameComposerTimelineSlice,
  ).plan;
}

export function toggleTranscriptProjection(sessionId: string, projection: "history" | "explore") {
  setTranscriptProjection(sessionId, projection, captureTranscriptViewportAnchor(sessionId));
}

/** Task detail is bound to its own parent/session, even when the Prompt is
 * pinned to a sibling. Multiple detail panes do not register competing
 * roster-level commands. */
export function useStageTaskReader(
  parent: string,
  taskKey: string,
  background: BackgroundTasks,
  paneId: PaneSlotId,
) {
  const stage = useDesktopStage();
  const attention = useDesktopAttention();
  const workspace = useOptionalDesktopWorkspace();
  const task = background.byKey.get(taskKey);
  const transcript = useSubagentTranscript(parent, task?.subagent ?? null);
  const conversation = () => {
    attention?.cancelAutoReturn();
    const session = stage.fleet.get().get(parent);
    if (session) stage.showTab(paneId, stageSessionTab(stage.state, session, stage.root?.id ?? parent, stage.parents));
  };
  return task
    ? {
        task,
        transcript,
        onAnswer: () => focusTaskApprovalSurface(parent, task),
        onLocate: () => {
          conversation();
          toggleTranscriptProjection(parent, "history");
          dispatchLocateTask(parent, task.key);
        },
        onOpenOrigin: (key: string) => {
          conversation();
          toggleTranscriptProjection(parent, "history");
          dispatchOpenTaskOriginTool(parent, key);
        },
        onOpenChild: (id: string) => {
          if (stage.fleet.get().has(id))
            stage.showTab(
              paneId,
              agentTab(stage.tiling.get(), `session:${id}`, { kind: "session", sessionId: id }),
            );
        },
        onQuote: () => {
          quoteTaskToPrompt(parent, task, () => {
            // The quote always names its original owner; a pinned foreign
            // composer must not receive it or appear to have received it.
            if (stage.prompt.bound?.sessionId === parent)
              requestAnimationFrame(() => workspace?.focusRegion("prompt.composer"));
          });
        },
      }
    : null;
}

export { useBackgroundTasks, useDraftDocument };

type Outcome<T> = { key: string; value?: T; error?: string };
function useArtifactRead<T>(key: string, read: (signal: AbortSignal) => Promise<T>, retry: number) {
  const [outcome, setOutcome] = useState<Outcome<T> | null>(null);
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    const controller = new AbortController();
    if (!key) return;
    void reader
      .current(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setOutcome({ key, value });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setOutcome({
            key,
            error: error instanceof Error ? error.message : "Artifact unavailable",
          });
      });
    return () => controller.abort();
  }, [key, retry]);
  return outcome?.key === key ? outcome : null;
}

export function useStageDocumentFile(sessionId: string, path: string) {
  return useArtifactRead<ArtifactFileResponse>(
    JSON.stringify([sessionId, path]),
    (signal) => fetchArtifactFile(sessionId, path, 512 * 1024, signal),
    0,
  );
}

/** A message document tab persists identity only, and observes the actual
 * originating timeline. Never pass message text as a path into the artifact API. */
export function useStageMessageDoc(sessionId: string, messageId: string) {
  return useStoreSelector((snapshot) => stageMessageDoc(snapshot.timelines.get(sessionId), sessionId, messageId));
}

/** Subscribe only to the title projection for opened message documents, not
 * the whole timeline or fleet. Other messages/stream updates cannot repaint
 * the strip unless a displayed label actually changed. */
export function useStageMessageDocTitles(
  tabs: readonly WorkPaneTab[],
  sessions: ReadonlyMap<string, SessionMeta>,
) {
  const messages = tabs.filter(isMessageDocTab);
  return useStoreSelector(
    (snapshot) => messageDocTitles(messages, snapshot.timelines, sessions),
    sameMessageDocTitles,
  );
}

export function useStageFilePin(sessionId: string) {
  const stage = useOptionalStage();
  const busy = useRef(false);
  return (input: CreatePinnedDoc, legacyPath?: string) => {
    if (busy.current || !sessionId || !stage?.root) return;
    busy.current = true;
    void pinDocument(sessionId, input).then((detail) => {
      if (legacyPath) migrateAnnotationsToDocId(sessionId, legacyPath, detail.doc.id);
      showSessionReview(stage, sessionId, pinnedReviewTab(detail.doc.id, sessionId));
    }).catch((error: Error) => documentNotice(error.message)).finally(() => { busy.current = false; });
  };
}
