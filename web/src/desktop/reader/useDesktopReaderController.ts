import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { derive } from "../../derive";
import {
  captureTranscriptViewportAnchor,
  followExploreTail,
  resolveProjectionAnchor,
  useExploreAtTail,
  setTranscriptProjection,
  useExploreSessionState,
} from "../../explore/exploreStore";
import { requestStickToBottom, setSticky, useSticky } from "../../stickyStore";
import type { TranscriptProps } from "../../Transcript";
import { DesktopCommandContext } from "../commands/commandRegistryStore";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useOptionalStage } from "../tiling/stageContext";
import type { PaneSlotId } from "../stage/tilingStore";
import type { DesktopCommand } from "../commands/desktopCommandHelpers";
import { resolveTranscriptCopyId } from "../transcriptYank";
import { invokeRegisteredMessageCopy } from "../../messageCopyRegistry";

export type ReaderMessageAction = "y" | "Y" | "B" | "L" | "o";

export function useDesktopReaderController(
  props: TranscriptProps,
  onMessageAction?: (id: string, action: "L" | "o") => void,
  paneId?: PaneSlotId,
  onOpenReply?: (id: string) => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useOptionalStage();
  const focused = !stage || stage.state.focusedPaneId === paneId;
  const workspace = useOptionalDesktopWorkspace();
  const inScope = focused && (!workspace || workspace.focusedRegion === "conversation.transcript");
  const sticky = useSticky(props.sessionId);
  const exploreAtTail = useExploreAtTail(props.sessionId);
  const { projection, transitionAnchorKey } = useExploreSessionState(props.sessionId);
  const following = sticky && (projection === "history" || exploreAtTail);
  const messages = useMemo(
    () => derive(props.timeline).filter((item) => item.kind === "message"),
    [props.timeline],
  );
  const heldAt = useRef(new Set(messages.map((item) => item.key)));
  const [newCount, setNewCount] = useState(0);
  const [reply, setReply] = useState<string | null>(null);
  const [cursor, setCursor] = useState<{ id: string; index: number; total: number } | null>(null);
  useEffect(() => {
    if (following) heldAt.current = new Set(messages.map((item) => item.key));
    setNewCount(following ? 0 : messages.filter((item) => !heldAt.current.has(item.key)).length);
  }, [following, messages]);
  useEffect(() => {
    const el = root.current;
    if (!inScope || !el) {
      setCursor(null);
      return;
    }
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const id = resolveTranscriptCopyId(el);
        const rows = [...el.querySelectorAll<HTMLElement>("[data-message-copy-id]")].reverse();
        const mountedIndex = rows.findIndex((row) => row.dataset.messageCopyId === id);
        const globalIndex = messages.findIndex((item) => `${props.sessionId}:${item.key}` === id);
        const index = projection === "history" && globalIndex >= 0 ? globalIndex : mountedIndex;
        const total =
          projection === "history" ? Math.max(messages.length, rows.length) : rows.length;
        const next = id && index >= 0 ? { id, index: index + 1, total } : null;
        setCursor((previous) =>
          previous?.id === next?.id &&
          previous?.index === next?.index &&
          previous?.total === next?.total
            ? previous
            : next,
        );
      });
    };
    const observer = new MutationObserver(update);
    observer.observe(el, { childList: true, subtree: true });
    el.addEventListener("scroll", update, true);
    el.addEventListener("focusin", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener("scroll", update, true);
      el.removeEventListener("focusin", update);
    };
  }, [props.sessionId, projection, messages, inScope]);
  const navigate = (action: string) => {
    if (projection === "explore" && action === "latest") {
      followExploreTail(props.sessionId);
      requestStickToBottom(props.sessionId);
      return;
    }
    const scroller = root.current?.querySelector("[data-desktop-transcript-scroller]");
    if (scroller)
      scroller.dispatchEvent(
        new CustomEvent("cowboy:desktop-transcript-nav", { detail: { action } }),
      );
    else if (action === "toggle-following") setSticky(props.sessionId, !following);
    else if (action === "latest") requestStickToBottom(props.sessionId);
  };
  const changeProjection = (next: "history" | "explore") =>
    setTranscriptProjection(
      props.sessionId,
      next,
      captureTranscriptViewportAnchor(props.sessionId),
    );
  const act = (action: ReaderMessageAction) => {
    if (!cursor) return;
    if (action === "y" || action === "Y") {
      void invokeRegisteredMessageCopy(cursor.id, action === "y" ? "rich" : "markdown");
    } else if (action === "B") {
      [...(root.current?.querySelectorAll<HTMLElement>("[data-message-copy-id]") ?? [])]
        .find((row) => row.dataset.messageCopyId === cursor.id)
        ?.querySelector<HTMLElement>("[data-fork-from-here]")
        ?.click();
    } else if (action === "o" && !onMessageAction) {
      [...(root.current?.querySelectorAll<HTMLElement>("[data-message-copy-id]") ?? [])]
        .find((row) => row.dataset.messageCopyId === cursor.id)
        ?.querySelector<HTMLElement>("[data-transcript-image-frame] img, [data-widget-image]")
        ?.click();
    } else if (action === "L" && onOpenReply) onOpenReply(cursor.id);
    else if (onMessageAction) onMessageAction(cursor.id, action);
    else if (action === "L") {
      const message = messages.find((item) => `${props.sessionId}:${item.key}` === cursor.id);
      if (message)
        setReply(
          message.chunks.flatMap((chunk) => (chunk.type === "text" ? [chunk.text] : [])).join(""),
        );
    }
  };
  useReaderCommands(focused, cursor !== null, act);
  return {
    root,
    following,
    newCount,
    cursor,
    projection,
    transitionAnchorKey,
    anchorRestored: () => resolveProjectionAnchor(props.sessionId),
    focused,
    inScope,
    // The visible stage top bar owns ␣SB for its session. When Zen hides
    // it, only the selected reader can supply the lineage command.
    showLineage: !stage || (!stage.state.chrome.topTabs && focused),
    changeProjection,
    navigate,
    act,
    reply,
    closeReply: () => setReply(null),
  };
}

// The registry enforces one owner for each binding. Only the selected stage
// slot registers reader verbs, and the callbacks read that reader's cursor.
function useReaderCommands(
  focused: boolean,
  hasCursor: boolean,
  act: (action: ReaderMessageAction) => void,
) {
  const register = useContext(DesktopCommandContext)?.register;
  const live = useRef({ hasCursor, act });
  live.current = { hasCursor, act };
  useEffect(() => {
    if (!focused || !register) return;
    const verbs: readonly [ReaderMessageAction, string, string][] = [
      ["B", "Shift+B", "Fork message"],
      ["L", "Shift+L", "Open reply"],
      ["o", "o", "Open resource"],
    ];
    const releases = verbs.map(([action, shortcut, title]) =>
      register({
        id: `conversation.reader.${action}`,
        title,
        shortcut,
        group: "Conversation",
        contexts: ["conversation"],
        regions: ["conversation.transcript"],
        when: () => live.current.hasCursor,
        run: () => live.current.act(action),
      } satisfies DesktopCommand),
    );
    return () => releases.forEach((release) => release());
  }, [focused, register]);
}
