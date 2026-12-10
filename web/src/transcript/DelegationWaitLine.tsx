import { Box } from "@mui/material";
import { useRef } from "react";
import { openDelegatedTask, useDelegatedInputs } from "../delegation/useDelegatedInputs";
import { useInputFocusFragment } from "../delegation/useInputFocusFragment";
import { DelegatedInputRows } from "./DelegatedInputRows";

/** Pending delegated answers retain their independent transcript controls. */
export function DelegationWaitLine({
  sessionId,
}: {
  sessionId: string;
}): React.JSX.Element | null {
  const inputs = useDelegatedInputs(sessionId);
  const container = useRef<HTMLDivElement>(null);
  const focusedKey = useInputFocusFragment(sessionId, inputs, container);
  const rows = (entries: typeof inputs): React.ReactNode =>
    entries.length ? (
      <Box sx={{ maxWidth: 720, pb: 1 }}>
        <DelegatedInputRows
          inputs={entries}
          focusedKey={focusedKey}
          onOpenTask={openDelegatedTask}
        />
      </Box>
    ) : null;
  return inputs.length ? <Box ref={container} data-delegated-input-container>{rows(inputs)}</Box> : null;
}
