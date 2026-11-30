// The Conversation pane split into transcript and stage (docs/widget-html.md
// §8.2): the stage takes its width from the transcript only, the splitter
// stops at 320 px of transcript and 360 px of stage, and arrow keys move it.

import { Box } from "@mui/material";
import { useLayoutEffect, useRef, useState } from "react";

export const TRANSCRIPT_MIN = 320;
export const STAGE_MIN = 360;
/** Below this pane width the panel is not offered and Fullscreen opens immersive. */
export const PANEL_MIN_PANE = TRANSCRIPT_MIN + STAGE_MIN;

export interface StageSplitProps {
  transcript: React.ReactNode;
  stage: React.ReactNode | null;
  /** Initial stage share of the pane (a per-device layout preference). */
  initialRatio?: number | undefined;
}

export function StageSplit({
  transcript,
  stage,
  initialRatio = 0.6,
}: StageSplitProps): React.JSX.Element {
  const pane = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [ratio, setRatio] = useState(initialRatio);
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return undefined;
    const measure = (): void => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const clamp = (stageWidth: number): number =>
    Math.min(Math.max(stageWidth, STAGE_MIN), Math.max(STAGE_MIN, width - TRANSCRIPT_MIN));
  const stageWidth = clamp(Math.round(width * ratio));
  const setStageWidth = (w: number): void => {
    if (width > 0) setRatio(clamp(w) / width);
  };
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    const startX = event.clientX;
    const start = stageWidth;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent): void => setStageWidth(start - (e.clientX - startX));
    const up = (): void => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };
  const showStage = stage !== null && width >= PANEL_MIN_PANE;
  return (
    <Box
      ref={pane}
      data-ux-new="StageSplit"
      sx={{ display: "flex", height: "100%", minHeight: 0, minWidth: 0 }}
    >
      <Box sx={{ flex: 1, minWidth: TRANSCRIPT_MIN, minHeight: 0, overflow: "auto" }}>
        {transcript}
      </Box>
      {showStage ? (
        <>
          <Box
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize HTML stage"
            aria-valuemin={STAGE_MIN}
            aria-valuemax={Math.max(STAGE_MIN, width - TRANSCRIPT_MIN)}
            aria-valuenow={stageWidth}
            tabIndex={0}
            data-desktop-splitter=""
            onPointerDown={onPointerDown}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setStageWidth(stageWidth + 24);
              else if (e.key === "ArrowRight") setStageWidth(stageWidth - 24);
              else return;
              e.preventDefault();
            }}
            sx={{
              width: 6,
              flexShrink: 0,
              cursor: "col-resize",
              borderLeft: 1,
              borderColor: "divider",
              outline: "none",
              "&:hover, &:focus-visible": { bgcolor: "action.hover" },
            }}
          />
          <Box sx={{ width: stageWidth, flexShrink: 0, minHeight: 0 }}>{stage}</Box>
        </>
      ) : null}
    </Box>
  );
}
