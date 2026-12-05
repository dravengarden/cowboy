import { Button, Stack, Switch, Typography } from "@mui/material";
import { useDelegationPreferences } from "./useDelegationPreferences";

export const DELEGATION_DEFAULT_LABEL = "New planning sessions prefer Sol";
export const DELEGATION_DEFAULT_CAPTION =
  "Applies to new Opus, Fable, Neon and Astra sessions. Existing sessions keep their own setting.";
const EXPLANATION =
  "A planning session that prefers Sol hands implementation, tests and other well-specified tasks to Codex Sol executors and picks Sol's effort per task. Visual design, approvals and anything that needs you stay with the planner. Change one session in its Session settings.";

export function DelegationSettingsView({
  preferSol,
  saving,
  error,
  onChange,
  onRetry,
}: {
  preferSol: boolean | null | undefined;
  saving: boolean;
  error: string | null;
  onChange: (value: boolean) => void;
  onRetry: () => void;
}): React.JSX.Element {
  return (
    <Stack spacing={1.5} data-delegation-settings>
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
        <Stack sx={{ minWidth: 0 }}>
          <Typography variant="body2">{DELEGATION_DEFAULT_LABEL}</Typography>
          <Typography variant="caption" color="text.secondary">
            {DELEGATION_DEFAULT_CAPTION}
          </Typography>
        </Stack>
        <Switch
          checked={preferSol === true}
          disabled={preferSol === undefined || preferSol === null || saving}
          onChange={(_, checked): void => onChange(checked)}
          inputProps={{ "aria-label": DELEGATION_DEFAULT_LABEL }}
        />
      </Stack>
      <Typography variant="caption" color="text.secondary">
        {EXPLANATION}
      </Typography>
      {error && (
        <Stack direction="row" alignItems="center" spacing={1}>
          <Typography role="alert" variant="caption" color="error" sx={{ minWidth: 0 }}>
            {error}
          </Typography>
          {preferSol === null && (
            <Button size="small" onClick={onRetry} sx={{ flexShrink: 0 }}>
              Retry
            </Button>
          )}
        </Stack>
      )}
    </Stack>
  );
}

/** Settings → Delegation on touch surfaces (design D9). */
export function DelegationSettingsContent(): React.JSX.Element {
  const { preferSol, saving, error, setPreferSol, reload } = useDelegationPreferences();
  return (
    <DelegationSettingsView
      preferSol={preferSol}
      saving={saving}
      error={error}
      onChange={setPreferSol}
      onRetry={reload}
    />
  );
}
