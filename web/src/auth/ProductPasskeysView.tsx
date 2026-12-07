import AddRounded from "@mui/icons-material/AddRounded";
import KeyRounded from "@mui/icons-material/KeyRounded";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { desktopSize } from "../surface/desktopSize";
import type {
  ProductMe,
  ProductPasskey,
  ProductPasskeyServerPolicy,
  ProductSessionServerPolicy,
} from "./authApi";
import { SessionPolicySummary } from "./SessionPolicySummary";
import { sessionDeadlineLabel, sessionPolicyDuration } from "./sessionProtection";
import type { PasskeyListState, PasskeyNotice } from "./useProductPasskeysController";

const CARD_SX = {
  border: 1,
  borderColor: "divider",
  borderRadius: 3,
  p: 2,
} as const;

function passkeyDate(createdAtMs: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
      new Date(createdAtMs),
    );
  } catch {
    return "Recently added";
  }
}

export interface ProductPasskeysViewProps {
  me: ProductMe;
  policy: ProductPasskeyServerPolicy | undefined;
  sessionPolicy: ProductSessionServerPolicy | undefined;
  passkeys: ProductPasskey[];
  listState: PasskeyListState;
  loadError: string | null;
  nickname: string;
  onNicknameChange: (value: string) => void;
  showAddAnother: boolean;
  onShowAddAnother: () => void;
  enabled: boolean;
  reauthAfterMs: number;
  error: string | null;
  notice: PasskeyNotice | null;
  busy: boolean;
  refreshEnabled: boolean;
  refreshIntervals: ReadonlyArray<{ label: string; value: number }>;
  canCreate: boolean;
  passkeyStatusLabel: string;
  passkeyDescription: string;
  onReload: () => void;
  onAdd: () => void;
  onRevoke: (id: string) => void;
  onToggle: (next: boolean) => void;
  onChangeInterval: (next: number) => void;
  onVerifyCurrentSession: () => void;
}

function AddPasskeyCard({
  hasExisting,
  nickname,
  busy,
  canCreate,
  onNicknameChange,
  onAdd,
}: {
  hasExisting: boolean;
  nickname: string;
  busy: boolean;
  canCreate: boolean;
  onNicknameChange: (value: string) => void;
  onAdd: () => void;
}): React.JSX.Element {
  return (
    <Box sx={CARD_SX}>
      <Stack spacing={1.5}>
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
            {hasExisting ? "Add another Passkey" : "Add your first Passkey"}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.4 }}>
            Give it a recognizable name, such as “iPhone” or “MacBook”. Matrix never receives the
            private key.
          </Typography>
        </Box>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} alignItems={{ sm: "center" }}>
          <TextField
            size="small"
            label="Passkey name"
            value={nickname}
            onChange={(event) => onNicknameChange(event.target.value)}
            slotProps={{
              htmlInput: { maxLength: 64, autoComplete: "off", enterKeyHint: "done" },
            }}
            disabled={busy || !canCreate}
            fullWidth
          />
          <Button
            variant="contained"
            size="large"
            startIcon={
              busy ? <CircularProgress size={desktopSize(16)} color="inherit" /> : <AddRounded />
            }
            disabled={busy || !canCreate || nickname.trim() === ""}
            onClick={onAdd}
            sx={{ minWidth: { sm: 112 } }}
          >
            Add
          </Button>
        </Stack>
        {!canCreate && <Alert severity="info">This browser cannot create a Passkey.</Alert>}
      </Stack>
    </Box>
  );
}

