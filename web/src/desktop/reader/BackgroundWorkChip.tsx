import { Box } from "@mui/material";
import { useContext, useRef } from "react";
import {
  BackgroundWorkCountsContext,
  BackgroundWorkVisibleContext,
  revealBackgroundWork,
} from "../../backgroundWorkNavigation";
import { HintTooltip } from "../../HintTooltip";
import { MicroBadge } from "../../ui/primitives/MicroBadge";
import { ChromeAction } from "../../ui/workbench/ChromeAction";
import { MetricTooltipWidget } from "../../ui/tooltip/TooltipWidgets";
import { uiSize } from "../../ui/tokens/designTokens";

/** Recovery entry only: when the expanded dock is on screen, don't echo
 * its counts. Preserve the T10 control slot so Clear and the other commands
 * never jump as the reader scrolls across the dock. */
export function BackgroundWorkChip() {
  const counts = useContext(BackgroundWorkCountsContext);
  const dockVisible = useContext(BackgroundWorkVisibleContext);
  const slot = useRef<HTMLDivElement>(null);
  const metrics = [
    { label: "attention", glyph: "!", tone: "warning", count: counts?.attention ?? 0 },
    { label: "running", glyph: "◌", tone: "neutral", count: counts?.running ?? 0 },
    { label: "failed", glyph: "✕", tone: "neutral", count: counts?.failed ?? 0 },
    { label: "queued", glyph: "◷", tone: "neutral", count: counts?.queued ?? 0 },
    { label: "interrupted", glyph: "Ⅱ", tone: "neutral", count: counts?.interrupted ?? 0 },
    { label: "done", glyph: "✓", tone: "neutral", count: counts?.done ?? 0 },
  ] as const;
  const total = metrics.reduce((sum, metric) => sum + metric.count, 0);
  const visible = total > 0 && !dockVisible;
  const active = metrics.filter((metric) => metric.count);
  return (
    <Box
      ref={slot}
      data-background-work-chip-slot
      sx={{ width: uiSize(142), flexShrink: 0, visibility: visible ? "visible" : "hidden" }}
    >
      {visible && (
        <HintTooltip
          title=""
          density="card"
          tooltipGroup="toolbar"
          widget={
            <MetricTooltipWidget
              title="Background work"
              primary={total}
              primaryLabel="tasks"
              rows={metrics.map((metric) => ({ label: metric.label, value: metric.count }))}
            />
          }
        >
          <Box sx={{ display: "flex", justifyContent: "center" }}>
            <ChromeAction
              label="Reveal background work"
              nativeTitle={false}
              shortcut="␣G"
              icon={
                <Box sx={{ display: "flex", gap: uiSize(2) }}>
                  {active.slice(0, 3).map((metric) => (
                    <MicroBadge
                      key={metric.label}
                      id={metric.label}
                      label={metric.label}
                      icon={metric.glyph}
                      count={Math.min(metric.count, 99) === metric.count ? metric.count : "99+"}
                      tone={metric.tone}
                      tooltip={false}
                    />
                  ))}
                  {active.length > 3 && (
                    <MicroBadge id="other" label="Other work" count="+" tooltip={false} />
                  )}
                </Box>
              }
              onClick={() =>
                revealBackgroundWork(
                  null,
                  slot.current?.closest("[data-ui-conversation-reader]") ?? document,
                )
              }
            />
          </Box>
        </HintTooltip>
      )}
    </Box>
  );
}
