// The product-owned confirmation for a widget decision (docs/widgets.md §8.1):
// it shows the exact message the Controller composed, which is exactly what
// the agent will receive as the person's next message. An agent `confirm`
// note is shown labelled as the agent's, never as product text.

import { useState } from "react";
import { Box } from "@mui/material";
import { Notice, Text, WidgetEvidence, UI_SPACE, UI_WEIGHT, uiSize } from "../ui";
import { ConfirmSheet } from "../Sheet";
import { requestInteraction, type InteractionRequest } from "./widgetInteractions";

export type ConfirmTarget = {
  sessionId: string;
  widgetId: string;
  request: InteractionRequest;
  message: string;
  messageSha256: string;
  agentNote?: string | undefined;
  destructive: boolean;
};

export default function WidgetConfirm({
  target,
  onClose,
}: {
  target: ConfirmTarget;
  onClose: (sent: boolean) => void;
}): React.JSX.Element {
  const [current, setCurrent] = useState(target);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const send = async (): Promise<void> => {
    setBusy(true);
    const reply = await requestInteraction(current.sessionId, current.widgetId, {
      ...current.request,
      message_sha256: current.messageSha256,
    });
    setBusy(false);
    if (reply.kind === "sent") {
      onClose(true);
    } else if (reply.kind === "changed") {
      setCurrent({ ...current, message: reply.message, messageSha256: reply.messageSha256 });
      setNotice("The widget changed. This is the message that would be sent now.");
    } else if (reply.kind === "refused") {
      setNotice(reply.message);
    }
  };
  return (
    <ConfirmSheet
      open
      onClose={(): void => onClose(false)}
      title="Send this reply?"
      confirm={{
        label: "Send",
        color: current.destructive ? "error" : "primary",
        busy,
        confirmProps: { "data-widget-confirm-send": "" },
        onConfirm: (): void => void send(),
      }}
    >
      <Box sx={{ display: "grid", gap: uiSize(UI_SPACE.sm) }} data-widget-confirm="">
        {current.agentNote ? (
          <Text role="caption" tone="secondary" as="div">
            <Text role="caption" weight={UI_WEIGHT.strong}>
              Note from the agent:{" "}
            </Text>
            {current.agentNote}
          </Text>
        ) : null}
        <Text role="caption" tone="secondary">
          The agent receives this as your message:
        </Text>
        <WidgetEvidence data-widget-confirm-message="">
          <Text role="body">{current.message}</Text>
        </WidgetEvidence>
        {notice ? (
          <Notice compact tone="warning">
            {notice}
          </Notice>
        ) : null}
      </Box>
    </ConfirmSheet>
  );
}
