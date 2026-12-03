import { Box } from "@mui/material";
import { LineageEmptyContinuation } from "./InlineAncestorTranscript";
import { PreparingConversation } from "./PreparingConversation";
import { useConversationEmptyMode } from "./useTranscriptAuxStore";
import {
  type ConversationEmptyContext,
  type ConversationEmptyKind,
  ConversationEmptyView,
  fallbackConversationContext,
  focusPrimaryComposer,
  ScrollbackLoadingSkeleton,
  TranscriptLoadingFill,
  TranscriptSkeleton,
} from "./transcript/TranscriptEmptyViews";

export {
  ConversationEmptyView,
  fallbackConversationContext,
  focusPrimaryComposer,
  ScrollbackLoadingSkeleton,
  TranscriptLoadingFill,
  TranscriptSkeleton,
  type ConversationEmptyContext,
  type ConversationEmptyKind,
};

export function ConversationEmptyState(props: {
  sessionId: string;
  kind: ConversationEmptyKind;
  preparing: boolean;
  sleeping?: boolean;
  crashDetail?: string | null;
  context: ConversationEmptyContext;
  desktop: boolean;
}): React.JSX.Element {
  const { sessionId, kind, sleeping = false, crashDetail = null, context, desktop } = props;
  const location = [context.project, context.machine].filter(Boolean).join(" on ");
  const emptyMode = useConversationEmptyMode(sessionId, kind);
  if (emptyMode === "lineage" && kind !== "cleared") {
    return (
      <LineageEmptyContinuation
        sessionId={sessionId}
        kind={kind}
        location={location}
        provider={context.provider}
        providerVersion={context.providerVersion}
        providerDigest={context.providerDigest}
        sleeping={sleeping}
        crashDetail={crashDetail}
        desktop={desktop}
      />
    );
  }
  if (kind === "blocked") {
    return (
      <PreparingConversation
        sessionId={sessionId}
        location={location}
        blocked={{ detail: crashDetail }}
      />
    );
  }
  if (kind === "preparing" && emptyMode === "committed") {
    return <PreparingConversation sessionId={sessionId} location={location} />;
  }
  return <ConversationEmptyView {...props} emptyMode={emptyMode} />;
}

export function TranscriptViewportRestoreMask({ padding, provider, providerVersion, providerDigest }: {
  padding: number;
  provider: string;
  providerVersion?: string | undefined;
  providerDigest?: string | undefined;
}): React.JSX.Element {
  return (
    <Box
      data-transcript-viewport-restore
      role="status"
      aria-live="polite"
      aria-label="Restoring conversation position"
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 1,
        overflow: "hidden",
        px: `${padding}px`,
        py: 2,
        bgcolor: "background.default",
        pointerEvents: "none",
      }}
    >
      <TranscriptSkeleton
        desktop
        provider={provider}
        providerVersion={providerVersion}
        providerDigest={providerDigest}
      />
    </Box>
  );
}
