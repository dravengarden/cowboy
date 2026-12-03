import type React from "react";
import { Alert, Box, Button, ButtonBase, Chip, Divider, Stack, Typography } from "@mui/material";
import {
  isWorkflowActive,
  type UseWorkflowsResult,
  type WorkflowAgentSummary,
  type WorkflowDetailView,
  type WorkflowEventRecord,
  type WorkflowState,
  type WorkflowSummary,
} from "../useWorkflows";

function stateChipColor(
  state: WorkflowState | string,
): "default" | "primary" | "success" | "warning" | "error" {
  switch (state) {
    case "running":
    case "starting":
      return "primary";
    case "completed":
    case "idle":
      return "success";
    case "cancelling":
    case "stopping":
      return "warning";
    case "failed":
    case "expired":
    case "interrupted":
      return "error";
    default:
      return "default";
  }
}

function WorkflowAgentRow({
  agent,
  onOpenSession,
}: {
  agent: WorkflowAgentSummary;
  onOpenSession: (sessionId: string) => void;
}): React.JSX.Element {
  const title = agent.role || agent.type_name;
  const commitShort = agent.last_head_commit ? agent.last_head_commit.slice(0, 8) : null;
  return (
    <Box
      data-workflow-agent={agent.agent_id}
      sx={{
        px: 1.25,
        py: 0.75,
        border: 1,
        borderColor: "divider",
        borderRadius: 1.5,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 1,
      }}
    >
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
          <Typography variant="body2" fontWeight={600} noWrap>
            {title}
          </Typography>
          <Chip
            size="small"
            color={stateChipColor(agent.state)}
            label={agent.state}
            sx={{ height: 18, fontSize: "0.68rem" }}
          />
          <Chip
            size="small"
            variant="outlined"
            label={agent.workspace_mode}
            sx={{ height: 18, fontSize: "0.68rem" }}
          />
          {agent.phase_name && (
            <Typography variant="caption" color="text.secondary" noWrap>
              {agent.phase_name}
            </Typography>
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" display="block" noWrap>
          {`turns: ${String(agent.turn_count)}`}
          {agent.branch_name ? ` · ${agent.branch_name}` : ""}
          {commitShort ? ` · ${commitShort}` : ""}
          {agent.last_error ? ` · ${agent.last_error}` : ""}
        </Typography>
      </Box>
      <Button
        size="small"
        variant="text"
        onClick={(): void => onOpenSession(agent.session_id)}
        sx={{ flexShrink: 0, minWidth: 0, px: 1, fontSize: "0.75rem" }}
      >
        Open
      </Button>
    </Box>
  );
}

function WorkflowTimeline({ events }: { events: readonly WorkflowEventRecord[] }): React.JSX.Element {
  if (events.length === 0) {
    return (
      <Typography variant="caption" color="text.secondary">
        No phase or log events recorded yet.
      </Typography>
    );
  }
  return (
    <Stack spacing={0.5} data-workflow-events>
      {events.map((ev) => (
        <Stack key={ev.seq} direction="row" spacing={0.75} alignItems="baseline">
          <Chip
            size="small"
            variant="outlined"
            label={ev.kind}
            sx={{ height: 18, fontSize: "0.65rem", flexShrink: 0 }}
          />
          {ev.phase_name && (
            <Typography variant="caption" fontWeight={600} color="primary.main" noWrap>
              {ev.phase_name}
            </Typography>
          )}
          <Typography
            variant="caption"
            color="text.primary"
            sx={{ fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
          >
            {ev.body}
          </Typography>
        </Stack>
      ))}
    </Stack>
  );
}

function WorkflowDetailSection({
  summary,
  events,
  agents,
  stopping,
  onStop,
  onOpenChildSession,
}: {
  summary: WorkflowSummary;
  events: readonly WorkflowEventRecord[];
  agents: readonly WorkflowAgentSummary[];
  stopping: boolean;
  onStop: () => void;
  onOpenChildSession: (sessionId: string) => void;
}): React.JSX.Element {
  const active = isWorkflowActive(summary.state);
  return (
    <Stack spacing={1.5} sx={{ p: 1.5, overflowY: "auto", flex: 1, minHeight: 0 }}>
      <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
            <Typography variant="subtitle2" fontWeight={700}>
              {summary.description || summary.workflow_id}
            </Typography>
            <Chip
              size="small"
              color={stateChipColor(summary.state)}
              label={summary.state}
              sx={{ height: 20, fontSize: "0.7rem" }}
            />
            {summary.current_phase && (
              <Chip
                size="small"
                variant="outlined"
                label={`phase: ${summary.current_phase}`}
                sx={{ height: 20, fontSize: "0.7rem" }}
              />
            )}
          </Stack>
          <Typography variant="caption" color="text.secondary" display="block" noWrap>
            {summary.workflow_id} · {summary.cwd}
          </Typography>
        </Box>
        {active && (
          <Button
            size="small"
            color="error"
            variant="outlined"
            disabled={stopping}
            onClick={onStop}
          >
            {stopping ? "Stopping…" : "Stop"}
          </Button>
        )}
      </Stack>

      {summary.error_message && (
        <Alert severity="error" sx={{ py: 0.25 }}>
          {summary.error_line !== undefined ? `Line ${String(summary.error_line)}: ` : ""}
          {summary.error_message}
        </Alert>
      )}

      {agents.length > 0 && (
        <Box>
          <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 0.75 }}>
            Child Agents ({String(agents.length)})
          </Typography>
          <Stack spacing={0.75}>
            {agents.map((agent) => (
              <WorkflowAgentRow
                key={agent.agent_id}
                agent={agent}
                onOpenSession={onOpenChildSession}
              />
            ))}
          </Stack>
        </Box>
      )}

      <Divider />
      <Box>
        <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 0.75 }}>
          Phases &amp; Logs ({String(events.length)})
        </Typography>
        <WorkflowTimeline events={events} />
      </Box>

      {summary.output_tail && (
        <>
          <Divider />
          <Box>
            <Typography variant="caption" fontWeight={700} color="text.secondary" display="block" sx={{ mb: 0.5 }}>
              Output{summary.output_truncated ? " (tail)" : ""}
            </Typography>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1,
                borderRadius: 1,
                bgcolor: "action.hover",
                fontFamily: "monospace",
                fontSize: "0.75rem",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                maxHeight: 240,
                overflowY: "auto",
              }}
            >
              {summary.output_tail}
            </Box>
          </Box>
        </>
      )}
    </Stack>
  );
}

