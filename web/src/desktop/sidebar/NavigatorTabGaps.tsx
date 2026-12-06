import { Box, ButtonBase } from "@mui/material";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Keycap } from "../../ui/primitives/Keycap";
import type { useNavigatorMove } from "./useNavigatorMove";

type Move = ReturnType<typeof useNavigatorMove>;
type Target = Move["tabTargets"][number];
type GapPosition = { left: number; top: number };

function GapButton({
  target,
  move,
  position,
}: {
  target: Target;
  move: Move;
  position?: GapPosition | undefined;
}): React.JSX.Element {
  return (
    <ButtonBase
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        move.chooseTabGap(target.gap);
      }}
      aria-label={target.before ? `Move before tab ${target.gap + 1}` : "Move to end of tabs"}
      sx={{
        minHeight: 28,
        px: 0.5,
        gap: 0.5,
        bgcolor: "background.paper",
        color: "text.primary",
        borderRadius: 1,
        "&:hover": { bgcolor: "action.selected" },
        ...(position
          ? {
              position: "fixed",
              top: position.top,
              left: position.left,
              transform: "translateX(-50%)",
              zIndex: 1250,
            }
          : {}),
      }}
    >
      <Keycap keys={target.label} state="active" />
      {!position && (target.before ? `Before tab ${target.gap + 1}` : "End of tabs")}
    </ButtonBase>
  );
}

function measureGaps(targets: readonly Target[]): Map<number, GapPosition> {
  const result = new Map<number, GapPosition>();
  const strip = document.querySelector<HTMLElement>("[data-desktop-tabs]");
  if (!strip) return result;
  const bounds = strip.getBoundingClientRect();
  const tabs = Array.from(strip.querySelectorAll<HTMLElement>("[data-desktop-tab]"));
  for (const target of targets) {
    const anchor = target.before
      ? tabs.find((tab) => tab.dataset.desktopTab === target.before)
      : tabs.at(-1);
    if (!anchor) continue;
    const rect = anchor.getBoundingClientRect();
    const left = target.before ? rect.left : rect.right;
    if (left < bounds.left || left > bounds.right) continue;
    result.set(target.gap, { left, top: bounds.bottom });
  }
  return result;
}

/** Keep labels outside the strip's clipping scroller; offscreen gaps remain
 * available from the Navigator itself. */
function VisibleGapTargets({ move }: { move: Move }): React.JSX.Element {
  const [positions, setPositions] = useState(() => measureGaps(move.tabTargets));
  const targetSignature = JSON.stringify(move.tabTargets);
  useLayoutEffect(() => {
    const update = (): void => setPositions(measureGaps(move.tabTargets));
    update();
    const strip = document.querySelector<HTMLElement>("[data-desktop-tabs]");
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (strip) observer?.observe(strip);
    strip?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      strip?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [targetSignature]);
  return (
    <Box
      role="group"
      aria-label="Move to tab gap"
      sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}
    >
      {move.tabTargets.map((target) => {
        const position = positions.get(target.gap);
        const button = (
          <GapButton key={target.gap} target={target} move={move} position={position} />
        );
        return position ? createPortal(button, document.body, target.gap) : button;
      })}
    </Box>
  );
}

export function NavigatorTabGaps({ move }: { move: Move }): React.JSX.Element | null {
  return move.tabTargets.length ? <VisibleGapTargets move={move} /> : null;
}
