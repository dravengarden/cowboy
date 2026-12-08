import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Box } from "@mui/material";
import {
  UI_DEFAULT_ROOT_PX,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
} from "../../ui/tokens/designTokens";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import { uiFocusSurfaceSx } from "../../ui/primitives/focusStyles";
import { useDesktopWorkspace } from "../DesktopWorkspaceController";
import { type DesktopCommand, useDesktopCommandActions } from "./DesktopCommandProvider";
import { mountSpatialHintHost, type SpatialHintReading } from "./spatialHintController";
import { type HintRect, type SpatialHint, spatialHintJumpCommand } from "./spatialHintJump";

const BADGE_HEIGHT = 18;
const BADGE_WIDTH = 16;
const BADGE_LETTER_WIDTH = 8;

function overlaps(a: HintRect, b: HintRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Choose a visible corner for each target. A pane/row and its own child
 * buttons can be close, so try its other exposed sample points before
 * stacking two badges on the same corner. Positions stay fixed while typing. */
function badgePositions(hints: readonly SpatialHint[]) {
  const scale =
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize) / UI_DEFAULT_ROOT_PX ||
    1;
  const placed: { hint: SpatialHint; rect: HintRect }[] = [];
  for (const hint of hints) {
    const width = (BADGE_WIDTH + (hint.label.length - 1) * BADGE_LETTER_WIDTH) * scale;
    const height = BADGE_HEIGHT * scale;
    const options = hint.points.map(({ x, y }) => {
      const left = Math.max(0, Math.min(x - 2, window.innerWidth - width));
      const top = Math.max(0, Math.min(y - 2, window.innerHeight - height));
      return { left, top, right: left + width, bottom: top + height };
    });
    const rect =
      options.find((option) => !placed.some((badge) => overlaps(option, badge.rect))) ?? options[0];
    if (rect) placed.push({ hint, rect });
  }
  return placed;
}

function SpatialHintBadges({ reading }: { reading: SpatialHintReading }) {
  const tokens = useUiTokens();
  const placed = useMemo(() => badgePositions(reading.hints), [reading.hints]);
  return createPortal(
    <Box
      data-desktop-spatial-hint-overlay=""
      data-hint-prefix={reading.prefix}
      aria-hidden
      sx={{
        position: "fixed",
        inset: 0,
        pointerEvents: "none",
        zIndex: (theme) =>
          `calc(max(${theme.zIndex.tooltip}, var(--cowboy-desktop-layer-top-z, 0)) + 20)`,
        "& [data-desktop-spatial-hint]": {
          position: "absolute",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          boxSizing: "border-box",
          minWidth: uiSize(BADGE_WIDTH),
          height: uiSize(BADGE_HEIGHT),
          px: uiSize(3),
          borderRadius: `${UI_RADIUS.inset}px`,
          ...uiFocusSurfaceSx(),
          bgcolor: tokens.accent.main,
          color: tokens.accent.contrastText,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.sm,
          fontWeight: UI_WEIGHT.strong,
          lineHeight: 1,
          whiteSpace: "nowrap",
        },
        "& [data-hint-match='false']": { opacity: 0.18 },
        "& [data-hint-typed]": {
          // Invert the solid badge's contrast pair for the matched prefix.
          bgcolor: tokens.accent.contrastText,
          color: tokens.accent.main,
          borderRadius: `${UI_RADIUS.tail}px`,
        },
      }}
    >
      {placed.map(({ hint, rect }) => {
        const matches = hint.label.startsWith(reading.prefix);
        const typed = matches ? hint.label.slice(0, reading.prefix.length) : "";
        return (
          <Box
            key={hint.label}
            data-desktop-spatial-hint={hint.label}
            data-hint-match={String(matches)}
            style={{ left: rect.left, top: rect.top }}
          >
            {typed && <span data-hint-typed="">{typed}</span>}
            {hint.label.slice(typed.length)}
          </Box>
        );
      })}
    </Box>,
    document.body,
  );
}

/** A paint-only portal. Keyboard and popup handoff live in the one guarded
 * controller, so a second host cannot mount another set of badges. */
export function DesktopSpatialHintOverlay({
  command = spatialHintJumpCommand,
}: {
  command?: DesktopCommand;
}): React.JSX.Element | null {
  const workspace = useDesktopWorkspace();
  const { execute, register } = useDesktopCommandActions();
  const [reading, setReading] = useState<SpatialHintReading | null>(null);
  const live = useRef({ workspace, execute, register, command });
  live.current = { workspace, execute, register, command };
  useLayoutEffect(
    () =>
      mountSpatialHintHost({
        register: () => live.current.register(live.current.command),
        workspace: () => live.current.workspace,
        execute: () => live.current.execute(live.current.command.id, { anyScope: true }),
        publish: setReading,
      }),
    [],
  );
  return reading ? <SpatialHintBadges reading={reading} /> : null;
}
