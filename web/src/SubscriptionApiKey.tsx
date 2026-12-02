import { Alert, Button, Stack, TextField } from "@mui/material";
import { ProviderAccountStatus } from "./ProviderAccountIdentity";
import type { PortableCredential } from "./subscriptionAccounts";
import {
  apiKeyErrorText,
  apiKeyStatus,
  useSubscriptionApiKeyController,
} from "./useSubscriptionApiKeyController";

export { apiKeyErrorText, apiKeyStatus };

/** A portable account's API key: sent once to the Service, which keeps it in
 * this account's own vault and delivers it to Machines. It is never shown again. */
export function SubscriptionApiKey({
  account,
  method,
  credential,
  disabled,
  expanded,
  onChange,
}: {
  account: string;
  method: { id: string; label: string } | undefined;
  credential: PortableCredential | undefined;
  disabled: boolean;
  expanded: boolean;
  onChange: () => void;
}): React.JSX.Element {
  const { secret, setSecret, busy, error, status, save } = useSubscriptionApiKeyController({
    account,
    method,
    credential,
    onChange,
  });
  return (
    <Stack spacing={0.5}>
      <ProviderAccountStatus
        label={status.label}
        tone={status.tone}
        {...(status.detail ? { detail: status.detail } : {})}
      />
      {error && <Alert severity="warning">{error}</Alert>}
      {expanded && (
        <Stack
          direction="row"
          spacing={1}
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <TextField
            size="small"
            type="password"
            label={method?.label ?? "API key"}
            value={secret}
            disabled={disabled || busy || !method}
            autoComplete="off"
            fullWidth
            sx={{ minWidth: 0 }}
            slotProps={{ htmlInput: { spellCheck: false, "data-subscription-api-key": account } }}
            onChange={(event) => setSecret(event.target.value)}
          />
          <Button type="submit" disabled={disabled || busy || !method || !secret.trim()}>
            {credential ? "Replace key" : "Save key"}
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
