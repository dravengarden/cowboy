// Confirmation of a guest `cowboy.send()` (docs/widget-html.md §8.4, §10):
// the text the app wrote, shown in full and marked as the app's, with its
// source line. Only a confirmed text crosses to the Controller, through the
// same outbox as phase A apps (widgets/apps/appMessages.ts), bound to the
// stored version it was written on (`html_app:<version>:<sha256>`).

import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Box, Stack, Typography } from "@mui/material";
import { ConfirmSheet } from "../../Sheet";
import { useServices } from "../../services/context";
import {
  appMessageProblem,
  type PendingAppMessage,
  prepareAppMessage,
  sendAppMessage,
} from "../apps/appMessages";

export interface HtmlSendConfirmViewProps {
  open: boolean;
  text: string;
  /** `HTML #w<n> v<k>`. */
  source: string;
  busy?: boolean | undefined;
  /** Why the last send did not go through. */
  notice?: string | null | undefined;
  onSend: () => void;
  onCancel: () => void;
  /** Render inline (scenes) instead of in a portal. */
  portal?: boolean | undefined;
}

/**
 * The text an HTML widget asked to send, before anything leaves the device.
 * @ux-role view
 * @ux-usage Over the transcript when a running HTML widget calls cowboy.send.
 * @ux-status experimental
 */
export function HtmlSendConfirmView({
  open,
  text,
  source,
  busy,
  notice,
  onSend,
  onCancel,
  portal = true,
}: HtmlSendConfirmViewProps): React.JSX.Element {
  return (
    <ConfirmSheet
      open={open}
      onClose={onCancel}
      title="Send what the app wrote?"
      portal={portal}
      confirm={{
        label: "Send",
        busy: busy === true,
        confirmProps: { "data-html-send": "" },
        onConfirm: onSend,
      }}
    >
      <Stack spacing={1} sx={{ minWidth: 0 }} data-html-send-confirm="">
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ fontWeight: 650, letterSpacing: "0.04em" }}
        >
          WRITTEN BY THE APP
        </Typography>
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 1.25,
            maxHeight: 180,
            overflow: "auto",
            borderRadius: 1,
            border: 1,
            borderColor: "warning.main",
            bgcolor: "action.hover",
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: "0.8rem",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {text}
        </Box>
        <Typography variant="caption" color="text.secondary">
          {`From ${source}. Sending posts it as your prompt; at most 3 sends per 30 s.`}
        </Typography>
        {notice ? <Alert severity="warning">{notice}</Alert> : null}
      </Stack>
    </ConfirmSheet>
  );
}

/** The page's confirmation of the stage's pending guest send. */
export function HtmlSendConfirmHost(): React.JSX.Element | null {
  const stage = useServices().htmlApps.stage;
  const snapshot = useSyncExternalStore(stage.subscribe, stage.getSnapshot);
  const [pending, setPending] = useState<PendingAppMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const text = snapshot.pendingSend;
  const target = snapshot.target;
  useEffect(() => {
    setPending(null);
    setNotice(null);
    if (text === null || !target) return undefined;
    const problem = appMessageProblem(text);
    if (problem) {
      setNotice(problem);
      return undefined;
    }
    let current = true;
    void prepareAppMessage(
      {
        sessionId: target.sessionId,
        widgetId: target.widgetId,
        nodeId: target.nodeId,
        code: `${target.version}:${target.sha256}`,
        kind: "html_app",
      },
      text,
    ).then((prepared) => {
      if (current) setPending(prepared);
    });
    return () => {
      current = false;
    };
  }, [text, target]);
  if (text === null || !target) return null;
  const close = (): void => {
    if (!busy) stage.settleSend();
  };
  const send = async (): Promise<void> => {
    if (!pending) return;
    setBusy(true);
    const reply = await sendAppMessage(pending);
    setBusy(false);
    if (reply.kind === "sent") stage.settleSend();
    else setNotice(reply.message);
  };
  return (
    <HtmlSendConfirmView
      open
      text={text}
      source={`HTML ${target.handle ? `#${target.handle} ` : ""}v${target.version}`}
      busy={busy || (!pending && !notice)}
      notice={notice}
      onSend={() => void send()}
      onCancel={close}
    />
  );
}
