import { useAppSessionDetailSlice } from "../../app/useAppChromeStore";
import { useSessionSwitchCommit } from "../../app/useSessionSwitchMonitoring";
import { sessionProjectLabel } from "../../sessionProject";
import { currentConfigOptionName, providerConfigOptions } from "../../providerConfigOptions";
import type { Envelope, SessionMeta } from "../../protocol";
import type { TranscriptProps } from "../../Transcript";

const EMPTY: Envelope[] = [];

/** Same streaming boundary as StoreTranscript, without coupling the stage
 * reader or the pinned Prompt to the currently active top-level session. */
export function useStageReaderProps(owner: SessionMeta): TranscriptProps {
  const { timeline, hydrated, connected, session, rawConfigOptions } = useAppSessionDetailSlice(
    owner.id,
  );
  useSessionSwitchCommit(owner.id, hydrated);
  const options = providerConfigOptions(owner.provider, rawConfigOptions);
  return {
    sessionId: owner.id,
    status: owner.status,
    provider: owner.provider,
    providerVersion: session?.provider_version,
    providerDigest: session?.provider_generation_digest,
    cwd: owner.cwd,
    timeline: timeline ?? EMPTY,
    loading: !hydrated,
    connected,
    topInset: "0px",
    bottomInset: "0px",
    seedHistoryWindow: true,
    shortContentAtTop: true,
    desktopNavigation: true,
    emptyContext: {
      provider: owner.provider,
      providerVersion: session?.provider_version,
      providerDigest: session?.provider_generation_digest,
      project: session ? sessionProjectLabel(session) : null,
      machine: session?.machine_id ?? null,
      model: currentConfigOptionName(options.find((option) => option.id === "model")),
      reasoning: currentConfigOptionName(
        options.find((option) => option.id === "effort" || option.id === "reasoning_effort"),
      ),
    },
  };
}
