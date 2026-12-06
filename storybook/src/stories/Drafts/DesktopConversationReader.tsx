// Desktop Conversation reader (FOCUS.md "Conversation reader"): Follow,
// history paging, the message cursor with yank and message actions, widget
// selection and the resource lightbox. The reader owns its keys while it has
// focus (`data-desktop-keys="own"`); the leader passes through.
//
//   j/k  line          Ctrl-D/U half page   Ctrl-F/B page     gg/G oldest/latest
//   F    Follow        J/K message cursor   y/Y copy rich/MD  L/↵ open as Doc
//   B    fork here     o   open image       Tab/⇧Tab widgets  Esc clear cursor

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  ArrowDownwardOutlined,
  CallSplitOutlined,
  ChevronLeftOutlined,
  ChevronRightOutlined,
  ContentCopyOutlined,
  DataObjectOutlined,
  DescriptionOutlined,
  HistoryOutlined,
  ImageOutlined,
  PushPinOutlined,
  VerticalAlignBottomRounded,
  ZoomInOutlined,
  ZoomOutOutlined,
} from "@mui/icons-material";
import {
  ChromeAction,
  ChromeGroup,
  CloseAction,
  Keycap,
  ModalLayer,
  Text,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import { isBareModifierKey, usePendingG } from "./desktopFormRows";
import { desktopClaims, imeOwnsKey, isBareKey } from "./desktopKeyOwnership";
import { type LightboxImage, useWorkbenchModalHost } from "./DesktopWidgets";
import { createPortal } from "react-dom";

export const CONVERSATION_FOCUS_EVENT = "cowboy:conversation-focus";

/** Turns shown before the reader pages in older history. */
const INITIAL_TURNS = 3;

export type MessageAction = "copy" | "markdown" | "fork" | "doc" | "image";

interface ReaderContextValue {
  readonly cursorKey: string | null;
  readonly owns: boolean;
  readonly shownTurns: number;
  readonly loadOlder: (all?: boolean) => void;
  readonly setCursorKey: (key: string) => void;
  readonly runMessageAction: (action: MessageAction, key: string) => void;
  readonly openImages: (images: readonly LightboxImage[], index: number) => void;
  readonly focusReader: () => void;
}

const ReaderContext = createContext<ReaderContextValue | null>(null);

export function useConversationReader(): ReaderContextValue | null {
  return useContext(ReaderContext);
}

function isLeaderArmed(): boolean {
  return document.documentElement.dataset.desktopLeader === "armed";
}

function scrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const oy = getComputedStyle(node).overflowY;
    if (oy === "auto" || oy === "scroll") return node;
    node = node.parentElement;
  }
  return null;
}

export interface DesktopConversationReaderProps {
  readonly children: React.ReactNode;
  readonly onNotify?: ((msg: string) => void) | undefined;
  readonly onOpenDoc?: ((key: string) => void) | undefined;
  readonly onForkFrom?: ((key: string) => void) | undefined;
  /** Raw Markdown of a message by key, for `Y`. */
  readonly markdownOf: (key: string) => string;
}

