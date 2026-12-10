import { Box, Stack } from "@mui/material";
import { useRef } from "react";
import { useConfirmEnter } from "../../Kbd";
import type { SessionMeta } from "../../protocol";
import { Action, Keycap, Notice, Text } from "../../ui";
import { DesktopModal, DesktopModalBody, DesktopModalFooter } from "../DesktopModal";
import type { QuickApprovalIntent } from "./reviewSnapshot";

/** A dedicated, registered Desktop modal. Its affirmative keyboard action
 * uses the shared top-layer, IME-aware Mod+Enter confirmation, never a bare
 * Enter or a letter. Pointer confirmation is an explicit button action. */
export function ConfirmApproveSheet({
  intent,
  session,
  sourceSession,
  onCancel,
  onConfirm,
}: {
  intent: QuickApprovalIntent;
  session: SessionMeta | undefined;
  sourceSession?: SessionMeta | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const paper = useRef<HTMLDivElement>(null);
  useConfirmEnter(true, onConfirm, { owner: paper });
  const target = session?.id === intent.sessionId ? session : undefined;
  const source =
    sourceSession?.id === intent.sourceSessionId ? sourceSession : undefined;
  const isDelegated = Boolean(
    intent.delegated || (intent.sourceSessionId && intent.sourceSessionId !== intent.sessionId),
  );
  const resume = target && ["exited", "crashed", "interrupted"].includes(target.status);
  const snapshot = intent.snapshot;
  const provenanceLabel =
    snapshot.provenance?.label ??
    [snapshot.provenance?.repo ?? snapshot.provenance?.machine, snapshot.provenance?.branch, snapshot.provenance?.sha?.slice(0, 7)]
      .filter(Boolean)
      .join(" · ");
  return (
    <DesktopModal
      open
      title={isDelegated ? "Approve and relay to Planner?" : "Approve and send?"}
      width={580}
      paperRef={paper}
      onClose={onCancel}
      cockpitHints={[
        { keys: "⌘↵", label: isDelegated ? "Approve and relay" : "Approve and send" },
        { keys: "Esc", label: "Cancel" },
      ]}
      footer={
        <DesktopModalFooter>
          <Action onClick={onCancel}>
            Cancel <Keycap keys="Esc" />
          </Action>
          <Box
            onKeyDownCapture={(event) => {
              // The shared confirm hook handles deliberate Mod+Enter first.
              // Neither a native button's Enter nor Space may send.
              if (
                ["Enter", "NumpadEnter", "Space"].includes(event.code) ||
                event.key === "Enter" ||
                event.key === " "
              )
                event.preventDefault();
            }}
          >
            <Action variant="primary" onClick={onConfirm}>
              {isDelegated ? "Send relay approval" : "Send approval"} <Keycap keys="⌘↵" />
            </Action>
          </Box>
        </DesktopModalFooter>
      }
    >
      <DesktopModalBody>
        <Stack data-doc-quick-approve gap={1} sx={{ overflowWrap: "anywhere" }}>
          <Text>
            {isDelegated ? "Send to (Planner): " : "Originating session: "}
            {target?.title || intent.sessionId}
          </Text>
          {target?.title && <Text tone="muted">{intent.sessionId}</Text>}
          {isDelegated && intent.sourceSessionId && (
            <Text>
              Approves: {intent.path}
              {provenanceLabel ? ` in ${provenanceLabel}` : ""} ({source?.title || intent.sourceSessionId})
            </Text>
          )}
          {resume && (
            <Notice compact tone="neutral">
              Sending will resume this session
            </Notice>
          )}
          {!isDelegated && <Text>{intent.path}</Text>}
          {(snapshot.docId || snapshot.messageId) && (
            <Text tone="muted">
              Ref: {[snapshot.docId, snapshot.messageId].filter(Boolean).join(" / ")}
            </Text>
          )}
          <Text tone="muted">Revision: {snapshot.revisionLabel ?? snapshot.revision}</Text>
          {snapshot.revisionLabel && snapshot.revisionLabel !== snapshot.revision && (
            <Text>{snapshot.revision}</Text>
          )}
          {(snapshot.canonicalDigest ?? snapshot.spec?.digest ?? snapshot.snapshotSha) && (
            <Text>
              Canonical digest: {snapshot.canonicalDigest ?? snapshot.spec?.digest ?? snapshot.snapshotSha}
            </Text>
          )}
          <Text tone="muted">
            This queues a separate message; unsent composer drafts stay unchanged.
          </Text>
          <Box sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            <Text>{intent.prompt}</Text>
          </Box>
        </Stack>
      </DesktopModalBody>
    </DesktopModal>
  );
}
