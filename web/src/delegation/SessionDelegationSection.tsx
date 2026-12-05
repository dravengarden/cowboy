import { Box, Divider, Stack, Switch, Typography } from "@mui/material";
import type { ConfigOption } from "../protocol";
import {
  type SolDelegationStatus,
  type SolDelegationTone,
  solDelegationStatus,
} from "./solDelegationModel";
import { useSessionSolDelegation } from "./useSessionSolDelegation";

const LABEL = "Prefer Sol for delegated work";

const DOT: Record<SolDelegationTone, string> = {
  ok: "success.main",
  warning: "warning.main",
  neutral: "text.disabled",
};

/** The model option's value: eligibility follows the session's model. */
function modelKey(options: readonly ConfigOption[] | undefined): string {
  const model = options?.find((option) => option.category === "model" || option.id === "model");
  return model ? String(model.currentValue) : "";
}

export function SessionDelegationSectionView({
  enabled,
  status,
  saving,
  error,
  heading = true,
  onChange,
}: {
  enabled: boolean;
  status: SolDelegationStatus;
  saving: boolean;
  error: string | null;
  heading?: boolean;
  onChange: (enabled: boolean) => void;
}): React.JSX.Element {
  return (
    <Box data-session-delegation sx={{ py: heading ? 1.5 : 0.5 }}>
      {heading && (
        <Typography variant="overline" color="text.secondary" sx={{ letterSpacing: 0.8 }}>
          Delegation
        </Typography>
      )}
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        spacing={2}
        sx={{ minHeight: 44 }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0 }}>
          {LABEL}
        </Typography>
        <Switch
          checked={enabled}
          disabled={saving}
          onChange={(_, checked): void => onChange(checked)}
          inputProps={{ "aria-label": LABEL }}
        />
      </Stack>
      <Stack
        direction="row"
        spacing={0.75}
        alignItems="flex-start"
        data-sol-delegation-status={status.tone}
      >
        {enabled && (
          <Box
            component="span"
            aria-hidden
            sx={{
              width: 8,
              height: 8,
              mt: "0.4em",
              borderRadius: "50%",
              bgcolor: DOT[status.tone],
              flexShrink: 0,
            }}
          />
        )}
        <Typography
          variant="caption"
          color={status.tone === "warning" ? "warning.main" : "text.secondary"}
          sx={{ minWidth: 0 }}
        >
          {status.text}
        </Typography>
      </Stack>
      {error && (
        <Typography role="alert" variant="caption" color="error" sx={{ display: "block", mt: 0.5 }}>
          {error}
        </Typography>
      )}
    </Box>
  );
}

/** Session Settings → Delegation (design D9). Shown only while the Controller
 *  finds the session eligible: an Opus, Fable, Neon or Astra planning session
 *  the owner created. Saving applies at once; no worker restarts. */
export function SessionDelegationSection({
  sessionId,
  options,
  divider = false,
  heading = true,
}: {
  sessionId: string;
  options?: readonly ConfigOption[] | undefined;
  /** Separate it from the section above when it is shown. */
  divider?: boolean;
  heading?: boolean;
}): React.JSX.Element | null {
  const { view, saving, error, now, setEnabled } = useSessionSolDelegation(
    sessionId,
    modelKey(options),
  );
  if (!view?.eligible) return null;
  return (
    <>
      {divider && <Divider />}
      <SessionDelegationSectionView
        enabled={view.enabled}
        status={solDelegationStatus(view, now)}
        saving={saving}
        error={error}
        heading={heading}
        onChange={setEnabled}
      />
    </>
  );
}
