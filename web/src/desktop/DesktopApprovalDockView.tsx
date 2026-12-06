import { cssTint, paletteToneVar } from "../ui/themes/variables";
import { Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { desktopSize } from "../surface/desktopSize";
import {
  type DesktopApprovalChoice,
  DesktopApprovalCommands,
  DesktopApprovalKeycap,
} from "./DesktopApprovalCommands";

type Tone = "warning" | "primary";

export interface DesktopApprovalDockChoice extends DesktopApprovalChoice {
  id: string;
  /** A refusal is outlined in the error colour, never the primary fill. */
  reject: boolean;
  primary: boolean;
  /** An incomplete form's Submit stays visible but cannot answer yet. */
  disabled?: boolean;
}

export function DesktopApprovalDockView({
  kind,
  sessionId,
  approvalTarget,
  approvalRequest,
  region,
  promptKey,
  tone,
  icon,
  title,
  detail,
  choices,
  busyId,
  notice,
  noticeTone,
  children,
}: {
  kind: "permission" | "call";
  sessionId: string;
  approvalTarget: string;
  approvalRequest: string;
  region?: string | undefined;
  promptKey: string;
  tone: Tone;
  icon: ReactNode;
  title: string;
  detail: string | null;
  choices: readonly DesktopApprovalDockChoice[];
  /** The choice whose answer is in flight; every choice waits on it. */
  busyId: string | null;
  notice: string | null;
  noticeTone: "error" | "warning";
  children: ReactNode;
}): React.JSX.Element {
  const busy = busyId !== null;
  return (
    <Box
      role="group"
      aria-label={title}
      data-desktop-approval-dock={kind}
      data-approval-session={sessionId}
      data-approval-target={approvalTarget}
      data-approval-request={approvalRequest}
      data-desktop-region={region}
      tabIndex={region ? -1 : undefined}
      sx={(theme) => ({
        outline: "none",
        "&:focus-within": { borderColor: theme.palette.primary.main },
        flexShrink: 0,
        minWidth: 0,
        px: 1.5,
        py: 1,
        display: "flex",
        flexDirection: "column",
        gap: 0.75,
        borderTop: 1,
        borderColor: cssTint(paletteToneVar(tone), 0.45),
        bgcolor: cssTint(paletteToneVar(tone), theme.palette.mode === "dark" ? 0.12 : 0.07),
      })}
    >
      <DesktopApprovalCommands choices={choices} available={!busy} promptKey={promptKey} />
      <Stack
        direction="row"
        alignItems="center"
        spacing={0.75}
        sx={{ color: `${tone}.main`, minWidth: 0 }}
      >
        {icon}
        <Typography variant="caption" noWrap sx={{ fontWeight: 700, lineHeight: 1.2, minWidth: 0 }}>
          {title}
        </Typography>
        {detail && (
          <Typography
            variant="caption"
            noWrap
            data-desktop-approval-waiting
            sx={{ color: "text.secondary", lineHeight: 1.2, flexShrink: 0 }}
          >
            {detail}
          </Typography>
        )}
      </Stack>
      <Box sx={{ minWidth: 0 }}>{children}</Box>
      <Stack
        direction="row"
        alignItems="center"
        useFlexGap
        sx={{ flexWrap: "wrap", gap: 0.75, minWidth: 0 }}
      >
        {choices.map((choice, index) => (
          <Button
            key={choice.id}
            size="small"
            disableElevation
            disabled={busy || choice.disabled === true}
            variant={choice.primary ? "contained" : "outlined"}
            color={choice.reject ? "error" : "primary"}
            data-desktop-approval-choice={String(index + 1)}
            onClick={choice.run}
            sx={{
              gap: 0.75,
              minHeight: desktopSize(28),
              py: 0.25,
              px: 1.25,
              textTransform: "none",
              fontWeight: 600,
              lineHeight: 1.3,
              textAlign: "left",
            }}
          >
            {busyId === choice.id && (
              <CircularProgress size={desktopSize(12)} thickness={5} color="inherit" />
            )}
            {choice.label}
            <DesktopApprovalKeycap
              index={index}
              available={!busy && choice.disabled !== true}
              onPrimary={choice.primary}
            />
          </Button>
        ))}
        {notice && (
          <Typography
            role="alert"
            variant="caption"
            sx={{ color: `${noticeTone}.main`, minWidth: 0 }}
          >
            {notice}
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
