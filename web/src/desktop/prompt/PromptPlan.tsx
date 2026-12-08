import { Box } from "@mui/material";
import { VerticalSplitOutlined } from "@mui/icons-material";
import type { PlanEntry } from "../../protocol";
import { ChromeAction, StatusGlyph, Text, uiFocusItemSx, uiFocusControlChromeSx, uiSize } from "../../ui";
import { dispatchStageLeader } from "../commands/desktopKeyOwnership";
import { useDesktopCommandActions } from "../commands/DesktopCommandProvider";
import { DESKTOP_WORKSPACE_KEYS, desktopLeaderLabel } from "../commands/workspaceShortcuts";

export function PromptPlan({
  entries,
  dismiss,
}: {
  entries: readonly PlanEntry[];
  dismiss: () => void;
}) {
  const { execute } = useDesktopCommandActions();
  return (
    <Box data-ui-plan-list sx={{ display: "grid", gap: uiSize(3), p: uiSize(8), minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Text role="overline" tone="muted">
          Current plan
        </Text>
        <ChromeAction
          label="Open Plan as work-pane tab"
          icon={<VerticalSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
          shortcut={desktopLeaderLabel(DESKTOP_WORKSPACE_KEYS.panePlan)}
          onClick={() => {
            if (!dispatchStageLeader("wo")) execute("stage.wo", { anyScope: true });
          }}
        />
      </Box>
      {entries.map((entry, index) => (
        <Box
          key={index}
          data-desktop-item={`plan:${index}`}
          tabIndex={0}
          sx={{
            display: "flex",
            gap: uiSize(6),
            alignItems: "flex-start",
            minHeight: uiSize(24),
            ...uiFocusItemSx(true, false),
            "&:focus-visible": uiFocusItemSx(true),
          }}
        >
          <StatusGlyph
            status={
              entry.status === "completed"
                ? "done"
                : entry.status === "in_progress"
                  ? "running"
                  : "waiting"
            }
          />
          <Text
            role="body"
            tone={entry.status === "completed" ? "muted" : "primary"}
            sx={{ textDecoration: entry.status === "completed" ? "line-through" : "none" }}
          >
            {entry.content}
          </Text>
        </Box>
      ))}
      {/* Dismiss is a view preference, not cancellation of the agent's plan. */}
      <Box sx={{ justifySelf: "end" }}>
        <Box
          component="button"
          type="button"
          onClick={dismiss}
          sx={{
            font: "inherit",
            color: "inherit",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            ...uiFocusControlChromeSx(),
          }}
        >
          Dismiss plan
        </Box>
      </Box>
    </Box>
  );
}
