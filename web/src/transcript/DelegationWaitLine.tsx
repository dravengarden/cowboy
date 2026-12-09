import { Box } from "@mui/material";
import { useRef } from "react";
import { BackgroundTasksBarView } from "../BackgroundTasksBar";
import type { BackgroundTasks } from "../useBackgroundTasks";
import { openDelegatedTask, useDelegatedInputs } from "../delegation/useDelegatedInputs";
import { useInputFocusFragment } from "../delegation/useInputFocusFragment";
import { DelegatedInputRows } from "./DelegatedInputRows";
import { requestPickSession } from "../sessionPickRequest";

/** Transcript tail: reuse the presentation's live task snapshot (no second poll). */
export function BackgroundWorkDock({
  sessionId,
  background,
  desktop,
}: {
  sessionId: string;
  background: BackgroundTasks;
  desktop: boolean;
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
  return (
    <BackgroundTasksBarView
      sessionId={sessionId}
      desktop={desktop}
      tasks={background.tasks}
      transcriptItems={background.items}
      backgroundActivity={background.backgroundActivity}
      containerRef={container}
      hasInputs={inputs.length > 0}
      onSelectSession={desktop ? openDelegatedTask : requestPickSession}
      renderInputs={(item) =>
        item.open.kind === "session"
          ? rows(
              inputs.filter(
                (entry) => item.open.kind === "session" && entry.input.child === item.open.id,
              ),
            )
          : null
      }
      renderRemainingInputs={(shown) =>
        rows(
          inputs.filter(
            (entry) =>
              !shown.some(
                (item) => item.open.kind === "session" && item.open.id === entry.input.child,
              ),
          ),
        )
      }
    />
  );
}
