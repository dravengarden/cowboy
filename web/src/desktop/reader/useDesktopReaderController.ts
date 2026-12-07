import { type RefObject, useContext, useEffect, useMemo, useRef, useState } from "react";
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
import type { DesktopMessageJumpRequest } from "../../transcript/transcriptScrollListeners";
import { DesktopCommandContext } from "../commands/commandRegistryStore";
import { useOptionalDesktopWorkspace } from "../DesktopWorkspaceController";
import { useOptionalStage } from "../tiling/stageContext";
import type { PaneSlotId } from "../stage/tilingStore";
import type { DesktopCommand } from "../commands/desktopCommandHelpers";
import { resolveTranscriptCopyId } from "../transcriptYank";
import { invokeRegisteredMessageCopy } from "../../messageCopyRegistry";
import type { TranscriptMessage } from "./MessageJumpPopover";

export type ReaderMessageAction = "y" | "Y" | "B" | "L" | "o";

export interface ReaderMessageCursor {
  id: string;
  key: string;
  index: number;
  total: number;
  actions: readonly ReaderMessageAction[];
}

const OPEN_RESOURCE = "[data-transcript-image-frame] img, [data-widget-image]";

function messageRow(root: HTMLElement | null, key: string) {
  return root?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null;
}

function messageHasText(message: TranscriptMessage): boolean {
  return message.chunks.some((chunk) => chunk.type === "text" && chunk.text.trim().length > 0);
}

function cursorForMessage(
  root: HTMLElement,
  sessionId: string,
  messages: readonly TranscriptMessage[],
  hasMessageAction: boolean,
): ReaderMessageCursor | null {
  // Jump focuses the actual row (including streaming/image-only messages
  // which intentionally have no registered copy handler). Otherwise retain
  // the reader's viewport-based copy target.
  const activeRow = document.activeElement?.closest<HTMLElement>("[data-key][data-desktop-item]");
  const explicitKey =
    activeRow &&
    root.contains(activeRow) &&
    activeRow.querySelector("[data-transcript-message-body]")
      ? activeRow.dataset["key"]
      : undefined;
  const copyId = explicitKey ? null : resolveTranscriptCopyId(root);
  const index = messages.findIndex((message) =>
    explicitKey ? message.key === explicitKey : `${sessionId}:${message.key}` === copyId,
  );
  const message = messages[index];
  if (!message) return null;
  const row = messageRow(root, message.key);
  if (!row) return null;
  const id = `${sessionId}:${message.key}`;
  const actions: ReaderMessageAction[] = [];
  if (row.querySelector("[data-message-copy-id]")) actions.push("y", "Y");
  if (row.querySelector("[data-fork-from-here]:not(:disabled)")) actions.push("B");
  if (hasMessageAction || messageHasText(message)) actions.push("L");
  if (hasMessageAction || row.querySelector(OPEN_RESOURCE)) actions.push("o");
  return { id, key: message.key, index: index + 1, total: messages.length, actions };
}

function sameCursor(left: ReaderMessageCursor | null, right: ReaderMessageCursor | null): boolean {
  return (
    left?.id === right?.id &&
    left?.index === right?.index &&
    left?.total === right?.total &&
    left?.actions.join(",") === right?.actions.join(",")
  );
}

