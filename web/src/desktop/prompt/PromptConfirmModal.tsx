import { Box, Modal } from "@mui/material";
import type { ReactNode } from "react";
import { Action, KeyScope, ModalLayer, Overlay, Text, uiSize } from "../../ui";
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
  onConfirm: () => void;
  onCancel: () => void;
  alternative?: { label: string; run: () => void; shortcut: string } | undefined;
}

/** One close affordance, no duplicate Cancel or Enter hints. Use a viewport
 * portal: the Prompt pane may be clipped, narrow or underneath another tile. */
export function PromptConfirmModal(props: PromptConfirmation): React.JSX.Element {
  const keys = usePromptConfirmKeys(props);
  return (
    <PromptModalRoot onDismiss={props.onCancel} nodeRef={keys}>
      <Overlay
        intent="confirm"
        title={props.title}
        onClose={props.onCancel}
        shortcuts={props.repeat ? [{ keys: props.repeat.label, label: "Again to confirm" }] : []}
        footer={
          <>
            {props.alternative && (
              <Action
                variant="secondary"
                shortcut={props.alternative.shortcut}
                onClick={props.alternative.run}
              >
                {props.alternative.label}
              </Action>
            )}
            <Action
              variant={props.danger ? "danger" : "primary"}
              shortcut="⌘↵"
              onClick={props.onConfirm}
            >
              {props.label}
            </Action>
          </>
        }
      >
        <Box data-ui-interrupt-confirm sx={{ display: "grid", gap: uiSize(10), minWidth: 0 }}>
          {props.summary && <Text role="body">{props.summary}</Text>}
          {props.detail}
          <ConsequenceSection title="Stops" items={props.stops} />
          <ConsequenceSection title="Lost" items={props.lost} />
          <ConsequenceSection title="Kept" items={props.keeps} />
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

/** MUI supplies focus containment/restoration and the portal, ModalLayer
 * supplies v4 centering, layering and exclusive ownership. The invisible
 * dialog paper is a viewport host, not another card or close action. */
export function PromptModalRoot({
  children,
  nodeRef,
  onDismiss,
}: {
  children: ReactNode;
  nodeRef: React.RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
}): React.JSX.Element {
  return (
    <Modal open hideBackdrop disableEscapeKeyDown>
      <Box
        ref={nodeRef}
        tabIndex={-1}
        sx={{ position: "relative", height: "100%", outline: "none" }}
      >
        <KeyScope focused>
          <ModalLayer onDismiss={onDismiss}>{children}</ModalLayer>
        </KeyScope>
      </Box>
    </Modal>
  );
}
