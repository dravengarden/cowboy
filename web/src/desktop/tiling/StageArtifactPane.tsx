import { Box, Stack } from "@mui/material";
import { Action, Notice, Text, uiSize } from "../../ui";
import { DesktopArtifactBrowser } from "../artifacts";
import { WorkspaceArtifactReader } from "../artifacts/WorkspaceArtifactReader";
import { textRevision } from "../artifacts/artifactModel";
import { DesktopDocReview } from "../docReview";
import { useDraftDocument, usePlanSurface, useStageMessageDoc } from "./useStageSurfaces";
import { useDesktopStage } from "./stageContext";
import { useState } from "react";
import { useServices } from "../../services";

interface ArtifactPaneProps {
  sessionId: string;
  root: string;
  paneId: import("../stage/tilingStore").PaneSlotId;
  document?: boolean;
  plan?: boolean;
}

/** The Plan tab is a directory (L75); the live ACP plan remains a separate
 * read-only projection of the agent's own plan, not a fabricated workspace file. */
export function StageArtifactPane(props: ArtifactPaneProps) {
  const stage = useDesktopStage();
  const focused = stage.state.focusedPaneId === props.paneId;
  if (props.document && props.root.startsWith("message:"))
    return (
      <StageMessageReview
        key={`${props.sessionId}:${props.root}`}
        sessionId={props.sessionId}
        messageId={props.root.slice("message:".length)}
        focused={focused}
      />
    );
  if (props.document)
    return (
      <StageDocumentFile
        key={`${props.sessionId}:${props.root}`}
        sessionId={props.sessionId}
        path={props.root}
        paneId={props.paneId}
        focused={focused}
      />
    );
  if (props.plan)
    return (
      <StagePlanDirectory
        key={`${props.sessionId}:${props.root}`}
        sessionId={props.sessionId}
        root={props.root}
        focused={focused}
      />
    );
  return (
    <DesktopArtifactBrowser
      key={`${props.sessionId}:${props.root}`}
      sessionId={props.sessionId}
      root={props.root}
      focused={focused}
    />
  );
}

function StagePlanDirectory({
  sessionId,
  root,
  focused,
}: {
  sessionId: string;
  root: string;
  focused: boolean;
}) {
  const plan = usePlanSurface(sessionId);
  const [live, setLive] = useState(false);
  const text =
    plan?.entries
      .map(
        (entry) =>
          `- [${entry.status === "completed" ? "x" : " "}] ${entry.content}${entry.status === "in_progress" ? " (in progress)" : ""}`,
      )
      .join("\n") ?? "";
  return (
    <Stack sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: "hidden" }}>
      {plan && (
        <Box sx={{ px: uiSize(6), py: uiSize(3), flexShrink: 0 }}>
          <Action onClick={() => setLive(!live)}>
            {live ? "Artifact directory" : "Live agent plan"}
          </Action>
        </Box>
      )}
      {live && plan ? (
        <DesktopDocReview
          kind="session_plan"
          docPath={`session:${sessionId}:plan`}
          revision={textRevision(text)}
          text={text}
          sessionId={sessionId}
          focused={focused}
        />
      ) : (
        <DesktopArtifactBrowser sessionId={sessionId} root={root} focused={focused} />
      )}
    </Stack>
  );
}

function StageMessageReview({
  sessionId,
  messageId,
  focused,
}: {
  sessionId: string;
  messageId: string;
  focused: boolean;
}) {
  const text = useStageMessageDoc(sessionId, messageId);
  if (text === null)
    return (
      <Notice tone="neutral">The originating reply is not available in this history window.</Notice>
    );
  return (
    <DesktopDocReview
      kind="message_ref"
      docPath={`reply:${messageId}`}
      revision={textRevision(text)}
      text={text}
      sessionId={sessionId}
      focused={focused}
    />
  );
}

function StageDocumentFile({
  sessionId,
  path,
  focused,
  paneId,
}: {
  sessionId: string;
  path: string;
  focused: boolean;
  paneId: ArtifactPaneProps["paneId"];
}) {
  const stage = useDesktopStage();
  const { clipboard } = useServices();
  return (
    <WorkspaceArtifactReader
      sessionId={sessionId}
      path={path}
      focused={focused}
      copy={(text) => {
        void clipboard.copyText(text);
      }}
      onOpenPath={(next) =>
        stage.showTab(paneId, {
          id: `doc:${sessionId}:${next}`,
          surface: { kind: "doc", sessionId, itemId: next },
        })
      }
    />
  );
}

export function StageDraftReader({
  id,
  paneId,
}: {
  id: string;
  paneId: ArtifactPaneProps["paneId"];
}) {
  const stage = useDesktopStage();
  const snapshot = useDraftDocument(id);
  const doc = snapshot.document;
  return (
    <Stack sx={{ flex: 1, minHeight: 0, minWidth: 0, overflow: "hidden" }}>
      {doc ? (
        <>
          <Box sx={{ px: uiSize(6), py: uiSize(3), flexShrink: 0 }}>
            <Action onClick={() => stage.nav.pick(`draft:${id}`)}>Open Draft editor</Action>
          </Box>
          <DesktopDocReview
            kind="cowboy_draft"
            docPath={`draft:${id}`}
            revision={String(doc.body_revision)}
            text={doc.body}
            focused={stage.state.focusedPaneId === paneId}
            {...(doc.source_session_id ? { sessionId: doc.source_session_id } : {})}
          />
        </>
      ) : (
        <Text tone="muted">{snapshot.error ?? "Opening Draft…"}</Text>
      )}
    </Stack>
  );
}
