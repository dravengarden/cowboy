import { Box } from "@mui/material";
import { useContext, useRef } from "react";
import { BackgroundWorkCountsContext, revealBackgroundWork } from "../../backgroundWorkNavigation";
import { HintTooltip } from "../../HintTooltip";
import { MicroBadge } from "../../ui/primitives/MicroBadge";
import { ChromeAction } from "../../ui/workbench/ChromeAction";
import { MetricTooltipWidget } from "../../ui/tooltip/TooltipWidgets";
import { uiSize } from "../../ui/tokens/designTokens";

/** Keep a fixed footprint even when no work is active. */
export function BackgroundWorkChip() {
  const counts = useContext(BackgroundWorkCountsContext);
  const slot = useRef<HTMLDivElement>(null);
  const metrics = [
    { label: "running", glyph: "◌", tone: "accent", count: counts?.running ?? 0 },
    { label: "attention", glyph: "!", tone: "warning", count: counts?.attention ?? 0 },
    { label: "failed", glyph: "✕", tone: "error", count: counts?.failed ?? 0 },
  ] as const;
  const total = metrics.reduce((sum, metric) => sum + metric.count, 0);
  return (
    <Box
      ref={slot}
      data-background-work-chip-slot
      sx={{ width: uiSize(142), flexShrink: 0, visibility: total ? "visible" : "hidden" }}
    >
      {total > 0 && (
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
                  {metrics
                    .filter((metric) => metric.count)
                    .map((metric) => (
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