export function DesktopConversationReader({
  children,
  onNotify,
  onOpenDoc,
  onForkFrom,
  markdownOf,
}: DesktopConversationReaderProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  const pendingG = usePendingG();
  /** Focus is inside an interactive widget: it owns Esc (`data-desktop-claims`). */
  const [widgetEntered, setWidgetEntered] = useState(false);
  const programmatic = useRef(0);
  /** Last message key on screen when Follow paused; "n new" counts after it. */
  const baseline = useRef<string | null>(null);
  const [owns, setOwns] = useState(false);
  const [following, setFollowing] = useState(true);
  const [newCount, setNewCount] = useState(0);
  const [shownTurns, setShownTurns] = useState(INITIAL_TURNS);
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const [widgetIdx, setWidgetIdx] = useState<number | null>(null);
  const [lightbox, setLightbox] = useState<{
    images: readonly LightboxImage[];
    index: number;
    actual: boolean;
  } | null>(null);

  const focusReader = useCallback(() => rootRef.current?.focus({ preventScroll: true }), []);

  const messageEls = () =>
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[data-reader-message]") ?? []);
  const lastKey = () => messageEls().at(-1)?.dataset.readerMessage ?? null;
  const widgetEls = () =>
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[data-reader-widget]") ?? []);

  const scrollTo = useCallback((top: number) => {
    const sc = scrollerRef.current;
    if (!sc) return;
    programmatic.current += 1;
    sc.scrollTop = top;
    requestAnimationFrame(() => {
      programmatic.current = Math.max(0, programmatic.current - 1);
    });
  }, []);
  const toLatest = useCallback(() => {
    const sc = scrollerRef.current;
    if (sc) scrollTo(sc.scrollHeight);
  }, [scrollTo]);

  // Scroller wiring: following pins to the latest output; any move away pauses.
  useLayoutEffect(() => {
    const sc = scrollParent(rootRef.current);
    scrollerRef.current = sc;
    if (!sc) return;
    toLatest();
    const onScroll = () => {
      if (programmatic.current) return;
      const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 24;
      setFollowing((f) => {
        if (atBottom && !f) {
          setNewCount(0);
          return true;
        }
        if (!atBottom && f) {
          baseline.current = lastKey();
          return false;
        }
        return f;
      });
    };
    sc.addEventListener("scroll", onScroll, { passive: true });
    return () => sc.removeEventListener("scroll", onScroll);
  }, [toLatest]);

  // New output: follow it, or count it while paused.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const mo = new MutationObserver(() => {
      if (following) toLatest();
      else {
        const els = messageEls();
        const at = els.findIndex((el) => el.dataset.readerMessage === baseline.current);
        setNewCount(at < 0 ? 0 : els.length - 1 - at);
      }
    });
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [following, toLatest]);

  useEffect(() => {
    const handler = () => {
      focusReader();
    };
    window.addEventListener(CONVERSATION_FOCUS_EVENT, handler);
    return () => window.removeEventListener(CONVERSATION_FOCUS_EVENT, handler);
  }, [focusReader]);

  const pause = () => {
    if (following) {
      baseline.current = lastKey();
      setFollowing(false);
    }
  };
  const follow = () => {
    setFollowing(true);
    setNewCount(0);
    setCursorKey(null);
    toLatest();
  };

  const loadOlder = useCallback(
    (all = false) => {
      const sc = scrollerRef.current;
      const before = sc ? sc.scrollHeight - sc.scrollTop : 0;
      setFollowing(false);
      baseline.current = lastKey();
      setShownTurns((n) => (all ? Number.MAX_SAFE_INTEGER : n + INITIAL_TURNS));
      // Keep the reading position while older turns land above it.
      requestAnimationFrame(() => {
        if (sc && !all) scrollTo(sc.scrollHeight - before);
        else if (sc) scrollTo(0);
      });
    },
    [scrollTo],
  );

  const copyMessage = async (key: string, mode: "rich" | "markdown") => {
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-reader-message="${CSS.escape(key)}"] [data-reader-body]`,
    );
    const md = markdownOf(key);
    try {
      if (mode === "rich" && el && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/html": new Blob([el.innerHTML], { type: "text/html" }),
            "text/plain": new Blob([el.innerText], { type: "text/plain" }),
          }),
        ]);
      } else await navigator.clipboard.writeText(mode === "rich" ? (el?.innerText ?? md) : md);
    } catch {
      // Storybook iframes may deny clipboard access; the toast still confirms the intent.
    }
    const words = md.split(/\s+/).filter(Boolean).length;
    onNotify?.(
      mode === "rich"
        ? `Copied message #${key} · rich text + plain (${String(words)} words)`
        : `Copied message #${key} as Markdown (${String(md.length)} chars)`,
    );
  };

  const imagesIn = (key: string): LightboxImage[] =>
    Array.from(
      rootRef.current?.querySelectorAll<HTMLImageElement>(
        `[data-reader-message="${CSS.escape(key)}"] img`,
      ) ?? [],
    ).map((img) => ({ src: img.src, alt: img.alt || "Image", caption: img.alt || undefined }));

  const runMessageAction = (action: MessageAction, key: string) => {
    setCursorKey(key);
    if (action === "copy") void copyMessage(key, "rich");
    else if (action === "markdown") void copyMessage(key, "markdown");
    else if (action === "doc") onOpenDoc?.(key);
    else if (action === "fork") onForkFrom?.(key);
    else if (action === "image") {
      const imgs = imagesIn(key);
      if (imgs.length) setLightbox({ images: imgs, index: 0, actual: false });
      else onNotify?.("This message has no images");
    }
  };

  /** The message the reader is looking at: the cursor, else the one across the 45% focal line. */
  const focalKey = (): string | null => {
    if (cursorKey) return cursorKey;
    const sc = scrollerRef.current;
    const els = messageEls();
    if (!sc || !els.length) return null;
    const view = sc.getBoundingClientRect();
    const focal = view.top + view.height * 0.45;
    let best: HTMLElement | null = null;
    let dist = Number.POSITIVE_INFINITY;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.bottom < view.top || r.top > view.bottom) continue;
      const d =
        r.top <= focal && r.bottom >= focal
          ? 0
          : Math.min(Math.abs(r.top - focal), Math.abs(r.bottom - focal));
      if (d < dist) {
        dist = d;
        best = el;
      }
    }
    return best?.dataset.readerMessage ?? null;
  };

  const moveCursor = (offset: 1 | -1) => {
    const els = messageEls();
    if (!els.length) return;
    const start = focalKey();
    const at = els.findIndex((el) => el.dataset.readerMessage === start);
    const next =
      els[
        at < 0
          ? offset > 0
            ? 0
            : els.length - 1
          : Math.max(0, Math.min(els.length - 1, at + (cursorKey ? offset : 0)))
      ];
    if (!next) return;
    if (offset < 0 || next !== els[els.length - 1]) pause();
    setCursorKey(next.dataset.readerMessage ?? null);
    setWidgetIdx(null);
    programmatic.current += 1;
    next.scrollIntoView({ block: "nearest" });
    requestAnimationFrame(() => {
      programmatic.current = Math.max(0, programmatic.current - 1);
    });
  };

  const selectWidget = (offset: 1 | -1) => {
    const els = widgetEls();
    if (!els.length) return;
    const next =
      widgetIdx === null
        ? offset > 0
          ? 0
          : els.length - 1
        : (widgetIdx + offset + els.length) % els.length;
    setWidgetIdx(next);
    setCursorKey(null);
    pause();
    els[next]?.scrollIntoView({ block: "nearest" });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || isLeaderArmed() || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
    // An entered widget owns its keys; it stops the ones it handles.
    if (target !== rootRef.current && target.closest("[data-reader-widget]")) return;
    const sc = scrollerRef.current;
    const page = sc?.clientHeight ?? 600;
    // One reading line (j/k) at the current font scale, not a fixed 44 px.
    const lineStep =
      (parseFloat(getComputedStyle(rootRef.current ?? document.documentElement).lineHeight) || 26) * 1.5;
    /** The selected widget, else the one nearest the viewport centre (FOCUS.md). */
    const targetWidget = (): HTMLElement | undefined => {
      const els = widgetEls();
      if (widgetIdx !== null) return els[widgetIdx];
      if (!sc || !els.length) return undefined;
      const box = sc.getBoundingClientRect();
      const mid = box.top + box.height / 2;
      return els
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.bottom > box.top && r.top < box.bottom;
        })
        .sort(
          (a, b) =>
            Math.abs(a.getBoundingClientRect().top - mid) - Math.abs(b.getBoundingClientRect().top - mid),
        )[0];
    };
    const k = e.key;
    if (isBareModifierKey(k)) return;
    // Ctrl binds only the declared reader paging overrides (⌃D ⌃U ⌃F ⌃B,
    // INTENTIONAL_CHROME_VIM_OVERRIDES); every other Ctrl chord (⌃L, ⌃C, ⌃-,
    // ⌃H–L window motion) passes through and never ends a pending `g` (K-09).
    if (e.ctrlKey && !["d", "u", "f", "b"].includes(k)) return;
    // ⇧Esc is Chrome's Task Manager.
    if (k === "Escape" && e.shiftKey) return;
    // `gg` within timeoutlen; any other continuation is consumed (K-09).
    const g = pendingG.take();
    if (g && k !== "g") {
      e.preventDefault();
      return;
    }
    let handled = true;
    if (e.ctrlKey) {
      if (k === "d" || k === "f") {
        pause();
        sc?.scrollBy({ top: k === "d" ? page / 2 : page * 0.9 });
      } else if (k === "u" || k === "b") {
        pause();
        if (sc && sc.scrollTop < 8) loadOlder();
        else sc?.scrollBy({ top: -(k === "u" ? page / 2 : page * 0.9) });
      } else handled = false;
    } else if (k === "j" || k === "ArrowDown") sc?.scrollBy({ top: lineStep });
    else if (k === "k" || k === "ArrowUp") {
      pause();
      if (sc && sc.scrollTop < 8) loadOlder();
      else sc?.scrollBy({ top: -lineStep });
    } else if (k === "g" && g) {
      loadOlder(true);
      setCursorKey(null);
    } else if (k === "g") pendingG.arm();
    else if (k === "G") follow();
    else if (k === "F") {
      if (following) pause();
      else follow();
      onNotify?.(
        following
          ? "Follow paused · F or G returns to the latest output"
          : "Following the latest output",
      );
    } else if (k === "J") moveCursor(1);
    else if (k === "K") moveCursor(-1);
    else if (k === "y" || k === "Y") {
      const key = focalKey();
      if (key) void copyMessage(key, k === "y" ? "rich" : "markdown");
      else onNotify?.("No message in view to copy");
    } else if (k === "Tab") selectWidget(e.shiftKey ? -1 : 1);
    else if ((k === "Enter" || k === "L") && cursorKey) runMessageAction("doc", cursorKey);
    else if (k === "Enter" || k === "l") {
      // ↵ / l open the selected widget (or the one nearest the centre).
      const el = targetWidget();
      if (!el) handled = false;
      else if (el.dataset.readerWidget === "interactive") {
        el.focus();
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      } else el.querySelector<HTMLElement>("button")?.click();
    } else if (k === "h") {
      // h closes the selected widget: an entered interactive widget steps out.
      const el = targetWidget();
      if (el?.dataset.readerWidget === "interactive" && el.contains(document.activeElement))
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      else if (widgetIdx !== null) setWidgetIdx(null);
      else handled = false;
    } else if (k === "x" && widgetIdx !== null) {
      // x on a stoppable background-task row opens its Stop confirm; else nothing.
      const el = widgetEls()[widgetIdx];
      const stop = el?.dataset.readerWidget === "task" ? el.querySelector<HTMLElement>("[data-reader-stop]") : null;
      if (stop) (stop.querySelector<HTMLElement>("button") ?? stop).click();
      else handled = false;
    }
    else if (k === "B" && cursorKey) runMessageAction("fork", cursorKey);
    else if (k === "o" && cursorKey) runMessageAction("image", cursorKey);
    else if (k === "Escape") {
      if (cursorKey || widgetIdx !== null) {
        setCursorKey(null);
        setWidgetIdx(null);
      } else handled = false;
    } else handled = false;
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // Paint the widget selection without re-rendering transcript rows.
  useEffect(() => {
    widgetEls().forEach((el, i) => {
      if (i === widgetIdx) el.setAttribute("data-reader-selected", "true");
      else el.removeAttribute("data-reader-selected");
    });
  });

  const lightboxHost = useWorkbenchModalHost(rootRef, lightbox !== null);

  const ctx: ReaderContextValue = {
    cursorKey,
    owns,
    shownTurns,
    loadOlder,
    setCursorKey,
    runMessageAction,
    openImages: (images, index) => setLightbox({ images, index, actual: false }),
    focusReader,
  };

  return (
    <ReaderContext.Provider value={ctx}>
      <Box
        ref={rootRef}
        tabIndex={0}
        data-desktop-keys="own"
        // An entered interactive widget owns Esc (it steps out of the widget),
        // and so does a live message cursor / widget selection (Esc clears it).
        // `desktopClaims` writes the canonical spelling (R3-01).
        data-desktop-claims={desktopClaims((widgetEntered || cursorKey !== null || widgetIdx !== null) && "Esc")}
        onFocusCapture={(e) => {
          setWidgetEntered(
            (e.target as Element).closest?.('[data-reader-widget="interactive"]') !== null &&
              e.target !== rootRef.current,
          );
        }}
        data-ui-conversation-reader={following ? "following" : "paused"}
        aria-label="Conversation"
        onKeyDown={onKeyDown}
        onFocus={() => setOwns(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setOwns(false);
            setWidgetEntered(false);
          }
        }}
        onClickCapture={(e) => {
          const img = (e.target as HTMLElement).closest("img");
          const msg = img?.closest<HTMLElement>("[data-reader-message]");
          if (img && msg?.dataset.readerMessage) {
            e.preventDefault();
            e.stopPropagation();
            const imgs = imagesIn(msg.dataset.readerMessage);
            setLightbox({
              images: imgs,
              index: Math.max(
                0,
                imgs.findIndex((x) => x.src === img.src),
              ),
              actual: false,
            });
          }
        }}
        sx={{
          outline: "none",
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
          flex: 1,
          // The floating bar never covers the cursor message or a selected widget.
          "& [data-reader-message], & [data-reader-widget]": { scrollMarginBottom: uiSize(48) },
          "& [data-reader-widget][data-reader-selected='true']": {
            outline: `1px solid ${tokens.border.focusItem}`,
            outlineOffset: "2px",
            borderRadius: `${String(UI_RADIUS.control)}px`,
          },
        }}
      >
        {children}
        <FollowBar
          following={following}
          newCount={newCount}
          owns={owns}
          cursor={cursorKey ? readerCursorMeta(rootRef.current, cursorKey) : null}
          onMessageAction={(action) => {
            if (cursorKey) runMessageAction(action, cursorKey);
          }}
          onFollow={() => {
            follow();
            focusReader();
          }}
          onPause={pause}
        />
      </Box>
      {lightbox && lightboxHost ? createPortal(
        // Covers the visible work pane, not the scrolled transcript (R3-14).
        <ResourceLightbox
          images={lightbox.images}
          index={lightbox.index}
          actual={lightbox.actual}
          onIndex={(index) => setLightbox((l) => (l ? { ...l, index } : l))}
          onToggleActual={() => setLightbox((l) => (l ? { ...l, actual: !l.actual } : l))}
          onClose={() => {
            setLightbox(null);
            focusReader();
          }}
          onNotify={onNotify}
        />,
        lightboxHost,
      ) : null}
    </ReaderContext.Provider>
  );
}

