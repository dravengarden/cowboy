import { ScrollEdges } from "@cowboy/app-shell";
import { Alert, Button, Stack, Typography } from "@mui/material";
import { ConfirmSheet } from "./Sheet";
import {
  revocationProgress,
  useSubscriptionRevocationController,
  validRevocationPending,
} from "./useSubscriptionRevocationController";

export { revocationProgress, validRevocationPending };

export function SubscriptionRevocation({
  account,
  label,
  revoking,
  owner,
  dataset,
  revision,
  disabled,
  onChange,
}: {
  account: string;
  label: string;
  revoking: boolean;
  owner: string;
  dataset: string;
  revision: number;
  disabled: boolean;
  onChange: () => void;
}): React.JSX.Element {
  const { open, setOpen, progress, pending, busy, ready, error, run } =
    useSubscriptionRevocationController({ account, owner, dataset, revision, onChange });
  const started = revoking || (progress && progress.status !== "not_started");
  const completed = progress?.status === "completed";
  return (
    <>
      <Button
        color={revoking ? "inherit" : "error"}
        disabled={disabled || (!ready && !error)}
        onClick={() => {
          setOpen(true);
          void run("read");
        }}
      >
        {revoking ? "Cleanup status…" : pending ? "Resume removal…" : "Remove account…"}
      </Button>
      <ConfirmSheet
        open={open}
        onClose={() => setOpen(false)}
        title={`${label} · ${started ? "Cleanup" : "Remove account?"}`}
        actions={
          started ? (
            <Stack direction="row" spacing={1}>
              <Button onClick={() => setOpen(false)}>Close</Button>
              <Button disabled={busy} onClick={() => void run("read")}>
                Check status
              </Button>
              {!completed && (
                <Button disabled={busy} onClick={() => void run("resume")}>
                  Retry pending cleanup
                </Button>
              )}
            </Stack>
          ) : undefined
        }
        confirm={
          !started
            ? {
                label: pending ? "Retry same revocation" : "Revoke on all Machines",
                cancelLabel: "Close",
                color: "error",
                busy,
                disabled: !ready || !progress,
                onConfirm: () => void run("start"),
              }
            : undefined
        }
      >
        <Stack spacing={1.5}>
          <Typography variant="body2">
            This permanently disables this Cowboy account, stops its sessions and removes its native
            logins on every Machine, including Machines that reconnect later. The disabled account
            stays in history so cleanup can be tracked. Other subscriptions are unaffected. Your
            Provider subscription and billing continue.
          </Typography>
          {error && <Alert severity="warning">{error}</Alert>}
          {completed && (
            <Alert severity="success">
              Cowboy cleanup is confirmed for every target. This account remains disabled.
            </Alert>
          )}
          {started && !completed && (
            <Typography role="status">
              Cleanup is pending. Offline Machines and unconfirmed process exits stay in the list
              until confirmed.
            </Typography>
          )}
          <Stack sx={{ maxHeight: "35vh", overflowY: "auto" }}>
            {progress?.completion?.missing.map((item, index) => (
              <Typography
                variant="body2"
                key={`${item.kind}:${item.target}:${index}`}
                sx={{ overflowWrap: "anywhere" }}
              >
                {item.kind.replaceAll("_", " ")} · {item.target}
              </Typography>
            ))}
            <ScrollEdges />
          </Stack>
        </Stack>
      </ConfirmSheet>
    </>
  );
}
