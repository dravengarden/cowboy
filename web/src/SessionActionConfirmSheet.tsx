import { Box, Button } from "@mui/material";
import { type ReactNode, useRef } from "react";
import { DesktopDecisionModalHost } from "./desktop/DesktopDecisionModalHost";
import { useConfirmEnter } from "./Kbd";
import {
  SessionActionPhaseNotice,
  sessionActionCanDismiss,
  sessionActionStatusDetail,
} from "./SessionActionPhaseNotice";
import { ConfirmSheet, useConfirmSheetSurface } from "./Sheet";
import { Action, LoadingMark, Overlay } from "./ui";
import type { SessionActionPhase } from "./useSessionActionProgress";

interface SessionActionConfirmSheetProps {
  open: boolean;
  title: string;
  label: string;
  pendingLabel: string;
  phase: SessionActionPhase | null;
  onClose: () => void;
  onConfirm?: (() => void) | undefined;
  disabled?: boolean | undefined;
  confirmProps?: Record<`data-${string}`, string> | undefined;
  portal?: boolean | undefined;
  children?: ReactNode;
}

/** One decision surface from review through service acknowledgement. Desktop
 *  uses the same compact cockpit as Prompt confirmations; touch keeps the
 *  regular decision card and its safe-area action shelf. */
export function SessionActionConfirmSheet({
  open,
  title,
  label,
  pendingLabel,
  phase,
  onClose,
  onConfirm,
  disabled,
  confirmProps,
  portal = true,
  children,
}: SessionActionConfirmSheetProps) {
  const mobile = useConfirmSheetSurface();
  const content = useRef<HTMLDivElement>(null);
  const pending = phase !== null;
  const canDismiss = sessionActionCanDismiss(phase);
  const canConfirm = !pending && !disabled && onConfirm !== undefined;
  const confirm = (): void => {
    if (canConfirm) onConfirm?.();
  };
  // Keep owning Enter while busy. A held/repeated or bare Enter must not
  // activate the request again or reach a covered confirmation.
  useConfirmEnter(open, confirm, { owner: content });
  if (!open) return null;
  const body = (
    <Box ref={content}>
      {children}
      <SessionActionPhaseNotice phase={phase} />
    </Box>
  );
  if (mobile) {
    return (
      <ConfirmSheet
        open
        title={title}
        onClose={onClose}
        portal={portal}
        dismissal={canDismiss ? "immediate" : "blocked"}
        actions={
          <>
            <Button
              color="inherit"
              disabled={!canDismiss}
              onClick={onClose}
              sx={{ textTransform: "none" }}
            >
              Cancel
            </Button>
            <Button
              {...confirmProps}
              data-session-action-primary=""
              variant="contained"
              color="error"
              disabled={!canConfirm}
              aria-busy={pending || undefined}
              startIcon={pending ? <LoadingMark decorative size="sm" /> : undefined}
              onClick={confirm}
              sx={{ textTransform: "none" }}
            >
              {pending ? pendingLabel : label}
            </Button>
          </>
        }
      >
        {body}
      </ConfirmSheet>
    );
  }
  return (
    <DesktopDecisionModalHost onDismiss={onClose} closeOnEscape navigateControls>
      <Overlay
        intent="confirm"
        title={title}
        onClose={onClose}
        closeDisabled={!canDismiss}
        statusDetail={sessionActionStatusDetail(phase)}
        shortcuts={
          phase === null
            ? [
                { keys: "J/K", label: "Row" },
                { keys: "H/L", label: "Across" },
              ]
            : []
        }
        footer={
          <Action
            dataAttributes={{ ...confirmProps, "data-session-action-primary": "" }}
            variant="danger"
            pending={pending}
            disabled={Boolean(disabled)}
            shortcut={onConfirm ? "⌘↵" : undefined}
            onClick={confirm}
          >
            {pending ? pendingLabel : label}
          </Action>
        }
      >
        {body}
      </Overlay>
    </DesktopDecisionModalHost>
  );
}
