import { Bedtime, ErrorOutline, WarningAmberRounded } from "@mui/icons-material";
import { Box, Button, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { type ReactNode, useContext, useState } from "react";
import { prettifyCrashDetail } from "./crashDetail";
import type { Status } from "./protocol";
import { ComposerRecovery, PutBackButton } from "./PutBackButton";
import { submitPrompt, useStoreSelector } from "./store";
import { ErrorDetails } from "./TranscriptItems";
import {
  isRecoverableLiveTurnFailure,
  isRefusedInput,
  REFUSED_INPUT_HINT,
  TURN_CONTINUATION_PROMPT,
} from "./turnRecovery";

export function SessionStatusBar({
  sessionId,
  status,
  crashDetail,
  crashKey,
}: {
  sessionId: string;
  status: Status;
  crashDetail: string | null;
  /** The live crash's row: Back to Prompt restores what was sent before it. */
  crashKey: string | null;
}): React.JSX.Element | null {
  const recoveryEnabled = useContext(ComposerRecovery);
  const recoverableLiveWorker = useStoreSelector(
    (snapshot) =>
      snapshot.connected &&
      snapshot.sessionsSource === "live" &&
      snapshot.sessions.find((candidate) => candidate.id === sessionId)?.recoverable_live_worker ===
        true,
  );
  const [continuing, setContinuing] = useState(false);

  return (
    <SessionStatusBarView
      status={status}
      crashDetail={crashDetail}
      crashKey={crashKey}
      recoverableLiveWorker={recoverableLiveWorker}
      recoveryEnabled={recoveryEnabled}
      continuing={continuing}
      onContinue={(): void => {
        setContinuing(true);
        void submitPrompt(sessionId, TURN_CONTINUATION_PROMPT).finally(() =>
          setContinuing(false),
        );
      }}
      putBackAction={
        crashKey !== null ? (
          <PutBackButton sessionId={sessionId} failureKey={crashKey} primary />
        ) : null
      }
    />
  );
}

export interface SessionStatusBarViewProps {
  status: Status;
  crashDetail: string | null;
  crashKey: string | null;
  recoverableLiveWorker?: boolean;
  recoveryEnabled?: boolean;
  continuing?: boolean;
  onContinue?: () => void;
  putBackAction?: ReactNode;
}

/** Pure presentational status banner for interrupted, crashed, and asleep sessions. */
export function SessionStatusBarView({
  status,
  crashDetail,
  crashKey,
  recoverableLiveWorker = false,
  recoveryEnabled = true,
  continuing = false,
  onContinue,
  putBackAction,
}: SessionStatusBarViewProps): React.JSX.Element | null {
  let tone: "warning" | "error" | "neutral";
  let icon: React.JSX.Element;
  let text: string;
  if (status === "interrupted") {
    tone = "warning";
    icon = <WarningAmberRounded fontSize="small" />;
    text = "Last turn was interrupted before it finished — send a message to start a new one.";
  } else if (status === "crashed") {
    tone = "error";
    icon = <ErrorOutline fontSize="small" />;
    text = crashDetail
      ? prettifyCrashDetail(crashDetail)
      : "Agent stopped unexpectedly — send a message to restart it.";
  } else if (status === "exited") {
    tone = "neutral";
    icon = <Bedtime fontSize="small" />;
    text = "Asleep · Settings stay available. Sending wakes the agent.";
  } else {
    return null; // running / busy / starting → live
  }
  const recoverableLiveTurn =
    status === "crashed" && recoverableLiveWorker && isRecoverableLiveTurnFailure(crashDetail);
  return (
    <Stack
      role="status"
      direction="row"
      spacing={1}
      alignItems="center"
      sx={(theme) => {
        const main =
          tone === "error"
            ? theme.palette.error.main
            : tone === "warning"
              ? theme.palette.warning.main
              : theme.palette.text.disabled;
        return {
          flexShrink: 0,
          px: 1.5,
          py: 0.75,
          borderTop: 1,
          borderColor: alpha(main, 0.4),
          bgcolor: alpha(main, tone === "neutral" ? 0.08 : 0.14),
          color: tone === "neutral" ? theme.palette.text.secondary : main,
        };
      }}
    >
      <Box sx={{ display: "flex", flexShrink: 0 }}>{icon}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="caption" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
          {text}
        </Typography>
        {status === "crashed" && crashKey !== null && isRefusedInput(crashDetail) && (
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexWrap: "wrap" }}>
            <Typography variant="caption" component="div" sx={{ lineHeight: 1.3 }}>
              {REFUSED_INPUT_HINT}
            </Typography>
            {putBackAction}
          </Stack>
        )}
        {recoverableLiveTurn && (
          <Stack
            direction="row"
            spacing={0.75}
            alignItems="center"
            sx={{ mt: 0.25, flexWrap: "wrap" }}
          >
            <Typography variant="caption" component="div" sx={{ lineHeight: 1.3 }}>
              The session is still open where it stopped.
            </Typography>
            {recoveryEnabled && onContinue && (
              <Button
                size="small"
                variant="outlined"
                color="inherit"
                disabled={continuing}
                data-turn-failure-continue
                data-desktop-transcript-stop="action"
                onClick={onContinue}
                sx={{ minHeight: 28, py: 0.1, px: 1, flexShrink: 0, textTransform: "none" }}
              >
                {continuing ? "Continuing…" : "Continue"}
              </Button>
            )}
          </Stack>
        )}
        {status === "crashed" && crashDetail && crashDetail !== text && (
          <ErrorDetails detail={crashDetail} />
        )}
      </Box>
    </Stack>
  );
}

