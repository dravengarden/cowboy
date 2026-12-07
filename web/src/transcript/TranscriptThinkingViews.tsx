import { CircularProgress, Stack, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { providerPresentation } from "../providerPresentation";
import { ProviderRuntimeSurface } from "../ProviderSurface";
import { glyphSize } from "../surface/desktopSize";
import { waitingActivityLabel } from "../turnWaiting";

const THINKING_FALLBACK = <CircularProgress data-session-activity="true" size={glyphSize(16)} />;

export function ThinkingIndicator({
  provider,
  providerVersion,
  providerDigest,
  activityKey,
}: {
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
  activityKey: string;
}): React.JSX.Element {
  const agentName = providerPresentation(provider, providerVersion, providerDigest).agent;
  return (
    <Stack spacing={0.25} sx={{ alignSelf: "flex-start" }}>
      <ProviderRuntimeSurface
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
        slot="loading"
        fallback={THINKING_FALLBACK}
      />
      <WaitingElapsedCaption agentName={agentName} activityKey={activityKey} />
    </Stack>
  );
}

export function WaitingElapsedCaption({
  agentName,
  activityKey,
}: {
  agentName: string;
  activityKey: string;
}): React.JSX.Element {
  const startedAtRef = useRef(Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    startedAtRef.current = Date.now();
    setElapsedSeconds(0);
    const timer = globalThis.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1_000)));
    }, 1_000);
    return () => globalThis.clearInterval(timer);
  }, [activityKey]);
  return (
    <Typography data-agent-waiting-label variant="caption" color="text.secondary">
      {waitingActivityLabel(agentName, elapsedSeconds)}
    </Typography>
  );
}
