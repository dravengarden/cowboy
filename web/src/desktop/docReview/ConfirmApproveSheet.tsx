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
  onCancel,
  onConfirm,
}: {
  intent: QuickApprovalIntent;
  session: SessionMeta | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const paper = useRef<HTMLDivElement>(null);
  useConfirmEnter(true, onConfirm, { owner: paper });
  const origin = session?.id === intent.sessionId ? session : undefined;
  const resume = origin && ["exited", "crashed", "interrupted"].includes(origin.status);
  const snapshot = intent.snapshot;
  return (
    <DesktopModal
      open
      title="Approve and send?"
      width={580}
      paperRef={paper}
      onClose={onCancel}
      cockpitHints={[
        { keys: "⌘↵", label: "Approve and send" },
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
              Send approval <Keycap keys="⌘↵" />
            </Action>
          </Box>
        </DesktopModalFooter>
      }
    >
      <DesktopModalBody>
        <Stack data-doc-quick-approve gap={1} sx={{ overflowWrap: "anywhere" }}>
          <Text>Originating session: {origin?.title || intent.sessionId}</Text>
          {origin?.title && <Text tone="muted">{intent.sessionId}</Text>}
          {resume && (
            <Notice compact tone="neutral">
              Sending will resume this session
            </Notice>
          )}
          <Text>{intent.path}</Text>
          {(snapshot.docId || snapshot.messageId) && (
            <Text tone="muted">
              Ref: {[snapshot.docId, snapshot.messageId].filter(Boolean).join(" / ")}
            </Text>
          )}
          <Text tone="muted">Revision: {snapshot.revisionLabel ?? snapshot.revision}</Text>
          {snapshot.revisionLabel && snapshot.revisionLabel !== snapshot.revision && (
            <Text>{snapshot.revision}</Text>
          )}
          {(snapshot.spec?.digest ?? snapshot.snapshotSha) && (
            <Text>Canonical digest: {snapshot.spec?.digest ?? snapshot.snapshotSha}</Text>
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
