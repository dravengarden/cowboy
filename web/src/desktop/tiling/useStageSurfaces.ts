import { useEffect, useRef, useState } from "react";
import {
  fetchArtifactFile,
  fetchArtifactTree,
  type ArtifactFileResponse,
  type ArtifactTreeResponse,
} from "../../api/artifactBrowserApi";
import { composerTimelineSlice, sameComposerTimelineSlice } from "../../composerTimelineSlice";
import { useStoreSelector } from "../../store";
import { useDraftDocument } from "../../documents/store";
import {
  captureTranscriptViewportAnchor,
  followExploreTail,
  setTranscriptProjection,
  useExploreAtTail,
  useExploreSessionState,
} from "../../explore/exploreStore";
import { requestStickToBottom, setSticky, useSticky } from "../../stickyStore";
import { useSubagentTranscript } from "../../SubagentTranscript";
import { useBackgroundTasks } from "../../useBackgroundTasks";
import {
  dispatchLocateTask,
  dispatchOpenTaskOriginTool,
  focusTaskApprovalSurface,
  quoteTaskToPrompt,
} from "../../tasks/taskEvents";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useDesktopStage } from "./stageContext";
import { useDesktopAttention } from "../attention";
import { agentTab, sessionTab } from "./stageModel";
import type { PaneSlotId } from "../stage/tilingStore";
import type { BackgroundTasks } from "../../useBackgroundTasks";

export function usePlanSurface(sessionId: string) {
  return useStoreSelector(
    (snapshot) => composerTimelineSlice(snapshot.timelines.get(sessionId)),
    sameComposerTimelineSlice,
  ).plan;
}

export function toggleTranscriptProjection(sessionId: string, projection: "history" | "explore") {
  setTranscriptProjection(sessionId, projection, captureTranscriptViewportAnchor(sessionId));
}

export function useStageTranscriptController(sessionId: string, paneId: PaneSlotId) {
  const { projection } = useExploreSessionState(sessionId);
  const following = useSticky(sessionId);
  const exploreAtTail = useExploreAtTail(sessionId);
  const follows = following && (projection === "history" || exploreAtTail);
  return {
    projection,
    setProjection: (next: "history" | "explore") => toggleTranscriptProjection(sessionId, next),
    following: follows,
    toggleFollow: () => {
      if (projection === "explore" && !follows) {
        followExploreTail(sessionId);
        requestStickToBottom(sessionId);
        return;
      }
      const scroller = document.querySelector<HTMLElement>(
        `[data-desktop-stage-pane="${paneId}"] [data-desktop-transcript-scroller]`,
      );
      if (scroller)
        scroller.dispatchEvent(
          new CustomEvent("cowboy:desktop-transcript-nav", {
            detail: { action: "toggle-following" },
          }),
        );
      else if (follows) setSticky(sessionId, false);
      else requestStickToBottom(sessionId);
    },
  };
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
    stage.showTab(paneId, sessionTab(parent, stage.root?.id ?? parent));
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
          if (stage.sessions.has(id))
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

export function useStageArtifactController(sessionId: string, initialRoot: string) {
  const [directory, setDirectory] = useState(initialRoot);
  const [file, setFile] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const tree = useArtifactRead<ArtifactTreeResponse>(
    JSON.stringify([sessionId, directory]),
    (signal) => fetchArtifactTree(sessionId, directory, signal),
    retry,
  );
  const preview = useArtifactRead<ArtifactFileResponse>(
    file ? JSON.stringify([sessionId, file]) : "",
    (signal) => fetchArtifactFile(sessionId, file!, 512 * 1024, signal),
    retry,
  );
  return {
    directory,
    file,
    tree,
    preview,
    selectDirectory: (path: string) => {
      setDirectory(path);
      setFile(null);
    },
    selectFile: setFile,
    retry: () => setRetry((value) => value + 1),
  };
}
