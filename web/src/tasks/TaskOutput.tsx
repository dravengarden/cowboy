import { desktopSize } from "../surface/desktopSize";
import { Box, CircularProgress, Typography } from "@mui/material";
import { useTaskOutput } from "./useTaskOutput";

export function TaskOutput({sessionId, taskId, active}: {
  sessionId: string; taskId: string; active: boolean;
}): React.JSX.Element {
  const output = useTaskOutput(sessionId, taskId, active);
  if (output.error) return <Typography color="warning.main">{output.error}</Typography>;
  if (!output.loaded) return <CircularProgress size={desktopSize(16)} aria-label="Loading output" />;
  if (!output.text) return <Typography color="text.secondary">No output yet</Typography>;
  return <Box component="pre" sx={{m: 0, fontFamily: "monospace", whiteSpace: "pre-wrap", overflowWrap: "anywhere"}}>{output.text}</Box>;
}
