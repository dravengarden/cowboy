import { Box, type SxProps, type Theme } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { UI_FONT_FAMILY, UI_MOTION, UI_RADIUS, type CowboyUiTokens } from "../tokens/designTokens";
import { Keycap } from "../primitives/Keycap";
import { useUiTokens } from "../primitives/useUiTokens";

export interface PaneSplitterProps {
  id: string;
  orientation?: "vertical" | "horizontal" | undefined;
  label: string;
  active?: boolean | undefined;
  valueLabel?: string | undefined;
  onDelta: (deltaPx: number) => void;
  onReset?: (() => void) | undefined;
  onActivate?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}

function SplitterReadoutPill({
  isVertical,
  active,
  valueLabel,
  tokens,
}: {
  isVertical: boolean;
  active: boolean;
  valueLabel?: string | undefined;
  tokens: CowboyUiTokens;
}): React.JSX.Element {
  return (
    <Box
      data-ui-splitter-hud={active ? "keyboard" : "drag"}
      sx={{
        position: "absolute",
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        display: "inline-flex",
        alignItems: "center",
        gap: "5px",
        px: "7px",
        py: "4px",
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: `color-mix(in srgb, ${tokens.surface.elevated} 95%, transparent)`,
        backdropFilter: "blur(12px)",
        border: `1px solid ${tokens.accent.main}`,
        boxShadow: tokens.shadow.overlay,
        color: tokens.text.primary,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: "0.66rem",
        fontWeight: 680,
        whiteSpace: "nowrap",
        pointerEvents: "none",
        zIndex: 30,
      }}
    >
      {active ? (
        <>
          <Keycap keys={isVertical ? "H" : "K"} size="xs" state="active" />
          <Box component="span" sx={{ color: tokens.accent.main }}>
            {valueLabel ?? "Resize"}
          </Box>
          <Keycap keys={isVertical ? "L" : "J"} size="xs" state="active" />
          <Box
            component="span"
            sx={{ color: tokens.text.muted, fontWeight: 500, fontSize: "0.62rem" }}
          >
            · ⇧Fast · 0 Reset · Tab · Esc
          </Box>
        </>
      ) : (
        <Box component="span" sx={{ color: tokens.accent.main }}>
          {valueLabel ?? "Resizing"}
        </Box>
      )}
    </Box>
  );
}

/**
 * Unified 1px paint-expanding pane splitter for Desktop workbench & Tiling Work Stage:
 * - Zero layout shift: stays a crisp 1px hairline at rest with a 13px invisible grab zone.
 * - Hover illuminates a 3px accent rail + centered micro grip pill; drag shows live readout.
 * - Double-click resets to balanced default; Keyboard Resize Mode (`␣WR`) mounts inline HUD.
 */
export function PaneSplitter({
  id,
  orientation = "vertical",
  label,
  active = false,
  valueLabel,
  onDelta,
  onReset,
  onActivate,
  sx,
}: PaneSplitterProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isVertical = orientation === "vertical";
  const [dragging, setDragging] = useState(false);
  const onDeltaRef = useRef(onDelta);
  onDeltaRef.current = onDelta;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupRef.current?.(), []);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onActivate?.();
    cleanupRef.current?.();

    let lastCoord = isVertical ? event.clientX : event.clientY;
    setDragging(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = isVertical ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";

    const onMove = (moveEvent: PointerEvent) => {
      const coord = isVertical ? moveEvent.clientX : moveEvent.clientY;
      const delta = coord - lastCoord;
      if (delta !== 0) {
        lastCoord = coord;
        onDeltaRef.current(delta);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      cleanupRef.current = null;
      setDragging(false);
    };

    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
  };

  const lit = active || dragging;

  return (
    <Box
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      title={`${label} — Drag or double-click to reset (␣WR · ⌥⇧${isVertical ? "H/L" : "J/K"})`}
      data-ui-splitter={id}
      data-ui-splitter-orientation={orientation}
      data-ui-splitter-active={active ? "true" : undefined}
      data-ui-splitter-dragging={dragging ? "true" : undefined}
      onPointerDown={handlePointerDown}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onReset?.();
      }}
      sx={[
        {
          position: "relative",
          flex: "0 0 auto",
          alignSelf: "stretch",
          width: isVertical ? "1px" : "100%",
          height: isVertical ? "100%" : "1px",
          bgcolor: lit ? tokens.accent.main : tokens.border.subtle,
          boxShadow: lit ? `0 0 0 1px ${tokens.accent.main}` : "none",
          cursor: isVertical ? "col-resize" : "row-resize",
          touchAction: "none",
          userSelect: "none",
          zIndex: lit ? 24 : 8,
          transition: `background-color ${UI_MOTION.instant}, box-shadow ${UI_MOTION.instant}`,
          "&::after": {
            content: '""',
            position: "absolute",
            ...(isVertical
              ? { top: 0, bottom: 0, left: "-6px", right: "-6px" }
              : { left: 0, right: 0, top: "-6px", bottom: "-6px" }),
          },
          "&:hover": {
            bgcolor: tokens.accent.main,
            boxShadow: `0 0 0 1px ${tokens.accent.main}`,
            zIndex: 20,
          },
          "&:hover [data-ui-splitter-grip]": {
            opacity: 1,
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {/* Subtle centered tactile grip pill revealed smoothly on hover / drag / keyboard resize */}
      <Box
        data-ui-splitter-grip=""
        sx={{
          position: "absolute",
          top: "50%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: isVertical ? "5px" : "30px",
          height: isVertical ? "30px" : "5px",
          borderRadius: `${String(UI_RADIUS.pill)}px`,
          bgcolor: tokens.accent.main,
          boxShadow: tokens.shadow.control,
          opacity: lit ? 1 : 0,
          pointerEvents: "none",
          transition: `opacity ${UI_MOTION.instant}`,
        }}
      />
      {lit ? (
        <SplitterReadoutPill
          isVertical={isVertical}
          active={active}
          valueLabel={valueLabel}
          tokens={tokens}
        />
      ) : null}
    </Box>
  );
}