export function selectActiveWorkflowView(workflows: UseWorkflowsResult): {
  summary: WorkflowSummary | null;
  detail: WorkflowDetailView | null;
} {
  const selectedId = workflows.selectedId;
  const matchedDetail =
    selectedId && workflows.detail?.workflow.workflow_id === selectedId
      ? workflows.detail
      : null;
  const summary =
    matchedDetail?.workflow ??
    (selectedId
      ? workflows.workflows.find((wf) => wf.workflow_id === selectedId) ?? null
      : null);
  return { summary, detail: matchedDetail };
}

export function WorkflowPanel({
  workflows,
  onOpenChildSession,
}: {
  workflows: UseWorkflowsResult;
  onOpenChildSession: (sessionId: string) => void;
}): React.JSX.Element {
  const { summary: activeSummary, detail: matchedDetail } = selectActiveWorkflowView(workflows);

  if (workflows.workflows.length === 0) {
    return (
      <Box sx={{ p: 2 }} data-workflow-panel-empty>
        {workflows.error && (
          <Alert severity="error" sx={{ mb: 1.5 }}>
            {workflows.error}
          </Alert>
        )}
        <Typography variant="body2" color="text.secondary">
          {workflows.loading ? "Loading workflows…" : "No workflows have run in this session."}
        </Typography>
      </Box>
    );
  }

  return (
    <Box
      data-workflow-panel
      sx={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      {workflows.error && (
        <Alert severity="error" sx={{ mx: 1.25, mt: 1 }}>
          {workflows.error}
        </Alert>
      )}
      {workflows.workflows.length > 1 && (
        <Stack
          direction="row"
          spacing={0.5}
          sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: "divider", overflowX: "auto", flexShrink: 0 }}
        >
          {workflows.workflows.map((wf) => {
            const selected = wf.workflow_id === workflows.selectedId;
            return (
              <ButtonBase
                key={wf.workflow_id}
                onClick={(): void => workflows.selectWorkflow(wf.workflow_id)}
                sx={{
                  px: 1,
                  py: 0.35,
                  borderRadius: 999,
                  border: 1,
                  borderColor: selected ? "primary.main" : "divider",
                  fontSize: "0.75rem",
                  fontWeight: selected ? 700 : 500,
                  flexShrink: 0,
                  gap: 0.5,
                }}
              >
                <span>{wf.description || wf.workflow_id}</span>
                <Chip
                  size="small"
                  color={stateChipColor(wf.state)}
                  label={wf.state}
                  sx={{ height: 16, fontSize: "0.62rem" }}
                />
              </ButtonBase>
            );
          })}
        </Stack>
      )}
      {activeSummary && (
        <WorkflowDetailSection
          summary={activeSummary}
          events={matchedDetail?.events ?? []}
          agents={matchedDetail?.agents ?? []}
          stopping={workflows.busyId === activeSummary.workflow_id}
          onStop={(): void => {
            void workflows.stopWorkflow(activeSummary.workflow_id);
          }}
          onOpenChildSession={onOpenChildSession}
        />
      )}
    </Box>
  );
}
