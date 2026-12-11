import { Box } from "@mui/material";
import { type ReactNode, useEffect, useRef } from "react";
import { Action, Overlay, Text, uiSize } from "../../ui";
import { DesktopDecisionModalHost as PromptModalRoot } from "../DesktopDecisionModalHost";
import {
  SessionActionPhaseNotice,
  sessionActionCanDismiss,
  sessionActionStatusDetail,
} from "../../SessionActionPhaseNotice";
import type { SessionActionProgress } from "../../useSessionActionProgress";
export { DesktopDecisionModalHost as PromptModalRoot } from "../DesktopDecisionModalHost";
import { usePromptConfirmKeys, type RepeatConfirm } from "./usePromptConfirmKeys";

export interface PromptConfirmation {
  title: string;
  summary?: string | undefined;
  stops?: readonly string[] | undefined;
  lost?: readonly string[] | undefined;
  keeps?: readonly string[] | undefined;
  detail?: ReactNode;
  label: string;
  repeat?: RepeatConfirm | undefined;
  danger?: boolean | undefined;
  disabledReason?: string | undefined;
  focusPrimary?: boolean | undefined;
  onConfirm: () => void;
  sessionProgress?: SessionActionProgress | undefined;
  pendingLabel?: string | undefined;
  onCancel: () => void;
  alternative?:
    | { label: string; run: () => void; shortcut: string; disabledReason?: string | undefined }
    | undefined;
}

/** One close affordance, no duplicate Cancel or Enter hints. Use a viewport
 * portal: the Prompt pane may be clipped, narrow or underneath another tile. */
export function PromptConfirmModal(props: PromptConfirmation): React.JSX.Element {
  const primary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!props.focusPrimary) return;
    // The portal and Modal's own autofocus mount after the parent effect.
    const frame = requestAnimationFrame(() => primary.current?.querySelector("button")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [props.focusPrimary]);
  const phase = props.sessionProgress?.phase ?? null;
  const pending = phase !== null;
  const dismiss = props.sessionProgress?.dismiss ?? props.onCancel;
  const confirm = () => {
    if (!props.disabledReason && !pending) props.onConfirm();
  };
  const keys = usePromptConfirmKeys({
    ...props,
    repeat: pending ? undefined : props.repeat,
    alternative: pending ? undefined : props.alternative,
    onConfirm: confirm,
    onCancel: dismiss,
  });
  return (
    <PromptModalRoot onDismiss={dismiss} nodeRef={keys}>
      <Overlay
        intent="confirm"
        title={props.title}
        onClose={dismiss}
        closeDisabled={!sessionActionCanDismiss(phase)}
        statusDetail={sessionActionStatusDetail(phase)}
        shortcuts={
          !pending && props.repeat ? [{ keys: props.repeat.label, label: "Again to confirm" }] : []
        }
        footer={
          <>
            {props.alternative && (
              <Box title={props.alternative.disabledReason}>
                <Action
                  disabled={pending || Boolean(props.alternative.disabledReason)}
                  variant="secondary"
                  shortcut={props.alternative.shortcut}
                  onClick={props.alternative.run}
                >
                  {props.alternative.label}
                </Action>
              </Box>
            )}
            <Box title={props.disabledReason} ref={primary}>
              <Action
                disabled={Boolean(props.disabledReason)}
                pending={pending}
                variant={props.danger ? "danger" : "primary"}
                shortcut="⌘↵"
                onClick={confirm}
              >
                {pending ? (props.pendingLabel ?? props.label) : props.label}
              </Action>
            </Box>
          </>
        }
      >
        <Box data-ui-interrupt-confirm sx={{ display: "grid", gap: uiSize(10), minWidth: 0 }}>
          {props.summary && <Text role="body">{props.summary}</Text>}
          {props.detail}
          <ConsequenceSection title="Stops" items={props.stops} />
          <ConsequenceSection title="Lost" items={props.lost} />
          <ConsequenceSection title="Kept" items={props.keeps} />
          {props.sessionProgress && <SessionActionPhaseNotice phase={phase} />}
        </Box>
      </Overlay>
    </PromptModalRoot>
  );
}

function ConsequenceSection({
  title,
  items,
}: {
  title: string;
  items?: readonly string[] | undefined;
}) {
  if (!items?.length) return null;
  return (
    <Box data-ui-confirm-section={title.toLowerCase()} sx={{ display: "grid", gap: uiSize(4) }}>
      <Text role="overline" tone="muted">
        {title}
      </Text>
      {items.map((item) => (
        <Text key={item} role="caption">
          {item}
        </Text>
      ))}
    </Box>
  );
}
