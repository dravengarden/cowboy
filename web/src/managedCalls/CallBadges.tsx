import { cssTint, tokenVar, paletteToneVar } from "../ui/themes/variables";
import { Box, CircularProgress } from "@mui/material";
import { type ReactNode, useEffect, useState } from "react";
import { AccountBadge } from "../AccountBadge";
import { accountIdentity } from "../accountIdentity";
import { DetailRow } from "../components/InfoRow";
import {
  callActive,
  callStateLabel,
  callTitle,
  callTone,
  machineName,
  type ManagedCallSummary,
} from "../managedCalls";
import { StatusChip } from "../StatusChip";
import { useSubscriptionAccounts } from "../subscriptionAccounts";
import { desktopSize } from "../surface/desktopSize";

export type CallBadgeTone = "success" | "error" | "warning" | "primary" | "default";

/** A small filled pill badge in a semantic status color. */
export function CallBadge({
  label,
  color,
  icon,
}: {
  label: string;
  color: CallBadgeTone;
  icon?: ReactNode;
}): React.JSX.Element {
  return (
    <Box
      component="span"
      sx={(theme) => {
        const main =
          color === "default"
            ? tokenVar("text.secondary")
            : paletteToneVar(color);
        return {
          flexShrink: 0,
          px: 0.75,
          height: desktopSize(20),
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          borderRadius: 999,
          fontSize: "0.6875rem",
          fontWeight: 700,
          lineHeight: 1,
          whiteSpace: "nowrap",
          color: main,
          bgcolor: cssTint(main, theme.palette.mode === "dark" ? 0.22 : 0.14),
        };
      }}
    >
      {icon}
      {label}
    </Box>
  );
}

export function stateBadgeColor(
  call: ManagedCallSummary,
): "success" | "error" | "primary" | "default" {
  const tone = callTone(call.state);
  return tone === "success"
    ? "success"
    : tone === "error"
      ? "error"
      : tone === "active"
        ? "primary"
        : "default";
}

export function placementLabel(
  call: Pick<ManagedCallSummary, "runtime_machine_id" | "placement">,
): string {
  const runtime = call.runtime_machine_id;
  const target = call.placement.machine_id;
  return runtime && runtime !== target
    ? `${machineName(runtime)} → ${machineName(target)}`
    : machineName(target);
}

/** A call's title as a heading ("Correctness · Round 1"); list rows get the
 * same effect from CSS, but sheet titles are plain strings. */
export function displayTitle(call: ManagedCallSummary): string {
  return callTitle(call).replace(
    /(^|[\s·-])(\p{Ll})/gu,
    (_, lead, letter) => `${lead}${letter.toUpperCase()}`,
  );
}

/** A one-second clock for the few live elapsed labels on screen; the shared
 * call clock ticks only every 30 seconds. */
export function useSecondClock(live: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return undefined;
    const timer = globalThis.setInterval(() => {
      if (document.visibilityState !== "hidden") setNow(Date.now());
    }, 1000);
    return () => globalThis.clearInterval(timer);
  }, [live]);
  return now;
}

export function StateChip({
  call,
  desktop = false,
}: {
  call: ManagedCallSummary;
  desktop?: boolean;
}): React.JSX.Element {
  const tone = callTone(call.state);
  const color = stateBadgeColor(call);
  // Desktop: the same quiet tinted badge as its verdict, with a hairline
  // spinner while the call is live. An outlined chip reads as a button.
  if (desktop) {
    return (
      <CallBadge
        label={callStateLabel(call)}
        color={color}
        icon={
          tone === "active" ? (
            <CircularProgress size={desktopSize(10)} thickness={5} color="inherit" />
          ) : undefined
        }
      />
    );
  }
  return (
    <StatusChip
      size="small"
      variant={tone === "active" ? "outlined" : "filled"}
      color={color}
      label={callStateLabel(call)}
      icon={
        tone === "active" ? (
          <CircularProgress size="0.75rem" thickness={5} />
        ) : undefined
      }
      sx={{ fontWeight: 600, "& .MuiChip-label": { px: 0.75 } }}
    />
  );
}

/** Review verdicts are separate from execution success: a completed call can
 * still need attention, and a failed call has no verdict at all. */
export function VerdictChip({
  verdict,
  findings,
  desktop = false,
}: {
  verdict?: string | null;
  findings?: number | undefined;
  desktop?: boolean;
}): React.JSX.Element | null {
  if (!verdict && findings === undefined) return null;
  const attention =
    verdict !== null && verdict !== undefined && verdict !== "approve";
  const label = [
    verdict ? verdict.replace(/-/g, " ") : null,
    findings !== undefined
      ? `${findings} finding${findings === 1 ? "" : "s"}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (desktop) {
    return <CallBadge label={label} color={attention ? "warning" : "default"} />;
  }
  return (
    <StatusChip
      size="small"
      variant="outlined"
      color={attention ? "warning" : "default"}
      label={label}
    />
  );
}

/** The one badge a row needs: a review's verdict already says it finished,
 * so a completed call with a verdict shows only the verdict. */
export function CallOutcomeBadge({
  call,
}: {
  call: ManagedCallSummary;
}): React.JSX.Element {
  const hasOutcome = Boolean(call.verdict) || call.finding_count !== undefined;
  if (call.state === "completed" && hasOutcome) {
    const attention =
      call.verdict !== undefined &&
      call.verdict !== null &&
      call.verdict !== "approve";
    const label = [
      call.verdict ? call.verdict.replace(/-/g, " ") : null,
      call.finding_count !== undefined
        ? `${call.finding_count} finding${call.finding_count === 1 ? "" : "s"}`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return <CallBadge label={label} color={attention ? "warning" : "success"} />;
  }
  return (
    <CallBadge
      label={callStateLabel(call)}
      color={stateBadgeColor(call)}
      icon={
        callActive(call.state) ? (
          <CircularProgress size={desktopSize(10)} thickness={5} color="inherit" />
        ) : undefined
      }
    />
  );
}

function useCallAccount(
  call: Pick<ManagedCallSummary, "provider" | "provider_account_id">,
) {
  const { data } = useSubscriptionAccounts();
  return accountIdentity(data, call.provider, call.provider_account_id);
}

export function CallAccountBadge({
  call,
}: {
  call: ManagedCallSummary;
}): React.JSX.Element {
  return <AccountBadge account={useCallAccount(call)} />;
}

export function CallAccountDetails({
  call,
}: {
  call: Pick<ManagedCallSummary, "provider" | "provider_account_id">;
}): React.JSX.Element {
  const account = useCallAccount(call);
  return (
    <DetailRow
      label="Account"
      value={<span title={account.description}>{account.label}</span>}
    />
  );
}