function useMessageCursor(
  root: RefObject<HTMLDivElement | null>,
  sessionId: string,
  messages: readonly TranscriptMessage[],
  inScope: boolean,
  hasMessageAction: boolean,
) {
  const [cursor, setCursor] = useState<ReaderMessageCursor | null>(null);
  const dismissed = useRef<string | null>(null);
  useEffect(() => {
    const el = root.current;
    if (!inScope || !el) {
      dismissed.current = null;
      setCursor(null);
      return;
    }
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = cursorForMessage(el, sessionId, messages, hasMessageAction);
        if (target?.id !== dismissed.current) dismissed.current = null;
        const next = target?.id === dismissed.current ? null : target;
        setCursor((previous) => (sameCursor(previous, next) ? previous : next));
      });
    };
    const observer = new MutationObserver(update);
    observer.observe(el, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-message-copy-id", "disabled"],
    });
    el.addEventListener("scroll", update, true);
    el.addEventListener("focusin", update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener("scroll", update, true);
      el.removeEventListener("focusin", update);
    };
  }, [root, sessionId, messages, inScope, hasMessageAction]);

  const clearCursor = () => {
    const el = root.current;
    // Esc or the now-disabled cursor control returns focus to the reader,
    // not the document body. Dismiss the new viewport fallback as well.
    el?.focus({ preventScroll: true });
    dismissed.current = el ? resolveTranscriptCopyId(el) : (cursor?.id ?? null);
    setCursor(null);
  };
  return {
    cursor: inScope ? cursor : null,
    clearCursor,
    rearmCursor: () => {
      dismissed.current = null;
    },
  };
}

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
  const [messageJump, setMessageJump] = useState<DesktopMessageJumpRequest>();
  const { cursor, clearCursor, rearmCursor } = useMessageCursor(
    root,
    props.sessionId,
    messages,
    inScope,
    onMessageAction !== undefined,
  );
  useEffect(() => {
    if (!focused) setMessageJump(undefined);
  }, [focused]);
  useEffect(() => {
    if (following) heldAt.current = new Set(messages.map((item) => item.key));
    setNewCount(following ? 0 : messages.filter((item) => !heldAt.current.has(item.key)).length);
  }, [following, messages]);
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
  const changeProjection = (next: "history" | "explore") => {
    setMessageJump(undefined);
    setTranscriptProjection(
      props.sessionId,
      next,
      captureTranscriptViewportAnchor(props.sessionId),
    );
  };
  const jumpToMessage = (key: string) => {
    if (!messages.some((message) => message.key === key)) return;
    rearmCursor();
    setSticky(props.sessionId, false);
    if (projection === "explore" && !messageRow(root.current, key)) {
      // The existing projection anchor selects the already-loaded page
      // containing this message. The jump itself never fetches history.
      setTranscriptProjection(props.sessionId, "explore", key);
    }
    const request: DesktopMessageJumpRequest = {
      key,
      onSettled: () => setMessageJump((current) => (current === request ? undefined : current)),
    };
    setMessageJump(request);
  };
  const act = (action: ReaderMessageAction) => {
    if (!cursor?.actions.includes(action)) return;
    const row = messageRow(root.current, cursor.key);
    if (action === "y" || action === "Y") {
      void invokeRegisteredMessageCopy(cursor.id, action === "y" ? "rich" : "markdown");
    } else if (action === "B") {
      row?.querySelector<HTMLElement>("[data-fork-from-here]:not(:disabled)")?.click();
    } else if (action === "o" && !onMessageAction) {
      row?.querySelector<HTMLElement>(OPEN_RESOURCE)?.click();
    } else if (action === "L" && onOpenReply) onOpenReply(cursor.id);
    else if (onMessageAction) onMessageAction(cursor.id, action);
    else if (action === "L") {
      const message = messages.find((item) => item.key === cursor.key);
      if (message)
        setReply(
          message.chunks.flatMap((chunk) => (chunk.type === "text" ? [chunk.text] : [])).join(""),
        );
    }
  };
  useReaderCommands(focused, cursor, act);
  return {
    root,
    following,
    newCount,
    cursor,
    clearCursor,
    messages,
    messageJump,
    jumpToMessage,
    projection,
    transitionAnchorKey,
    anchorRestored: () => resolveProjectionAnchor(props.sessionId),
    focused,
    inScope,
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
  cursor: ReaderMessageCursor | null,
  act: (action: ReaderMessageAction) => void,
) {
  const register = useContext(DesktopCommandContext)?.register;
  const live = useRef({ cursor, act });
  live.current = { cursor, act };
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
        when: () => live.current.cursor?.actions.includes(action) ?? false,
        run: () => live.current.act(action),
      } satisfies DesktopCommand),
    );
    return () => releases.forEach((release) => release());
  }, [focused, register]);
}
