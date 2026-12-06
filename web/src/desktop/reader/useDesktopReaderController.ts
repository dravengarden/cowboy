import { useEffect, useMemo, useRef, useState } from "react";
import { derive } from "../../derive";
import {
  captureTranscriptViewportAnchor,
  setTranscriptProjection,
  useExploreSessionState,
} from "../../explore/exploreStore";
import { useSticky } from "../../stickyStore";
import type { TranscriptProps } from "../../Transcript";
import { useDesktopCommand } from "../commands/DesktopCommandProvider";
import { resolveTranscriptCopyId } from "../transcriptYank";
import { invokeRegisteredMessageCopy } from "../../messageCopyRegistry";

export type ReaderMessageAction = "y" | "Y" | "B" | "L" | "o";

export function useDesktopReaderController(
  props: TranscriptProps,
  onMessageAction?: (id: string, action: "L" | "o") => void,
) {
  const root = useRef<HTMLDivElement>(null);
  const following = useSticky(props.sessionId);
  const { projection } = useExploreSessionState(props.sessionId);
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
    if (!el) return;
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
  }, [props.sessionId, projection, messages]);
  const navigate = (action: string) =>
    root.current
      ?.querySelector("[data-desktop-transcript-scroller]")
      ?.dispatchEvent(new CustomEvent("cowboy:desktop-transcript-nav", { detail: { action } }));
  const changeProjection = (next: "history" | "explore") =>
    setTranscriptProjection(
      props.sessionId,
      next,
      captureTranscriptViewportAnchor(props.sessionId),
    );
  useDesktopCommand({
    id: "conversation.toggleProjection",
    title: "Switch History / Explore",
    group: "Conversation",
    contexts: ["conversation"],
    shortcut: "V",
    run: () => changeProjection(projection === "history" ? "explore" : "history"),
  });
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
    } else if (onMessageAction) onMessageAction(cursor.id, action);
    else if (action === "L") {
      const message = messages.find((item) => `${props.sessionId}:${item.key}` === cursor.id);
      if (message)
        setReply(
          message.chunks.flatMap((chunk) => (chunk.type === "text" ? [chunk.text] : [])).join(""),
        );
    }
  };
  useDesktopCommand({
    id: "conversation.readerFork",
    title: "Fork message",
    group: "Conversation",
    contexts: ["conversation"],
    shortcut: "Shift+B",
    when: () => cursor !== null,
    run: () => act("B"),
  });
  useDesktopCommand({
    id: "conversation.readerDocument",
    title: "Open reply",
    group: "Conversation",
    contexts: ["conversation"],
    shortcut: "Shift+L",
    when: () => cursor !== null,
    run: () => act("L"),
  });
  useDesktopCommand({
    id: "conversation.readerResource",
    title: "Open resource",
    group: "Conversation",
    contexts: ["conversation"],
    shortcut: "o",
    when: () => cursor !== null,
    run: () => act("o"),
  });
  return {
    root,
    following,
    newCount,
    cursor,
    projection,
    changeProjection,
    navigate,
    act,
    reply,
    closeReply: () => setReply(null),
  };
}
