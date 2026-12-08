import CheckIcon from "@mui/icons-material/Check";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import { Refresh } from "@mui/icons-material";
import { Box, Stack } from "@mui/material";
import type { ConnectionNotice } from "./connectionNotice";
import { desktopShortcutCaps } from "./commands/DesktopKeycap";
import { HintTooltip } from "../HintTooltip";
import {
  ChromeAction,
  StatusDiagnosticWidget,
  Text,
  UI_ICON,
  UI_RADIUS,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "../ui";

/** Floating persistent-outage surface. Its host, not the Prompt or transcript
 * layout, owns placement. The status stays read-only; only Retry/Reload is
 * an action. */
export function ConnectionNoticeStrip({
  notice,
  onRetry,
  fenced = false,
}: {
  notice: Omit<ConnectionNotice, "tone"> & { tone: ConnectionNotice["tone"] | "error" };
  fenced?: boolean;
  onRetry: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const tone = tokens.tones[notice.tone];
  const countdownPrefix = notice.countdown ? `${notice.countdown} · ` : "";
  const syncDetail =
    countdownPrefix && notice.meta?.startsWith(countdownPrefix)
      ? notice.meta.slice(countdownPrefix.length)
      : notice.meta;
  const act = fenced ? () => globalThis.location.reload() : onRetry;
  return (
    <Stack
      role="status"
      aria-live="polite"
      data-desktop-connection-notice={notice.tone}
      direction="row"
      alignItems="center"
      gap={uiSize(6)}
      sx={{
        minWidth: 0,
        width: "fit-content",
        maxWidth: "100%",
        mx: "auto",
        height: uiSize(32),
        px: uiSize(8),
        boxSizing: "border-box",
        borderRadius: `${UI_RADIUS.control}px`,
        bgcolor: tokens.surface.elevated,
        border: `1px solid ${tone.border}`,
        boxShadow: tokens.shadow.overlay,
        pointerEvents: "auto",
      }}
    >
      <HintTooltip
        title={notice.title}
        density="card"
        widget={
          <StatusDiagnosticWidget
            title={notice.title}
            tone={notice.tone}
            node="Matrix server"
            reason={notice.hint}
            timing={notice.countdown}
            rows={syncDetail != null ? [{ label: "Sync", value: syncDetail }] : []}
          />
        }
      >
        <Stack
          direction="row"
          alignItems="center"
          gap={uiSize(5)}
          sx={{ minWidth: 0, overflow: "hidden" }}
        >
          {notice.tone === "success" ? (
            <CheckIcon sx={{ fontSize: UI_ICON.md, color: tone.fg, flexShrink: 0 }} />
          ) : (
            <CloudOffOutlinedIcon sx={{ fontSize: UI_ICON.md, color: tone.fg, flexShrink: 0 }} />
          )}
          <Text role="caption" truncate weight={UI_WEIGHT.strong} sx={{ color: tone.fg }}>
            {notice.title}
          </Text>
          {notice.countdown !== null && (
            <Text role="caption" tone="muted" truncate sx={{ flexShrink: 1000, minWidth: 0 }}>
              {notice.countdown}
            </Text>
          )}
        </Stack>
      </HintTooltip>
      {(notice.canRetry || fenced) && (
        <Box
          sx={{ display: "inline-flex", flexShrink: 0 }}
          data-desktop-sync-retry={fenced ? undefined : true}
          onClick={(event) => {
            // Programmatic retry dispatch uses this existing marker; the
            // ChromeAction itself owns all pointer and keyboard activation.
            if (event.target === event.currentTarget) act();
          }}
        >
          <ChromeAction
            icon={<Refresh />}
            label={fenced ? "Reload" : "Retry now"}
            text={fenced ? "Reload" : "Retry"}
            shortcut={fenced ? (desktopShortcutCaps("Mod+R")[0] ?? "⌘R") : "␣."}
            onClick={act}
          />
        </Box>
      )}
    </Stack>
  );
}