/**
 * Position and capabilities of the cursor message, read from this reader's
 * own DOM (never the document: split panes each have a reader).
 */
function readerCursorMeta(
  root: HTMLElement | null,
  key: string,
): { index: number; total: number; hasImages: boolean } | null {
  if (!root) return null;
  const all = [...root.querySelectorAll<HTMLElement>("[data-reader-message]")];
  const at = all.findIndex((el) => el.dataset.readerMessage === key);
  if (at < 0) return null;
  return {
    index: at + 1,
    total: all.length,
    hasImages: all[at]?.dataset.readerHasImages === "true",
  };
}

/**
 * The reader's one floating bar (status left, actions right). With a message
 * cursor it carries that message's actions — the cursor ring says which
 * message — so no toolbar ever covers a bubble; otherwise it is the follow bar.
 */
function FollowBar({
  following,
  newCount,
  owns,
  cursor,
  onMessageAction,
  onFollow,
  onPause,
}: {
  following: boolean;
  newCount: number;
  owns: boolean;
  cursor: { index: number; total: number; hasImages: boolean } | null;
  onMessageAction: (action: MessageAction) => void;
  onFollow: () => void;
  onPause: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    // An opaque full-width band at the bottom edge (D-10): scrolled-up bubbles
    // pass under a footer, never under a pill floating over their text.
    <Box
      sx={{
        position: "sticky",
        bottom: 0,
        zIndex: 3,
        alignSelf: "stretch",
        mt: uiSize(6),
        py: uiSize(6),
        display: "flex",
        justifyContent: "center",
        bgcolor: tokens.surface.canvas,
        borderTop: following ? "none" : `1px solid ${tokens.border.subtle}`,
      }}
    >
    <Box
      data-ui-follow-state={following ? "following" : "paused"}
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(4),
        p: "2px",
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tokens.border.subtle}`,
        boxShadow: tokens.shadow.control,
        opacity: following && !owns ? 0.78 : 1,
      }}
    >
      {cursor ? (
        <>
          <Box
            component="span"
            role="status"
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(5),
              pl: uiSize(8),
              pr: uiSize(2),
              fontSize: UI_TYPE.sm,
              color: tokens.text.muted,
              whiteSpace: "nowrap",
              userSelect: "none",
            }}
          >
            {`Message ${String(cursor.index)} / ${String(cursor.total)}`}
          </Box>
          <ChromeGroup label="Message actions">
            {messageActionsFor(cursor.hasImages).map((a) => (
              <ChromeAction
                key={a.action}
                label={a.label}
                icon={a.icon}
                shortcut={a.key}
                inScope={owns}
                onClick={() => onMessageAction(a.action)}
              />
            ))}
          </ChromeGroup>
        </>
      ) : null}
      {cursor ? null : (
        <>
          {/* State is read-only text (no fill, no hover); the action is the one
          standard chrome chip beside it, so nothing looks clickable that isn't. */}
          <Box
            component="span"
            role="status"
            sx={{
              display: "inline-flex",
              alignItems: "center",
              gap: uiSize(5),
              pl: uiSize(8),
              pr: uiSize(2),
              fontSize: UI_TYPE.sm,
              color: tokens.text.muted,
              whiteSpace: "nowrap",
              userSelect: "none",
            }}
          >
            {following ? (
              <>
                {/* Anchored to the newest output — a calm glyph, not a spinner (a spinner read as "interrupting"). */}
                <VerticalAlignBottomRounded sx={{ fontSize: uiSize(12) }} />
                Following
              </>
            ) : (
              <>
                {/* Holding the view, not pausing the agent: a pin, never ⏸ (read as "interrupt"). */}
                <PushPinOutlined sx={{ fontSize: uiSize(12) }} />
                {newCount ? `Held · ${String(newCount)} new` : "Held"}
              </>
            )}
          </Box>
          {following ? (
            <ChromeAction
              label="Stay here — stop following the latest output (the agent keeps running)"
              icon={<PushPinOutlined fontSize="inherit" />}
              shortcut="F"
              inScope={owns}
              onClick={onPause}
            />
          ) : (
            <ChromeAction
              label="Jump to the latest output and follow"
              icon={<ArrowDownwardOutlined fontSize="inherit" />}
              shortcut="G"
              active
              inScope={owns}
              onClick={onFollow}
            />
          )}
        </>
      )}
    </Box>
    </Box>
  );
}

/** Top-of-history row: older turns page in above the reading position. */
export function OlderTurnsRow({ hidden }: { hidden: number }): React.JSX.Element {
  const tokens = useUiTokens();
  const reader = useConversationReader();
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(10), minWidth: 0 }}>
      <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
      <ButtonBase
        onClick={() => reader?.loadOlder()}
        aria-label={`Load ${String(hidden)} older turns`}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          height: uiSize(24),
          px: uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          border: `1px solid ${tokens.border.subtle}`,
          fontSize: UI_TYPE.sm,
          color: tokens.text.secondary,
          flexShrink: 0,
          "&:hover": { bgcolor: tokens.surface.hover },
        }}
      >
        <HistoryOutlined sx={{ fontSize: uiSize(12.5), color: tokens.text.muted }} />
        {`${String(hidden)} older turn${hidden > 1 ? "s" : ""}`}
        <Keycap keys="⌃U" size="xs" state={reader?.owns ? "available" : "inactive"} />
        <Box component="span" sx={{ color: tokens.text.muted }}>
          all
        </Box>
        <Keycap keys="gg" size="xs" state={reader?.owns ? "available" : "inactive"} />
      </ButtonBase>
      <Box sx={{ flex: 1, height: "1px", bgcolor: tokens.border.subtle }} />
    </Box>
  );
}

type MessageActionSpec = {
  action: MessageAction;
  label: string;
  key: string;
  icon: React.ReactNode;
};

/** The message cursor's actions (shown in the reader bar, not on the bubble). */
function messageActionsFor(hasImages: boolean): MessageActionSpec[] {
  return [
    {
      action: "copy" as const,
      label: "Copy rich text",
      key: "y",
      icon: <ContentCopyOutlined fontSize="inherit" />,
    },
    {
      action: "markdown" as const,
      label: "Copy as Markdown",
      key: "Y",
      icon: <DataObjectOutlined fontSize="inherit" />,
    },
    {
      action: "fork" as const,
      label: "Fork from here",
      key: "B",
      icon: <CallSplitOutlined fontSize="inherit" />,
    },
    {
      action: "doc" as const,
      label: "Open as Doc",
      key: "L",
      icon: <DescriptionOutlined fontSize="inherit" />,
    },
    ...(hasImages
      ? [
          {
            action: "image" as const,
            label: "Open images",
            key: "o",
            icon: <ImageOutlined fontSize="inherit" />,
          },
        ]
      : []),
  ];
}

/** One transcript message under the reader: cursor ring and its actions. */
export function ReaderMessage({
  messageKey,
  role,
  hasImages,
  children,
}: {
  messageKey: string;
  role: "user" | "assistant";
  hasImages: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const reader = useConversationReader();
  const isCursor = reader?.cursorKey === messageKey;
  const live = Boolean(reader?.owns && isCursor);
  if (!reader) return <>{children}</>;
  return (
    <Box
      data-reader-message={messageKey}
      data-reader-role={role}
      data-reader-has-images={hasImages ? "true" : undefined}
      onMouseDown={() => reader.setCursorKey(messageKey)}
      sx={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        // The cursor ring hugs the bubble itself (fill-free, full outline: L9).
        "& > [data-reader-body] > *": {
          outline: isCursor
            ? `1px solid ${live ? tokens.border.focusItem : tokens.border.strong}`
            : "1px solid transparent",
          outlineOffset: "3px",
        },
      }}
    >
      <Box data-reader-body="" sx={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
        {children}
      </Box>
    </Box>
  );
}

function ResourceLightbox({
  images,
  index,
  actual,
  onIndex,
  onToggleActual,
  onClose,
  onNotify,
}: {
  images: readonly LightboxImage[];
  index: number;
  actual: boolean;
  onIndex: (i: number) => void;
  onToggleActual: () => void;
  onClose: () => void;
  onNotify?: ((msg: string) => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const ref = useRef<HTMLDivElement | null>(null);
  const image = images[index] ?? images[0];
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const step = (d: number) => onIndex((index + d + images.length) % images.length);
  return (
    <ModalLayer zIndex={60} onDismiss={onClose}>
      <Box
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-label={`Image ${String(index + 1)} of ${String(images.length)}: ${image?.alt ?? ""}`}
        data-desktop-keys="own"
        onKeyDown={(e) => {
          if (isLeaderArmed() || imeOwnsKey(e.nativeEvent)) return;
          // Browser / OS chords (⌘R, ⌘C, ⌘W, ⇧Esc …) and every other modified
          // chord pass through untouched; the lightbox binds bare keys only (R3-06).
          if (!isBareKey(e) || (e.shiftKey && e.key === "Escape") || isBareModifierKey(e.key)) return;
          const k = e.key;
          let handled = true;
          if (k === "Escape") onClose();
          else if (k === "h" || k === "H" || k === "ArrowLeft") step(-1);
          else if (k === "l" || k === "L" || k === "ArrowRight") step(1);
          else if (k === "z" || k === "Z") onToggleActual();
          else if (k === "y" && image) {
            void navigator.clipboard?.writeText(image.alt).catch(() => undefined);
            onNotify?.(`Copied image description “${image.alt}”`);
          } else handled = k !== " ";
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        sx={{
          outline: "none",
          width: `min(${uiSize(1100)}, 92vw)`,
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          borderRadius: `${String(UI_RADIUS.sheet)}px`,
          bgcolor: tokens.surface.elevated,
          border: `1px solid ${tokens.border.strong}`,
          boxShadow: tokens.shadow.overlay,
          overflow: "hidden",
        }}
      >
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: uiSize(8),
            px: uiSize(12),
            py: uiSize(8),
            borderBottom: `1px solid ${tokens.border.subtle}`,
            minWidth: 0,
          }}
        >
          <ImageOutlined sx={{ fontSize: uiSize(14), color: tokens.text.muted }} />
          <Text role="section" truncate sx={{ flex: 1, minWidth: 0 }}>
            {image?.alt ?? "Image"}
          </Text>
          <Text
            role="micro"
            tone="muted"
            tabular
          >{`${String(index + 1)} / ${String(images.length)}`}</Text>
          {images.length > 1 ? (
            <>
              <ChromeAction
                label="Previous image"
                icon={<ChevronLeftOutlined fontSize="inherit" />}
                shortcut="H"
                onClick={() => step(-1)}
              />
              <ChromeAction
                label="Next image"
                icon={<ChevronRightOutlined fontSize="inherit" />}
                shortcut="L"
                onClick={() => step(1)}
              />
            </>
          ) : null}
          <ChromeAction
            label={actual ? "Fit to window" : "Actual size"}
            icon={
              actual ? (
                <ZoomOutOutlined fontSize="inherit" />
              ) : (
                <ZoomInOutlined fontSize="inherit" />
              )
            }
            shortcut="Z"
            active={actual}
            onClick={onToggleActual}
          />
          <CloseAction onClick={onClose} subject="image" />
        </Box>
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflow: actual ? "auto" : "hidden",
            display: "grid",
            placeItems: actual ? "start" : "center",
            p: uiSize(16),
            bgcolor: tokens.surface.canvas,
          }}
        >
          {image ? (
            <Box
              component="img"
              src={image.src}
              alt={image.alt}
              sx={
                actual
                  ? { display: "block", width: "auto", maxWidth: "none", imageRendering: "auto" }
                  : {
                      display: "block",
                      width: "100%",
                      height: "min(64vh, 100%)",
                      minHeight: uiSize(240),
                      objectFit: "contain",
                    }
              }
            />
          ) : null}
        </Box>
        {image?.caption && image.caption !== image.alt ? (
          <Box
            sx={{ px: uiSize(12), py: uiSize(6), borderTop: `1px solid ${tokens.border.subtle}` }}
          >
            <Text role="caption" tone="secondary">
              {image.caption}
            </Text>
          </Box>
        ) : null}
      </Box>
    </ModalLayer>
  );
}
