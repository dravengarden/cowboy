import { Alert, Button, Stack, Typography } from "@mui/material";
import { ConfirmSheet } from "./Sheet";
import { SubscriptionLoginForm } from "./SubscriptionLogin";
import { closeSubscriptionSignIn } from "./subscriptionSignInLink";
import { useSubscriptionSignInHandoff } from "./useSubscriptionSignInHandoff";

/** Lazy mounted behind ProductAuthGate on both surfaces. Fetches authoritative
 * labels/scope before presenting a reference received from an agent or CLI. */
export function SubscriptionSignInHandoff({ hash }: { hash: string }): React.JSX.Element {
  const { account, reference, error, retry } = useSubscriptionSignInHandoff(hash);
  return (
    <ConfirmSheet
      open
      onClose={closeSubscriptionSignIn}
      title={account ? `${account.label} · Sign in` : "Subscription sign-in"}
      wide
    >
      {account && reference ? (
        <SubscriptionLoginForm
          key={`${hash}:${account.scope.owner}:${account.scope.dataset}`}
          scope={account.scope}
          label={account.label}
          loginAllowed={account.loginAllowed}
          request={reference.request}
          onClose={closeSubscriptionSignIn}
          onStarted={(request) => {
            history.replaceState(
              history.state,
              "",
              `${location.pathname}${location.search}#subscription-sign-in/${account.scope.account}/${request}`,
            );
            window.dispatchEvent(new Event("hashchange"));
          }}
        />
      ) : (
        <Stack spacing={1.5}>
          {error ? (
            <>
              <Alert severity="warning">{error}</Alert>
              <Button onClick={retry}>Retry</Button>
            </>
          ) : (
            <Typography role="status">Loading subscription…</Typography>
          )}
        </Stack>
      )}
    </ConfirmSheet>
  );
}
