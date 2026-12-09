import { Button, MenuItem, Stack, Typography } from "@mui/material";
import { CockpitTextField } from "./desktop/modalCockpitViews";
import { Notice } from "./ui/primitives/Notice";
import { Action } from "./ui/primitives/Action";
import { namedOnlyProvider } from "./accountControls";
import {
  noDefaultAccount,
  subscriptionChoices,
  useSessionSubscription,
} from "./useSessionSubscription";

export * from "./useSessionSubscription";

export function SessionSubscription({
  state,
  disabled,
  desktop,
  helperText,
  cockpit = false,
  compact = false,
}: {
  state: ReturnType<typeof useSessionSubscription>;
  disabled: boolean;
  desktop: boolean;
  helperText?: string | undefined;
  /** Opt in only for Desktop Create, not the other subscription forms. */
  cockpit?: boolean;
  compact?: boolean;
}): React.JSX.Element {
  const selectedId = state.value;
  const namedOnly = namedOnlyProvider(state.data, state.provider);
  const choices = subscriptionChoices(state.data, state.provider, state.loginReason).map(
    (account) => ({
      ...account,
      quota: namedOnly ? undefined : state.quota(account.id),
    }),
  );
  const selected = choices.find((account) => account.id === selectedId);
  const choose = state.data && noDefaultAccount(state.data, state.provider);
  const placeholder = selectedId
    ? "Account unavailable"
    : state.error || choose
      ? "Choose an account"
      : "Loading subscriptions…";
  return (
    <Stack spacing={0.5} data-session-subscription>
      <CockpitTextField
        cockpit={cockpit}
        select
        fullWidth
        size={desktop ? "small" : "medium"}
        label="Subscription"
        slotProps={{
          select: { displayEmpty: true, renderValue: () => selected?.label ?? placeholder },
          inputLabel: { shrink: true },
        }}
        value={selectedId}
        disabled={disabled || (!state.data && !state.error)}
        error={state.error || Boolean(state.data && !state.allowed && (selectedId || !choose))}
        helperText={
          compact && state.error
            ? undefined
            : state.error
            ? "Could not load subscriptions."
            : !state.data
              ? "Loading subscriptions…"
              : !state.allowed
                ? (selected?.reason ??
                  (namedOnly && !selectedId
                    ? "Choose a signed-in, admitted account."
                    : choose && !selectedId
                      ? "Choose a named account."
                      : "Account unavailable"))
                : (helperText ?? selected?.quota ?? "Independent of the selected Machine.")
        }
        onChange={(event) => state.select(event.target.value)}
      >
        {!selected && (
          <MenuItem value={selectedId} disabled>
            {placeholder}
          </MenuItem>
        )}
        {choices.map((account) => (
          <MenuItem key={account.id} value={account.id} disabled={Boolean(account.reason)}>
            <Stack sx={{ minWidth: 0, whiteSpace: "normal" }}>
              <span>{account.label}</span>
              {(account.reason ?? account.quota) && (
                <Typography variant="caption" color={account.reason ? undefined : "text.secondary"}>
                  {account.reason ?? account.quota}
                </Typography>
              )}
            </Stack>
          </MenuItem>
        ))}
      </CockpitTextField>
      {state.error &&
        (compact ? (
          <Notice tone="error" compact action={<Action variant="ghost" onClick={state.retry} disabled={disabled}>Retry</Action>}>Could not load subscriptions.</Notice>
        ) : cockpit ? (
          <Action variant="ghost" onClick={state.retry} disabled={disabled}>
            Retry
          </Action>
        ) : (
          <Button onClick={state.retry} disabled={disabled}>
            Retry
          </Button>
        ))}
    </Stack>
  );
}
