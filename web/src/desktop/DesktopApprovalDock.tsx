import { ScrollEdges } from "@cowboy/app-shell";
import AccountTree from "@mui/icons-material/AccountTree";
import HelpOutlineRounded from "@mui/icons-material/HelpOutlineRounded";
import WarningAmberRounded from "@mui/icons-material/WarningAmberRounded";
import { Box, Stack, Typography } from "@mui/material";
import { useLayoutEffect } from "react";
import { agentLabel } from "../agentTools";
import { claimApprovalDock } from "../approvalDockStore";
import {
  type CallApproval,
  type CallApprovalDecision,
  callApprovalReason,
  callApprovalTitle,
  useCallApproval,
  useCallApprovalAnswer,
} from "../callApproval";
import { composerTimelineSlice, sameComposerTimelineSlice } from "../composerTimelineSlice";
import type { PendingPermission } from "../derive";
import {
  elicitationChoiceOf,
  ElicitationFields,
  permissionFallbackChoices,
  useElicitationForm,
} from "../ElicitationFields";
import { usePermissionResponse } from "../permissionResponse";
import { useStoreSelector } from "../store";
import { desktopSize } from "../surface/desktopSize";

const MONOSPACE = "ui-monospace, SFMono-Regular, Menlo, monospace";

import { type DesktopApprovalDockChoice, DesktopApprovalDockView } from "./DesktopApprovalDockView";
export { DesktopApprovalDockView, type DesktopApprovalDockChoice } from "./DesktopApprovalDockView";

/**
 * The Conversation pane's approval dock (FOCUS.md "Approvals"). A blocked
 * agent's question is answered where its output is read: docked under the
 * transcript at the pane's full width, outside the scroll area, so it neither
 * scrolls away nor moves while output streams above it. It claims the session
 * so the Composer does not also draw its overlay.
 */
export function DesktopApprovalDock({
  sessionId,
}: {
  sessionId: string;
}): React.JSX.Element | null {
  useLayoutEffect(() => claimApprovalDock(sessionId), [sessionId]);
  const timeline = useStoreSelector(
    (snapshot) => composerTimelineSlice(snapshot.timelines.get(sessionId)),
    sameComposerTimelineSlice,
  );
  const callApproval = useCallApproval(sessionId);
  // A tool permission outranks an agent call, as in the Composer.
  if (timeline.pendingPermission) {
    return (
      <DesktopPermissionDock
        key={timeline.pendingPermission.requestId}
        item={timeline.pendingPermission}
        waiting={timeline.pendingPermissionCount}
        sessionId={sessionId}
      />
    );
  }
  if (callApproval) {
    return <CallApprovalDock approval={callApproval} sessionId={sessionId} />;
  }
  return null;
}

/** One request's dock; keyed by request so each starts unanswered. */
export function DesktopPermissionDock({
  item,
  waiting,
  sessionId,
}: {
  item: PendingPermission;
  waiting: number;
  sessionId: string;
}): React.JSX.Element {
  const response = usePermissionResponse(sessionId, item.requestId);
  const question = item.requestKind === "question";
  const form = useElicitationForm(item.requestId, item.elicitation, response.respond);
  const firstAllow = item.options.findIndex(
    (option) => !option.kind.toLowerCase().startsWith("reject"),
  );
  const rawChoices = item.elicitation
    ? form.choices
    : permissionFallbackChoices(item.options, item.invalidElicitation, response.respond);
  const choices: DesktopApprovalDockChoice[] = rawChoices.map((choice, index) => ({
    id: choice.id,
    label: choice.label,
    reject: choice.reject,
    primary: item.elicitation ? !choice.reject : !item.invalidElicitation && index === firstAllow,
    disabled: choice.disabled,
    run: choice.run,
  }));
  return (
    <DesktopApprovalDockView
      kind="permission"
      sessionId={sessionId}
      approvalTarget={
        item.subagentId ? `subagent:${item.subagentId}` : `permission:${item.requestId}`
      }
      approvalRequest={`${item.requestId}:${String(item.seq)}`}
      region={item.elicitation ? "conversation.approval" : undefined}
      promptKey={`permission:${item.requestId}:${String(item.seq)}`}
      tone={question ? "primary" : "warning"}
      icon={
        question ? (
          <HelpOutlineRounded sx={{ fontSize: desktopSize(16) }} />
        ) : (
          <WarningAmberRounded sx={{ fontSize: desktopSize(16) }} />
        )
      }
      title={question ? "Answer needed" : "Permission required"}
      detail={
        [
          item.subagent ? `Asked by subagent ${item.subagent}` : null,
          waiting > 1 ? `1 of ${String(waiting)} waiting` : null,
        ]
          .filter((part) => part !== null)
          .join(" · ") || null
      }
      choices={choices}
      busyId={
        response.busy
          ? item.elicitation
            ? elicitationChoiceOf(response.optionId)
            : response.optionId
          : null
      }
      notice={response.notice}
      noticeTone={response.phase === "unsent" ? "error" : "warning"}
    >
      {item.elicitation ? (
        <ElicitationFields
          elicitation={item.elicitation}
          values={form.values}
          setValue={form.setValue}
          disabled={response.busy}
          seenKey={`${sessionId}:${item.seq}:${item.requestId}`}
        />
      ) : (
        <Box
          component="pre"
          data-desktop-approval-subject
          sx={{
            m: 0,
            px: 1,
            py: 0.75,
            maxHeight: "min(30vh, 260px)",
            overflow: "auto",
            borderRadius: 1,
            bgcolor: "action.hover",
            // A command is read character by character before it is allowed.
            fontFamily: question ? "inherit" : MONOSPACE,
            fontSize: desktopSize(12.5),
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
            userSelect: "text",
          }}
        >
          {item.title}
          <ScrollEdges />
        </Box>
      )}
    </DesktopApprovalDockView>
  );
}

