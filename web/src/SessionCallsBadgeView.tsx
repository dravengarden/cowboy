import { cssTint, tokenVar } from "./ui/themes/variables";
import { UI_TYPE } from "./ui/tokens/designTokens";
import { Box, CircularProgress, Tooltip } from "@mui/material";


export function SessionCallsBadgeView({ running }: { running: number }): React.JSX.Element | null {
  if (running === 0) return null;
  const label = `${running} managed call${running === 1 ? "" : "s"}`;
  return (
    <Tooltip title={`${label} running · open the session and press ␣G to watch`} enterDelay={400}>
      <Box
        component="span"
        role="status"
        aria-label={`${label} running`}
        data-session-calls={running}
        sx={(theme) => ({
          display: "inline-flex",
          alignItems: "center",
          gap: "0.35em",
          flexShrink: 0,
          height: "1.5em",
          px: "0.45em",
          // Same geometry as the outlined chips beside it; no visible edge.
          border: "1px solid transparent",
          borderRadius: 999,
          fontSize: UI_TYPE.xs,
          fontWeight: 600,
          lineHeight: 1,
          color: "primary.main",
          bgcolor: cssTint(tokenVar("accent.solid"), theme.palette.mode === "dark" ? 0.22 : 0.12),
        })}
      >
        <CircularProgress size="0.8em" thickness={6} color="inherit" />
        {running}
      </Box>
    </Tooltip>
  );
}

/** A session waiting on Agents it called: a compact live pill (spinner and
 * count) beside the title, in the same tinted style as the Calls chips. */
