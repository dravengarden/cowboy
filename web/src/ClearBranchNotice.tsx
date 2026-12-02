import { Typography } from "@mui/material";
import { useClearBranchState } from "./useTranscriptAuxStore";

/** Discloses how Clear interacts with existing child branches and inherited
 *  ancestor history. Uses only live store metadata (zero extra fetches). */
export function ClearBranchNotice({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const { childCount, isChild } = useClearBranchState(sessionId);

  if (childCount === 0 && !isChild) return null;
  return (
    <Typography
      variant="caption"
      color="text.secondary"
      data-clear-branch-notice
      sx={{ display: "block", mt: 1 }}
    >
      {childCount > 0 &&
        `Existing ${childCount === 1 ? "fork or continuation" : `${childCount} forks/continuations`} will keep their inherited copy of this conversation.`}
      {childCount > 0 && isChild ? " " : ""}
      {isChild && "Clearing also detaches the inherited conversation shown above this session."}
    </Typography>
  );
}
