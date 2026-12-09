import { Button, Stack, Switch, Typography } from "@mui/material";
import type { DeepseekCacheProtectionStatus } from "./ComposerSheet";
import {
  coldResumeWarningCaption,
  type ContextRolloverCaptionContext,
  contextRolloverCaption,
  type ContextRolloverView,
  useCacheProtectionDisable,
  useCacheProtectionStatus,
  useContextRolloverController,
} from "./useContextRolloverController";

export {
  type ContextRolloverCaptionContext,
  contextRolloverCaption,
  type ContextRolloverView,
  useCacheProtectionStatus,
};

/** Session control for renewing the agent context after its cache expired. */
export function ContextRolloverSettings({
  sessionId,
  dormant,
  pendingWork,
  keepaliveStatus,
  handoffSupported,
  onPolicyChange,
}: {
  sessionId: string;
  dormant?: boolean | undefined;
  pendingWork?: boolean | undefined;
  keepaliveStatus?: DeepseekCacheProtectionStatus | null | undefined;
  handoffSupported?: boolean | undefined;
  onPolicyChange?: (() => void) | undefined;
}): React.JSX.Element | null {
  const { view, saving, save } = useContextRolloverController(sessionId, onPolicyChange);
  if (!view) return null;
  const coldWarning = coldResumeWarningCaption(view);
  if (view.policy_restricted || view.policy.idle_minutes === null) {
    return (
      <Stack spacing={0.25} sx={{ pt: 0.5 }}>
        <Typography variant="body2" color="text.secondary">
          Fresh context after cache expiry
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {contextRolloverCaption(view, {
            dormant,
            pendingWork,
            keepaliveStatus,
            handoffSupported,
          })}
        </Typography>
        {coldWarning !== null && (
          <Typography
            variant="caption"
            color="warning.main"
            data-cold-resume-warning={view.renewal_blocked_by ?? "unknown"}
          >
            {coldWarning}
          </Typography>
        )}
      </Stack>
    );
  }
  return (
    <Stack spacing={0.25} sx={{ pt: 0.5 }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="body2">Fresh context after cache expiry</Typography>
        <Switch
          size="small"
          checked={view.policy.enabled}
          disabled={saving}
          onChange={(_, checked): void => save(checked)}
          inputProps={{ "aria-label": "Fresh context after cache expiry" }}
        />
      </Stack>
      <Typography variant="caption" color={view.due ? "warning.main" : "text.secondary"}>
        {contextRolloverCaption(view, { dormant, pendingWork, keepaliveStatus, handoffSupported })}
      </Typography>
      {coldWarning !== null && (
        <Typography
          variant="caption"
          color="warning.main"
          data-cold-resume-warning={view.renewal_blocked_by ?? "unknown"}
        >
          {coldWarning}
        </Typography>
      )}
      {view.policy.session_override !== null && (
        <Button
          size="small"
          variant="text"
          disabled={saving}
          onClick={(): void => save(null)}
          sx={{ alignSelf: "flex-start", px: 0, minWidth: 0 }}
        >
          Use default
        </Button>
      )}
    </Stack>
  );
}

/** Explicit disable/revoke action when a gateway snapshot is still protected
 *  while the session's configured policy is already Off (e.g. adopted legacy
 *  Auto worker or retained gateway snapshot). Awaits confirmed Machine gateway
 *  revocation and refreshes status before clearing. */
export function CacheProtectionDisableButton({
  sessionId,
  status,
  onDisabled,
}: {
  sessionId: string;
  status: DeepseekCacheProtectionStatus | null;
  onDisabled?: () => void;
}): React.JSX.Element | null {
  const { disabling, error, revoke } = useCacheProtectionDisable(sessionId, onDisabled);
  if (status?.state !== "protected" || status.configuredEnabled !== false) {
    return null;
  }
  return (
    <Stack spacing={0.5} alignItems="flex-start">
      <Button size="small" variant="outlined" color="warning" disabled={disabling} onClick={revoke}>
        {disabling ? "Revoking…" : "Disable & revoke keepalive"}
      </Button>
      {error && (
        <Typography variant="caption" color="error">
          {error}
        </Typography>
      )}
    </Stack>
  );
}
