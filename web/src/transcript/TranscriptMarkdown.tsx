import {
  createContext,
  type ComponentProps,
  type CSSProperties,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { useStore } from "@cowboy/state-store";
import type { Theme } from "@mui/material/styles";
import { Markdown } from "../Markdown";
import { glyphSize } from "../surface/desktopSize";
import { UI_TYPE } from "../ui/tokens/designTokens";
import { transcriptScaleStore } from "./transcriptScale";

export interface TranscriptScaleContextValue {
  readonly surface: "desktop" | "mobile";
  readonly mode: "zoom" | "transform";
  readonly scale: number;
}

export const TranscriptScaleContext = createContext<TranscriptScaleContextValue | null>(null);

const COLUMN_WIDTH = "--cowboy-transcript-column-width";
const USER_PADDING = "--cowboy-transcript-user-padding-inline";

/** Deliver layout writes before the next frame, not inside ResizeObserver:
 * Transcript already observes ancestor rows. Updating their size from a
 * deeper observer callback otherwise leaves an undelivered notification.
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

function isUnscaled(scale: number): boolean {
  return !Number.isFinite(scale) || scale <= 0 || Math.abs(scale - 1) < 1e-4;
}

function scaledPx(value: number, scale: number): string {
  return `${Math.ceil(value * scale * 100) / 100}px`;
}

/** Bind the shared available column width only on a browser that needs the
 * post-font-layout correction. User bubbles still shrink to their content,
 * rather than filling the row or wrapping at the unscaled intrinsic width.
 */
export function useTranscriptScaleContext(
  scroller: RefObject<HTMLElement | null>,
  desktop: boolean,
): TranscriptScaleContextValue | null {
  const { mode, scale } = useStore(transcriptScaleStore);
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
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      el.style.removeProperty(COLUMN_WIDTH);
    };
  }, [scroller, transform]);
  // No global layout owner (standalone fixtures): inherit the natural rem
  // typography exactly as before, without a redundant scaling frame.
  return useMemo(() => {
    if (mode === "inactive") return null;
    return { surface: desktop ? "desktop" : "mobile", mode, scale };
  }, [desktop, mode, scale]);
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
const FRAME_TRANSFORM_UNSCALED: CSSProperties = {
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box",
};
const FRAME_TRANSFORM: CSSProperties = {
  ...FRAME_TRANSFORM_UNSCALED,
  // The transform shrinks paint, not the layout/overflow box. Clip only that
  // excess unscaled geometry; inner pre/table viewports still scroll normally.
  overflow: "clip",
};
const CONTENT_COMMON = {
  display: "flow-root",
  minWidth: 0,
  boxSizing: "border-box",
  "--cowboy-ui-unit": "var(--cowboy-transcript-layout-unit, 1rem)",
  "--cowboy-desktop-size-unit": "var(--cowboy-transcript-layout-unit, 16px)",
  "--cowboy-font-scale": "1",
} as CSSProperties;

function contentStyle(
  context: TranscriptScaleContextValue,
  shrink: boolean,
  kind: MarkdownKind,
): CSSProperties {
  const base: CSSProperties = {
    ...CONTENT_COMMON,
    fontSize: readingSize(context.surface, kind),
    lineHeight: 1.6,
  };
  if (isUnscaled(context.scale)) return base;
  // Pass concrete numeric values directly instead of var(--cowboy-transcript-zoom)
  // inside transform/zoom/calc-division: Apple WebKit can skip invalidating
  // transform:scale(var(...)) when a root custom property changes, leaving the
  // widened layout box unscaled and clipped at the right edge.
  if (context.mode === "zoom") return { ...base, zoom: context.scale };
  const invFactor = Number((1 / context.scale).toFixed(6));
  const invPercent = `${Number((100 / context.scale).toFixed(4))}%`;
  return {
    ...base,
    transform: `scale(${context.scale})`,
    transformOrigin: "top left",
    ...(shrink
      ? {
          width: "max-content",
          maxWidth: `calc(max(0px, var(${COLUMN_WIDTH}, 100vw) - 2 * var(${USER_PADDING}, 10px) - 2px) * ${invFactor})`,
        }
      : { width: invPercent }),
  };
}

type MarkdownKind = "message" | "thought" | "note";
function readingSize(surface: "desktop" | "mobile", kind: MarkdownKind): string {
  const desktop = surface === "desktop";
  if (kind === "thought") return desktop ? UI_TYPE.md : glyphSize(13.5);
  if (kind === "note" && !desktop) return glyphSize(13);
  return desktop ? UI_TYPE.lg : glyphSize(16);
}

/** The transform fallback supplies the visual size to normal flow using the
 * untransformed content box. Concrete px dimensions stay in lockstep with
 * scale changes in Apple WebKit without synchronous per-message layout reads.
 */
function useScaledFrame(
  transform: boolean,
  shrink: boolean,
  scale: number,
  frame: RefObject<HTMLDivElement | null>,
  content: RefObject<HTMLDivElement | null>,
): void {
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const lastSizeRef = useRef<{ width: number; height: number } | null>(null);
  const apply = (outer: HTMLDivElement, width: number, height: number): void => {
    const activeScale = scaleRef.current;
    const nextHeight = scaledPx(height, activeScale);
    if (outer.style.height !== nextHeight) outer.style.height = nextHeight;
    if (shrink) {
      const nextWidth = scaledPx(width, activeScale);
      if (outer.style.width !== nextWidth) outer.style.width = nextWidth;
    } else if (outer.style.width !== "") {
      outer.style.removeProperty("width");
    }
  };
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = content.current;
    if (!transform || !outer || !inner) {
      if (outer) {
        outer.style.removeProperty("height");
        outer.style.removeProperty("width");
      }
      return;
    }
    const stop = observeBox(inner, ({ width, height }) => {
      lastSizeRef.current = { width, height };
      apply(outer, width, height);
    });
    return () => {
      stop();
      outer.style.removeProperty("height");
      outer.style.removeProperty("width");
    };
  }, [transform, shrink, frame, content]);
  useLayoutEffect(() => {
    const outer = frame.current;
    if (!transform || !outer || !lastSizeRef.current) return;
    apply(outer, lastSizeRef.current.width, lastSizeRef.current.height);
  }, [transform, shrink, scale, frame]);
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
  const scale = context?.scale ?? 1;
  const activeTransform = context?.mode === "transform" && !isUnscaled(scale);
  useScaledFrame(activeTransform, shrink, scale, frame, content);
  if (!context) return <Markdown {...markdown} />;
  return (
    <div
      ref={frame}
      data-transcript-markdown-frame={context.mode}
      style={
        context.mode === "transform"
          ? activeTransform
            ? FRAME_TRANSFORM
            : FRAME_TRANSFORM_UNSCALED
          : FRAME_ZOOM
      }
    >
      <div
        ref={content}
        data-transcript-markdown-content
        style={contentStyle(context, shrink, kind)}
      >
        <Markdown {...markdown} />
      </div>
    </div>
  );
}
