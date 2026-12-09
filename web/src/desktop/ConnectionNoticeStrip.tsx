import { Refresh } from "@mui/icons-material";
import { Box } from "@mui/material";
import type { ShellConnectionNotice } from "./shell/resilienceModel";
import { desktopShortcutCaps } from "./commands/DesktopKeycap";
import { StatusDiagnosticWidget, StatusGlyph, uiSize } from "../ui";
import { ToastStack, ToastSurface } from "../ui/toast";
import { TOAST_MAX_WIDTH } from "../ui/toast/toastPlacement";

/** Persistent outage notifications share the viewport stack with updates
 * and transient notices. The existing sync controller owns their lifetime. */
export function ConnectionNoticeStrip({
  notice,
  onRetry,
  fenced = false,
}: {
  notice: ShellConnectionNotice;
  fenced?: boolean;
  onRetry: () => void;
}): React.JSX.Element {
  const countdownPrefix = notice.countdown ? `${notice.countdown} · ` : "";
  const syncDetail =
    countdownPrefix && notice.meta?.startsWith(countdownPrefix)
      ? notice.meta.slice(countdownPrefix.length)
      : notice.meta;
  const act = fenced ? () => globalThis.location.reload() : onRetry;
  return (
    <ToastStack>
      <ToastSurface
        variant={notice.tone}
        title={notice.title}
        detail={
          <Box
            component="span"
            data-desktop-connection-detail
            sx={{
              display: "block",
              whiteSpace: "nowrap",
              fontVariantNumeric: "tabular-nums",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {notice.detail}
          </Box>
        }
        icon={<StatusGlyph status={notice.glyph} size="md" label={notice.title} />}
        role="status"
        persistent
        sx={{
          width: `min(${uiSize(360)}, ${TOAST_MAX_WIDTH})`,
          "& [data-ui-toast-title]": {
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          },
        }}
        attributes={{ "data-desktop-connection-notice": notice.tone }}
        tooltip={
          <StatusDiagnosticWidget
            title={notice.title}
            tone={notice.tone}
            node="Matrix server"
            reason={notice.hint}
            timing={notice.detail}
            rows={syncDetail != null ? [{ label: "Sync", value: syncDetail }] : []}
          />
        }
        actions={
          notice.canRetry || fenced
            ? [
                {
                  label: fenced ? "Reload" : "Retry",
                  ariaLabel: fenced ? "Reload" : "Retry now",
                  icon: <Refresh />,
                  shortcut: fenced ? desktopShortcutCaps("Mod+R")[0] : "␣.",
                  onClick: act,
                  attributes: { "data-desktop-sync-retry": fenced ? undefined : true },
                },
              ]
            : undefined
        }
      />
    </ToastStack>
  );
}