function RegisteredPasskeysCard({
  passkeys,
  busy,
  onRevoke,
}: {
  passkeys: ProductPasskey[];
  busy: boolean;
  onRevoke: (id: string) => void;
}): React.JSX.Element {
  return (
    <Box sx={CARD_SX}>
      <Stack spacing={1.5}>
        <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
          Registered Passkeys
        </Typography>
        {passkeys.map((passkey) => (
          <Stack
            key={passkey.id}
            direction="row"
            spacing={1.25}
            alignItems="center"
            justifyContent="space-between"
            sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}
          >
            <Stack direction="row" spacing={1.1} alignItems="center" minWidth={0}>
              <KeyRounded fontSize="small" color="action" />
              <Box minWidth={0}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {passkey.nickname}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Added {passkeyDate(passkey.created_at_ms)}
                </Typography>
              </Box>
            </Stack>
            <Button
              color="error"
              variant="outlined"
              size="small"
              disabled={busy}
              onClick={() => onRevoke(passkey.id)}
            >
              Revoke
            </Button>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

function PeriodicVerificationCard({
  me,
  sessionPolicy,
  enabled,
  reauthAfterMs,
  busy,
  refreshIntervals,
  onToggle,
  onChangeInterval,
  onVerifyCurrentSession,
}: {
  me: ProductMe;
  sessionPolicy: ProductSessionServerPolicy | undefined;
  enabled: boolean;
  reauthAfterMs: number;
  busy: boolean;
  refreshIntervals: ReadonlyArray<{ label: string; value: number }>;
  onToggle: (next: boolean) => void;
  onChangeInterval: (next: number) => void;
  onVerifyCurrentSession: () => void;
}): React.JSX.Element {
  return (
    <Box sx={CARD_SX}>
      <Stack spacing={1.5}>
        <FormControlLabel
          sx={{ alignItems: "flex-start", justifyContent: "space-between", m: 0 }}
          labelPlacement="start"
          control={
            <Switch
              checked={enabled}
              disabled={busy}
              onChange={(event) => onToggle(event.target.checked)}
              slotProps={{ input: { "aria-label": "Require Passkey periodically" } }}
            />
          }
          label={
            <Box sx={{ pr: 1.5 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
                Periodic verification
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.35 }}>
                Lock only this view when verification is due. Running agents continue in the
                background.
              </Typography>
            </Box>
          }
        />
        <FormControl size="small" disabled={busy} fullWidth>
          <InputLabel id="passkey-refresh-interval-label">Verification frequency</InputLabel>
          <Select
            labelId="passkey-refresh-interval-label"
            label="Verification frequency"
            value={reauthAfterMs}
            onChange={(event) => onChangeInterval(Number(event.target.value))}
          >
            {refreshIntervals.map((option) => (
              <MenuItem key={option.value} value={option.value}>
                {option.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Typography variant="caption" color="text.secondary">
          {enabled
            ? me.passkey_reauth_due_at_ms == null
              ? "Verify this browser once to start its periodic schedule. Other signed-in browsers keep their own verification state."
              : `${sessionDeadlineLabel(
                  me.passkey_reauth_due_at_ms,
                  me.session_server_now_ms ?? Date.now(),
                )}. The service allows at most ${sessionPolicyDuration(
                  sessionPolicy?.passkey_max_age_ms ?? reauthAfterMs,
                )} between checks.`
            : "Off for this account. Turning it on verifies the Passkey immediately; running agents remain active."}
        </Typography>
        {enabled && me.passkey_reauth_due_at_ms == null && (
          <Button
            variant="contained"
            disabled={busy}
            onClick={onVerifyCurrentSession}
            startIcon={
              busy ? <CircularProgress size={desktopSize(16)} color="inherit" /> : <KeyRounded />
            }
            sx={{ alignSelf: "flex-start" }}
          >
            Verify this browser
          </Button>
        )}
      </Stack>
    </Box>
  );
}

export function ProductPasskeysView(props: ProductPasskeysViewProps): React.JSX.Element {
  const { me, policy, sessionPolicy, passkeys, listState } = props;
  if (me.auth_enabled === false) return <></>;
  if (policy?.enabled === false) {
    return (
      <Stack spacing={2}>
        <SessionPolicySummary me={me} passkeys={policy} policy={sessionPolicy} />
        <Alert severity="info">Passkeys are disabled by this Matrix Service.</Alert>
      </Stack>
    );
  }
  const addForm = (
    <AddPasskeyCard
      hasExisting={passkeys.length > 0}
      nickname={props.nickname}
      busy={props.busy}
      canCreate={props.canCreate}
      onNicknameChange={props.onNicknameChange}
      onAdd={props.onAdd}
    />
  );

  return (
    <Stack spacing={2} data-product-passkeys-panel>
      <SessionPolicySummary me={me} passkeys={policy} policy={sessionPolicy} />
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1.5}>
        <Stack direction="row" spacing={1.25} alignItems="center">
          <Box
            sx={{
              alignItems: "center",
              bgcolor: "action.hover",
              borderRadius: 2,
              display: "flex",
              height: 40,
              justifyContent: "center",
              width: 40,
            }}
          >
            <KeyRounded color="primary" />
          </Box>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 750 }}>
              Passkeys
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Phishing-resistant protection for this account
            </Typography>
          </Box>
        </Stack>
        <Chip
          size="small"
          variant="outlined"
          color={listState === "ready" && passkeys.length > 0 ? "success" : "default"}
          label={props.passkeyStatusLabel}
        />
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {props.passkeyDescription} Sign-in is still required, and Matrix never receives a Passkey
        private key.
      </Typography>
      {props.notice && <Alert severity={props.notice.severity}>{props.notice.message}</Alert>}
      {props.error && <Alert severity="error">{props.error}</Alert>}
      {listState === "loading" && (
        <Box sx={CARD_SX}>
          <Stack direction="row" spacing={1.25} alignItems="center">
            <CircularProgress size={desktopSize(20)} />
            <Typography variant="body2" color="text.secondary">
              Checking registered Passkeys…
            </Typography>
          </Stack>
        </Box>
      )}
      {listState === "error" && (
        <Alert
          severity="warning"
          action={
            <Button color="inherit" size="small" onClick={props.onReload}>
              Retry
            </Button>
          }
        >
          {props.loadError}
        </Alert>
      )}
      {listState === "ready" && passkeys.length === 0 && addForm}
      {listState === "ready" && passkeys.length > 0 && (
        <>
          <RegisteredPasskeysCard passkeys={passkeys} busy={props.busy} onRevoke={props.onRevoke} />
          {props.refreshEnabled ? (
            <PeriodicVerificationCard
              me={me}
              sessionPolicy={sessionPolicy}
              enabled={props.enabled}
              reauthAfterMs={props.reauthAfterMs}
              busy={props.busy}
              refreshIntervals={props.refreshIntervals}
              onToggle={props.onToggle}
              onChangeInterval={props.onChangeInterval}
              onVerifyCurrentSession={props.onVerifyCurrentSession}
            />
          ) : (
            <Alert severity="info">
              Periodic Passkey verification is disabled by this Matrix Service.
            </Alert>
          )}
          {props.showAddAnother ? (
            addForm
          ) : (
            <Button
              variant="outlined"
              startIcon={<AddRounded />}
              onClick={props.onShowAddAnother}
              sx={{ alignSelf: "flex-start" }}
            >
              Add another Passkey
            </Button>
          )}
        </>
      )}
    </Stack>
  );
}
