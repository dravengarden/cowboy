// The lazy chunk's entry: binds the controller to the pure workspace view.
import { Box } from "@mui/material";
import type { EvalsViewState } from "./deepLink";
import { EvalsWorkspace } from "./EvalsWorkspace";
import { useEvalsWorkspace } from "./useEvalsWorkspace";
import { uiSize } from "../ui/tokens/designTokens";

export default function EvalsWorkspaceHost({
  compact = false,
  initial,
}: {
  compact?: boolean;
  initial?: EvalsViewState;
}) {
  const controller = useEvalsWorkspace(initial);
  return compact ? (
    <EvalsWorkspace controller={controller} compact />
  ) : (
    <Box
      data-evals-desktop
      sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "auto", px: uiSize(20), py: uiSize(16) }}
    >
      <Box sx={{ maxWidth: uiSize(1280), mx: "auto" }}>
        <EvalsWorkspace controller={controller} />
      </Box>
    </Box>
  );
}
