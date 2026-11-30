// Confirmation of a guest `cowboy.send()` (docs/widget-html.md §8.4, §10):
// the text the app wrote is shown in full, marked as the app's, with its
// source line. Web clients use the real ConfirmSheet; the iOS app shows a
// native inset sheet, emulated here because the Web is underneath it.

import { Box, Button, Paper, Stack, Typography } from "@mui/material";
import { ConfirmSheet } from "cowboy-web/components";

export interface HtmlSendConfirmProps {
  open: boolean;
  text: string;
  /** `HTML #w<n> v<k>`. */
  source: string;
  native: boolean;
  onSend: () => void;
  onCancel: () => void;
}

function Written({ text, source }: { text: string; source: string }) {
  return (
    <Stack spacing={1} sx={{ minWidth: 0 }}>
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
    </Stack>
  );
}

export function HtmlSendConfirm({
  open,
  text,
  source,
  native,
  onSend,
  onCancel,
}: HtmlSendConfirmProps): React.JSX.Element | null {
  if (native) {
    if (!open) return null;
    return (
      <Box sx={{ position: "absolute", inset: 0, zIndex: 6 }}>
        <Box
          onClick={onCancel}
          sx={{ position: "absolute", inset: 0, bgcolor: "action.disabledBackground" }}
        />
        <Paper
          role="alertdialog"
          aria-modal="true"
          aria-label="Send what the app wrote?"
          data-ux-new="HtmlSendConfirm"
          elevation={12}
          sx={{
            position: "absolute",
            left: 8,
            right: 8,
            bottom: "calc(var(--ux-safe-area-inset-bottom, 0px) + 8px)",
            borderRadius: 4,
            p: 2,
            display: "grid",
            gap: 1.5,
          }}
        >
          <Box
            sx={{
              justifySelf: "center",
              width: 36,
              height: 5,
              borderRadius: 3,
              bgcolor: "divider",
              mt: -1,
            }}
          />
          <Typography variant="subtitle1" sx={{ fontWeight: 650 }}>
            Send what the app wrote?
          </Typography>
          <Written text={text} source={source} />
          <Stack spacing={1}>
            <Button
              variant="contained"
              disableElevation
              onClick={onSend}
              sx={{ minHeight: 46, textTransform: "none", fontSize: 17 }}
            >
              Send
            </Button>
            <Button
              color="inherit"
              onClick={onCancel}
              sx={{ minHeight: 46, textTransform: "none", fontSize: 17 }}
            >
              Cancel
            </Button>
          </Stack>
        </Paper>
      </Box>
    );
  }
  return (
    <ConfirmSheet
      open={open}
      onClose={onCancel}
      title="Send what the app wrote?"
      portal={false}
      confirm={{ label: "Send", onConfirm: onSend }}
    >
      <Box data-ux-new="HtmlSendConfirm">
        <Written text={text} source={source} />
      </Box>
    </ConfirmSheet>
  );
}
