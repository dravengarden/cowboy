import CheckIcon from "@mui/icons-material/Check";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import { Refresh } from "@mui/icons-material";
import type { ConnectionNotice } from "./connectionNotice";
import { desktopShortcutCaps } from "./commands/DesktopKeycap";
import { StatusDiagnosticWidget } from "../ui";
import { ToastStack, ToastSurface } from "../ui/toast";

/** Persistent outage notifications share the viewport stack with updates
 * and transient notices. The existing sync controller owns their lifetime. */
export function ConnectionNoticeStrip({
  notice,
  onRetry,
  fenced = false,
}: {
  notice: Omit<ConnectionNotice, "tone"> & { tone: ConnectionNotice["tone"] | "error" };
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
        detail={notice.countdown ?? notice.hint ?? undefined}
        icon={notice.tone === "success" ? <CheckIcon /> : <CloudOffOutlinedIcon />}
        role="status"
        persistent
        attributes={{ "data-desktop-connection-notice": notice.tone }}
        tooltip={
          <StatusDiagnosticWidget
            title={notice.title}
            tone={notice.tone}
            node="Matrix server"
            reason={notice.hint}
            timing={notice.countdown}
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