const CALL_DECISIONS: readonly CallApprovalDecision[] = ["once", "session", "decline"];

function CallApprovalDock({
  approval,
  sessionId,
}: {
  approval: CallApproval;
  sessionId: string;
}): React.JSX.Element {
  const { busy, failure, answer } = useCallApprovalAnswer(sessionId, approval);
  const labels: Record<CallApprovalDecision, string> = {
    once: approval.requests === 1 ? "Allow once" : "Allow these calls",
    session: "Allow for this session",
    decline: "Decline",
  };
  const choices: DesktopApprovalDockChoice[] = CALL_DECISIONS.map((decision) => ({
    id: decision,
    label: labels[decision],
    reject: decision === "decline",
    primary: decision === "once",
    run: () => answer(decision),
  }));
  const shown = approval.items.slice(0, 3);
  const more = approval.requests - shown.length;
  return (
    <DesktopApprovalDockView
      kind="call"
      sessionId={sessionId}
      approvalTarget={`approval:${approval.request_ids?.join(",") ?? String(approval.prompt_revision ?? 0)}`}
      approvalRequest={`${String(approval.prompt_revision ?? 0)}:${(approval.request_ids ?? []).join(",")}`}
      promptKey={`call:${String(approval.prompt_revision ?? "")}:${String(approval.requests)}:${(approval.request_ids ?? []).join(",")}`}
      tone="primary"
      icon={<AccountTree sx={{ fontSize: desktopSize(16) }} />}
      title={callApprovalTitle(approval)}
      detail={null}
      choices={choices}
      busyId={busy}
      notice={failure}
      noticeTone="error"
    >
      <Typography variant="caption" sx={{ color: "text.secondary" }}>
        {callApprovalReason(approval)} Calls start read-only reviewers and use tokens.
      </Typography>
      <Stack
        component="ul"
        spacing={0.25}
        sx={{
          m: 0,
          mt: 0.5,
          px: 1,
          py: 0.5,
          listStyle: "none",
          borderRadius: 1,
          bgcolor: "action.hover",
          fontSize: desktopSize(12.5),
        }}
      >
        {shown.map((item, index) => (
          <Box component="li" key={index} sx={{ display: "flex", gap: 1, minWidth: 0 }}>
            <Box component="span" sx={{ fontWeight: 650, flexShrink: 0 }}>
              {agentLabel(item.agent)}
            </Box>
            <Box
              component="span"
              sx={{
                color: "text.secondary",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {item.purpose.replace("_", " ")} · {item.summary}
            </Box>
          </Box>
        ))}
        {more > 0 && (
          <Box component="li" sx={{ color: "text.secondary" }}>
            +{more} more
          </Box>
        )}
      </Stack>
    </DesktopApprovalDockView>
  );
}
