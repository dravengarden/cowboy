import {
  createContext,
  type ComponentProps,
  type CSSProperties,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";
import { useStore } from "@cowboy/state-store";
import type { Theme } from "@mui/material/styles";
import { Markdown } from "../Markdown";
import { glyphSize } from "../surface/desktopSize";
import { UI_TYPE } from "../ui/tokens/designTokens";
import { transcriptScaleStore } from "./transcriptScale";

type ScaleContext = "desktop-zoom" | "mobile-zoom" | "desktop-transform" | "mobile-transform";

export const TranscriptScaleContext = createContext<ScaleContext | null>(null);

const COLUMN_WIDTH = "--cowboy-transcript-column-width";
const USER_PADDING = "--cowboy-transcript-user-padding-inline";
const SCALE = "var(--cowboy-transcript-zoom, 1)";

/** Deliver layout writes before the next frame, not inside ResizeObserver:
 * Transcript already observes ancestor rows. Updating their size from a
 * deeper observer callback otherwise leaves an undelivered notification.
 * Pure scale changes still multiply the retained dimensions in CSS.
 */
function observeBox(element: HTMLElement, update: (size: DOMRectReadOnly) => void): () => void {
  let frame = 0;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = 0;
      update(entry.contentRect);
    });
  });
  observer.observe(element);
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
  };
}

/** Bind the shared available column width only on a browser that needs the
 * post-font-layout correction. User bubbles still shrink to their content,
 * rather than filling the row or wrapping at the unscaled intrinsic width.
 */
export function useTranscriptScaleContext(
  scroller: RefObject<HTMLElement | null>,
  desktop: boolean,
): ScaleContext | null {
  const mode = useStore(transcriptScaleStore);
  const transform = mode === "transform";
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!transform || !el) return;
    const style = getComputedStyle(el);
    const setWidth = (width: number): void => {
      const value = `${width}px`;
      if (el.style.getPropertyValue(COLUMN_WIDTH) !== value)
        el.style.setProperty(COLUMN_WIDTH, value);
    };
    setWidth(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const stop = observeBox(el, ({ width }) => setWidth(width));
    return () => {
      stop();
      el.style.removeProperty(COLUMN_WIDTH);
    };
  }, [scroller, transform]);
  // No global layout owner (standalone fixtures): inherit the natural rem
  // typography exactly as before, without a redundant scaling frame.
  if (mode === "inactive") return null;
  return desktop
    ? transform
      ? "desktop-transform"
      : "desktop-zoom"
    : transform
      ? "mobile-transform"
      : "mobile-zoom";
}

/** Same padding as the user Paper; also provides its actual interior width
 * to the transform fallback (allow for the optional 1px border on each side).
 */
export function transcriptUserBubbleInlineSx(theme: Theme) {
  return {
    [USER_PADDING]: { xs: theme.spacing(1), sm: theme.spacing(1.25) },
    px: `var(${USER_PADDING})`,
  };
}

const FRAME_ZOOM: CSSProperties = { display: "contents" };
const FRAME_TRANSFORM = {
  minWidth: 0,
  maxWidth: "100%",
  height: "var(--cowboy-transcript-frame-height, auto)",
  // The transform shrinks paint, not the layout/overflow box. Clip only that
  // excess unscaled geometry; inner pre/table viewports still scroll normally.
  overflow: "clip",
} satisfies CSSProperties;
const CONTENT_COMMON = {
  display: "flow-root",
  minWidth: 0,
  "--cowboy-ui-unit": "var(--cowboy-transcript-layout-unit, 1rem)",
  "--cowboy-desktop-size-unit": "var(--cowboy-transcript-layout-unit, 16px)",
  "--cowboy-font-scale": "1",
} as CSSProperties;
const CONTENT_ZOOM: CSSProperties = { ...CONTENT_COMMON, zoom: SCALE };
const CONTENT_TRANSFORM: CSSProperties = {
  ...CONTENT_COMMON,
  // Static 2D geometry, only on engines whose font floor defeats native zoom.
  // No animated transform, will-change or size update on drawer/pager motion.
  transform: `scale(${SCALE})`,
  transformOrigin: "top left",
  width: `calc(100% / ${SCALE})`,
};
const CONTENT_SHRINK: CSSProperties = {
  ...CONTENT_TRANSFORM,
  width: "max-content",
  maxWidth: `calc(max(0px, var(${COLUMN_WIDTH}, 100vw) - 2 * var(${USER_PADDING}, 10px) - 2px) / ${SCALE})`,
};

type MarkdownKind = "message" | "thought" | "note";
function readingSize(context: ScaleContext, kind: MarkdownKind): string {
  const desktop = context.startsWith("desktop");
  if (kind === "thought") return desktop ? UI_TYPE.md : glyphSize(13.5);
  if (kind === "note" && !desktop) return glyphSize(13);
  return desktop ? UI_TYPE.lg : glyphSize(16);
}

/** The transform fallback supplies the visual size to normal flow using the
 * untransformed content box. This remains stable across Suspense, streaming
 * edits, font loads and column changes; no React state or synchronous
 * per-message layout reads. The normal zoom path allocates no observers.
 */
function useScaledFrame(
  transform: boolean,
  shrink: boolean,
  frame: RefObject<HTMLDivElement | null>,
  content: RefObject<HTMLDivElement | null>,
): void {
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = content.current;
    if (!transform || !outer || !inner) return;
    const stop = observeBox(inner, ({ width, height }) => {
      outer.style.setProperty("--cowboy-transcript-frame-height", `calc(${height}px * ${SCALE})`);
      if (shrink)
        outer.style.setProperty("--cowboy-transcript-frame-width", `calc(${width}px * ${SCALE})`);
    });
    return () => {
      stop();
      outer.style.removeProperty("--cowboy-transcript-frame-height");
      outer.style.removeProperty("--cowboy-transcript-frame-width");
    };
  }, [transform, shrink, frame, content]);
}

/** Scale exactly one stable Markdown chunk (including its source fallback).
 * Outside a Transcript, Markdown keeps its caller-owned typography. Do not
 * use zoom on both the row and its rendered Markdown, or on nested renderers.
 */
export function TranscriptMarkdown({
  shrink = false,
  kind = "message",
  ...markdown
}: ComponentProps<typeof Markdown> & { shrink?: boolean; kind?: MarkdownKind }): React.JSX.Element {
  const context = useContext(TranscriptScaleContext);
  const frame = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const transform = context?.endsWith("transform") ?? false;
  useScaledFrame(transform, shrink, frame, content);
  if (!context) return <Markdown {...markdown} />;
  return (
    <div
      ref={frame}
      data-transcript-markdown-frame={transform ? "transform" : "zoom"}
      style={
        transform
          ? {
              ...FRAME_TRANSFORM,
              ...(shrink ? { width: "var(--cowboy-transcript-frame-width, auto)" } : {}),
            }
          : FRAME_ZOOM
      }
    >
      <div
        ref={content}
        data-transcript-markdown-content
        style={{
          ...(transform ? (shrink ? CONTENT_SHRINK : CONTENT_TRANSFORM) : CONTENT_ZOOM),
          fontSize: readingSize(context, kind),
          lineHeight: 1.6,
        }}
      >
        <Markdown {...markdown} />
      </div>
    </div>
  );
}
