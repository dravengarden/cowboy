import { useLayoutEffect, useRef, useState } from "react";
import { useUiScale } from "../../ui/primitives/useUiScale";
import { cockpitGeometry } from "./stageGeometry";
import type { TilingState } from "../stage/tilingStore";

export function useStageGeometry(state: TilingState, hasPrompt: boolean) {
  const scale = useUiScale();
  const widthRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => globalThis.innerWidth ?? 1200);
  const [forcedWidth, setForcedWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = widthRef.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const geometry = cockpitGeometry(state, width, scale, hasPrompt, forcedWidth === width);
  return {
    ...geometry,
    scale,
    widthRef,
    forceSidebarOpen: () => setForcedWidth(width),
    clearForcedSidebar: () => setForcedWidth(null),
  };
}
