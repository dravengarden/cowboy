import { useSessionActionProgress } from "../../useSessionActionProgress";
import { ClearBranchNotice } from "../../ClearBranchNotice";
import { CacheImpactMark, Text } from "../../ui";
import { PromptConfirmModal } from "./PromptConfirmModal";
import { REPEAT_CLEAR, REPEAT_COMPACT, REPEAT_STOP } from "./usePromptConfirmKeys";
import type { usePromptSessionActions } from "./usePromptSessionActions";

type Confirmation = ReturnType<typeof usePromptSessionActions>["confirmation"];

export function PromptSessionConfirm({ data }: { data: Confirmation }) {
  const { open, close, confirm, busy, compact, clear, cache, used, size, stale } = data;
  const clearProgress = useSessionActionProgress(open === "clear", close);
  if (open === null || (open === "stop" && !busy)) return null;
  if (open === "stop")
    return (
      <PromptConfirmModal
        title="Stop current turn?"
        label="Stop"
        danger
        repeat={REPEAT_STOP}
        stops={["The running agent turn and its in-flight output."]}
        keeps={[
          "Conversation, unsent Prompt, drafts and queued messages.",
          "Independent background tasks.",
        ]}
        onConfirm={() => void confirm()}
        onCancel={close}
      />
    );
  const clearing = open === "clear";
  const reading =
    stale || !(size > 0)
      ? "Context usage unavailable"
      : `${used.toLocaleString()} / ${size.toLocaleString()} context tokens`;
  return (
    <PromptConfirmModal
      title={clearing ? "Clear conversation?" : "Compact conversation?"}
      label={clearing ? "Clear" : "Compact"}
      danger={clearing}
      repeat={clearing ? REPEAT_CLEAR : REPEAT_COMPACT}
      summary={clearing ? clear?.detail : compact?.detail}
      stops={clearing && busy ? ["The current turn."] : undefined}
      lost={
        clearing
          ? ["Conversation history and the agent's current context."]
          : ["The uncompressed context and reusable prompt cache."]
      }
      keeps={
        clearing
          ? ["Workspace files and unsent Prompt and drafts."]
          : [
              "Conversation history and files.",
              ...(busy ? ["The running turn; compaction queues after it."] : []),
            ]
      }
      detail={
        <>
          <Text role="caption" tone="secondary">
            <CacheImpactMark /> {reading}.{" "}
            {cache.state === "cold" ? "Cache already cold." : "Cache may be rebuilt."}
            {cache.cachedTokens !== undefined
              ? ` ${cache.cachedTokens.toLocaleString()} cached tokens.`
              : " Cached tokens not reported."}
            {cache.warmFor ? ` Last used ${cache.warmFor} ago.` : ""}
          </Text>
          {clearing && <ClearBranchNotice sessionId={data.sessionId} />}
          {!clearing && compact?.command && (
            <Text role="caption" tone="muted">
              Sends {compact.command} to the agent.
            </Text>
          )}
        </>
      }
      sessionProgress={clearing ? clearProgress : undefined}
      pendingLabel={clearing ? "Clearing conversation…" : undefined}
      onConfirm={clearing ? () => clearProgress.start(confirm) : () => void confirm()}
      onCancel={close}
    />
  );
}
