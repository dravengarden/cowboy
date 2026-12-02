import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { Close, PlayArrow, Refresh, Send, Stop, WarningAmber } from "@mui/icons-material";
import {
  countSwarmMembers,
  type SwarmMemberRecord,
  type SwarmMemberState,
  type SwarmMessageRecord,
  type SwarmRecord,
  type SwarmRosterCounts,
  type SwarmSenderKind,
  type SwarmTaskRecord,
  type SwarmTaskStatus,
  type UseSwarmResult,
} from "../useSwarm";

function memberStateColor(
  state: SwarmMemberState,
): "success" | "info" | "warning" | "error" | "default" {
  switch (state) {
    case "working":
    case "starting":
      return "info";
    case "waiting":
      return "success";
    case "stopping":
      return "warning";
    case "failed":
      return "error";
    case "killed":
      return "default";
  }
}

function taskStatusColor(status: SwarmTaskStatus): "default" | "info" | "success" | "warning" {
  switch (status) {
    case "pending":
      return "default";
    case "in_progress":
      return "info";
    case "completed":
      return "success";
    case "cancelled":
      return "warning";
  }
}

function senderBadgeLabel(kind: SwarmSenderKind): string {
  switch (kind) {
    case "coordinator":
      return "Coordinator";
    case "worker":
      return "Worker";
    case "owner":
      return "Owner";
    case "system":
      return "System";
  }
}

function SwarmMemberRow({
  member,
  swarmActive,
  busyKey,
  onStop,
  onResume,
  onKill,
  onOpenSession,
}: {
  member: SwarmMemberRecord;
  swarmActive: boolean;
  busyKey: string | null;
  onStop: (memberId: string) => void;
  onResume: (memberId: string) => void;
  onKill: (memberId: string) => void;
  onOpenSession?: ((sessionId: string) => void) | undefined;
}): React.JSX.Element {
  const terminal = member.state === "killed" || member.state === "failed";
  const busy = busyKey !== null;
  return (
    <Box
      data-swarm-member={member.member_id}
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
      <Stack spacing={0.25} sx={{ minWidth: 0, flex: 1 }}>
        <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
          <Typography
            variant="body2"
            fontWeight={650}
            noWrap
            onClick={onOpenSession ? (): void => onOpenSession(member.session_id) : undefined}
            sx={
              onOpenSession
                ? { cursor: "pointer", "&:hover": { textDecoration: "underline" } }
                : undefined
            }
          >
            @{member.name}
          </Typography>
          <Chip
            size="small"
            label={member.state}
            color={memberStateColor(member.state)}
            sx={{ height: 20, fontSize: "0.7rem" }}
          />
          {member.held && !terminal && (
            <Chip
              size="small"
              label="held"
              color="warning"
              variant="outlined"
              sx={{ height: 20, fontSize: "0.7rem" }}
            />
          )}
          <Chip
            size="small"
            variant="outlined"
            label={`d${String(member.depth)} · ${member.enable_write_tools ? "RW" : "RO"} · ${member.workspace_mode}`}
            sx={{ height: 20, fontSize: "0.68rem" }}
          />
          <Typography variant="caption" color="text.secondary">
            {String(member.turn_count)} turns
          </Typography>
        </Stack>
        {member.last_error && (
          <Typography variant="caption" color="error" noWrap title={member.last_error}>
            {member.last_error}
          </Typography>
        )}
      </Stack>
      {swarmActive && !terminal && (
        <Stack direction="row" spacing={0.25} flexShrink={0}>
          {member.held ? (
            <Tooltip title="Resume member">
              <span>
                <IconButton
                  size="small"
                  aria-label={`Resume ${member.name}`}
                  disabled={busy}
                  onClick={(): void => onResume(member.member_id)}
                >
                  <PlayArrow fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          ) : (
            <Tooltip title="Stop and hold member">
              <span>
                <IconButton
                  size="small"
                  aria-label={`Stop ${member.name}`}
                  disabled={busy}
                  onClick={(): void => onStop(member.member_id)}
                >
                  <Stop fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          )}
          <Tooltip title="Kill member">
            <span>
              <IconButton
                size="small"
                color="error"
                aria-label={`Kill ${member.name}`}
                disabled={busy}
                onClick={(): void => onKill(member.member_id)}
              >
                <Close fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      )}
    </Box>
  );
}

function SwarmTaskList({ tasks }: { tasks: readonly SwarmTaskRecord[] }): React.JSX.Element | null {
  if (tasks.length === 0) return null;
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>
        TASKS ({String(tasks.length)})
      </Typography>
      {tasks.map((task) => (
        <Box
          key={task.task_id}
          sx={{ px: 1, py: 0.6, border: 1, borderColor: "divider", borderRadius: 1 }}
        >
          <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
            <Chip
              size="small"
              label={task.status}
              color={taskStatusColor(task.status)}
              sx={{ height: 18, fontSize: "0.68rem" }}
            />
            <Typography variant="caption" fontWeight={650}>
              {task.title}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              #{task.channel}
            </Typography>
            {task.claimed_by_name && (
              <Typography variant="caption" color="text.secondary">
                · @{task.claimed_by_name}
              </Typography>
            )}
          </Stack>
          {task.result_summary && (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", mt: 0.25 }}
            >
              {task.result_summary}
            </Typography>
          )}
        </Box>
      ))}
    </Stack>
  );
}

function SwarmMessageFeed({
  messages,
}: {
  messages: readonly SwarmMessageRecord[];
}): React.JSX.Element {
  if (messages.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
        No board messages yet.
      </Typography>
    );
  }
  return (
    <Stack spacing={0.75}>
      {messages.map((msg) => (
        <Box
          key={msg.seq}
          data-swarm-message-seq={msg.seq}
          sx={{
            px: 1.25,
            py: 0.75,
            borderRadius: 1.5,
            bgcolor: msg.sender_kind === "owner" ? "action.selected" : "action.hover",
          }}
        >
          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ mb: 0.35 }}>
            <Typography variant="caption" color="text.secondary">
              #{String(msg.seq)}
            </Typography>
            <Chip
              size="small"
              variant="outlined"
              label={senderBadgeLabel(msg.sender_kind)}
              sx={{ height: 18, fontSize: "0.66rem" }}
            />
            <Typography variant="caption" fontWeight={700}>
              {msg.sender_name}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              #{msg.channel}
            </Typography>
          </Stack>
          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {msg.body}
          </Typography>
        </Box>
      ))}
    </Stack>
  );
}

function SwarmOwnerComposer({
  channels,
  members,
  busy,
  onSend,
}: {
  channels: readonly string[];
  members: readonly SwarmMemberRecord[];
  busy: boolean;
  onSend: (body: string, channel: string) => Promise<boolean>;
}): React.JSX.Element {
  const [channel, setChannel] = useState(channels[0] ?? "main");
  const [draft, setDraft] = useState("");
  const activeNames = members
    .filter((m) => m.state !== "killed" && m.state !== "failed")
    .map((m) => m.name);

  const submit = async (): Promise<void> => {
    const ok = await onSend(draft, channel);
    if (ok) setDraft("");
  };

  return (
    <Stack spacing={0.75} sx={{ pt: 1, borderTop: 1, borderColor: "divider" }}>
      <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap">
        {channels.map((ch) => (
          <Chip
            key={ch}
            size="small"
            clickable
            label={`#${ch}`}
            color={channel === ch ? "primary" : "default"}
            variant={channel === ch ? "filled" : "outlined"}
            onClick={(): void => setChannel(ch)}
            sx={{ height: 22, fontSize: "0.72rem" }}
          />
        ))}
        {activeNames.map((name) => (
          <Chip
            key={name}
            size="small"
            clickable
            variant="outlined"
            label={`@${name}`}
            onClick={(): void =>
              setDraft((prev) => `${prev}${prev.endsWith(" ") || prev === "" ? "" : " "}@${name} `)
            }
            sx={{ height: 22, fontSize: "0.72rem" }}
          />
        ))}
      </Stack>
      <Stack direction="row" spacing={0.75} alignItems="flex-end">
        <TextField
          size="small"
          fullWidth
          multiline
          maxRows={4}
          placeholder={`Message #${channel} (use @name to target a worker)...`}
          value={draft}
          disabled={busy}
          onChange={(e): void => setDraft(e.target.value)}
          onKeyDown={(e): void => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <Button
          variant="contained"
          size="small"
          disabled={busy || draft.trim().length === 0}
          endIcon={<Send fontSize="small" />}
          onClick={(): void => {
            void submit();
          }}
        >
          Send
        </Button>
      </Stack>
    </Stack>
  );
}

function SwarmHeader({
  record,
  counts,
  isActive,
  loading,
  busy,
  onRefresh,
  onClose,
}: {
  record: SwarmRecord;
  counts: SwarmRosterCounts;
  isActive: boolean;
  loading: boolean;
  busy: boolean;
  onRefresh: () => void;
  onClose: () => void;
}): React.JSX.Element {
  return (
    <Stack
      direction="row"
      alignItems="center"
      justifyContent="space-between"
      spacing={1}
      flexWrap="wrap"
    >
      <Stack direction="row" alignItems="center" spacing={0.75} flexWrap="wrap">
        <Typography variant="subtitle2" fontWeight={700}>
          {record.title || "Swarm"}
        </Typography>
        <Chip
          size="small"
          label={record.state}
          color={isActive ? "primary" : "default"}
          sx={{ height: 20, fontSize: "0.7rem" }}
        />
        <Typography variant="caption" color="text.secondary">
          {String(counts.active)} active · {String(counts.waiting)} waiting ·{" "}
          {String(record.total_wakeups)}/{String(record.max_total_wakeups)} wakeups
        </Typography>
      </Stack>
      <Stack direction="row" spacing={0.5} alignItems="center">
        <Tooltip title="Refresh Swarm">
          <span>
            <IconButton size="small" disabled={loading} onClick={onRefresh}>
              <Refresh fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        {isActive && (
          <Button size="small" color="error" variant="outlined" disabled={busy} onClick={onClose}>
            Close Swarm
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

function SwarmBoardSection({
  channels,
  channelFilter,
  messages,
  onChannelFilterChange,
}: {
  channels: readonly string[];
  channelFilter: string | undefined;
  messages: readonly SwarmMessageRecord[];
  onChannelFilterChange: (channel: string | undefined) => void;
}): React.JSX.Element {
  return (
    <Stack spacing={0.75}>
      <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap">
        <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ mr: 0.5 }}>
          BOARD
        </Typography>
        <Chip
          size="small"
          clickable
          label="All"
          variant={channelFilter === undefined ? "filled" : "outlined"}
          color={channelFilter === undefined ? "primary" : "default"}
          onClick={(): void => onChannelFilterChange(undefined)}
          sx={{ height: 20, fontSize: "0.7rem" }}
        />
        {channels.map((ch) => (
          <Chip
            key={ch}
            size="small"
            clickable
            label={`#${ch}`}
            variant={channelFilter === ch ? "filled" : "outlined"}
            color={channelFilter === ch ? "primary" : "default"}
            onClick={(): void => onChannelFilterChange(ch)}
            sx={{ height: 20, fontSize: "0.7rem" }}
          />
        ))}
      </Stack>
      <SwarmMessageFeed messages={messages} />
    </Stack>
  );
}

type PendingSwarmConfirm = { kind: "kill"; member: SwarmMemberRecord } | { kind: "close" };

function SwarmConfirmBanner({
  confirm,
  busy,
  onCancel,
  onConfirm,
}: {
  confirm: PendingSwarmConfirm;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}): React.JSX.Element {
  const details =
    confirm.kind === "kill"
      ? `Kill @${confirm.member.name} (${confirm.member.member_id})? This permanently stops the worker and deletes its worktree${confirm.member.workspace_path ? ` (${confirm.member.workspace_path})` : ""}${confirm.member.branch_name ? ` on branch ${confirm.member.branch_name}` : ""}.`
      : "Close this Swarm? All remaining live workers will be killed, their worktrees removed, and pending tasks cancelled.";
  return (
    <Alert
      severity="error"
      data-swarm-confirm={confirm.kind}
      sx={{ py: 0.5 }}
      action={
        <Stack direction="row" spacing={0.5} alignItems="center">
          <Button size="small" color="inherit" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button
            size="small"
            color="error"
            variant="contained"
            disabled={busy}
            onClick={onConfirm}
          >
            {confirm.kind === "kill" ? "Confirm Kill" : "Confirm Close"}
          </Button>
        </Stack>
      }
    >
      <Typography variant="caption" component="div" sx={{ wordBreak: "break-word" }}>
        {details}
      </Typography>
    </Alert>
  );
}

export function SwarmPanel({
  swarm,
  channelFilter,
  onChannelFilterChange,
  onOpenMemberSession,
}: {
  swarm: UseSwarmResult;
  channelFilter: string | undefined;
  onChannelFilterChange: (channel: string | undefined) => void;
  onOpenMemberSession?: ((sessionId: string) => void) | undefined;
}): React.JSX.Element {
  const [pendingConfirm, setPendingConfirm] = useState<PendingSwarmConfirm | null>(null);
  const view = swarm.status;
  const record = view?.swarm ?? null;
  if (!record || !view) {
    return (
      <Box sx={{ p: 3, color: "text.secondary" }}>
        <Typography variant="body2">No active Swarm in this session.</Typography>
      </Box>
    );
  }
  const counts = countSwarmMembers(view.members);
  const channels = view.visible_channels.length > 0 ? view.visible_channels : ["main"];
  const isActive = record.state === "active";

  const executeConfirmed = (): void => {
    const current = pendingConfirm;
    setPendingConfirm(null);
    if (!current) return;
    if (current.kind === "kill") {
      void swarm.killMember(current.member.member_id);
    } else {
      void swarm.closeSwarm();
    }
  };

  return (
    <Box
      data-swarm-panel={record.swarm_id}
      sx={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        p: 1.5,
        gap: 1.25,
      }}
    >
      <SwarmHeader
        record={record}
        counts={counts}
        isActive={isActive}
        loading={swarm.loading}
        busy={swarm.busyKey !== null}
        onRefresh={swarm.refresh}
        onClose={(): void => setPendingConfirm({ kind: "close" })}
      />
      {pendingConfirm && (
        <SwarmConfirmBanner
          confirm={pendingConfirm}
          busy={swarm.busyKey !== null}
          onCancel={(): void => setPendingConfirm(null)}
          onConfirm={executeConfirmed}
        />
      )}
      {record.write_fence && (
        <Alert severity="warning" icon={<WarningAmber fontSize="small" />} sx={{ py: 0.25 }}>
          Write fence active — writable workers are paused while Coordinator is in plan/restricted
          mode.
        </Alert>
      )}
      {swarm.error && (
        <Alert severity="error" sx={{ py: 0.25 }}>
          {swarm.error}
        </Alert>
      )}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: 1.25,
        }}
      >
        <Stack spacing={0.5}>
          <Typography variant="caption" color="text.secondary" fontWeight={700}>
            ROSTER ({String(view.members.length)})
          </Typography>
          {view.members.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No workers spawned yet.
            </Typography>
          ) : (
            view.members.map((member) => (
              <SwarmMemberRow
                key={member.member_id}
                member={member}
                swarmActive={isActive}
                busyKey={swarm.busyKey}
                onStop={(id): void => {
                  void swarm.stopMember(id);
                }}
                onResume={(id): void => {
                  void swarm.resumeMember(id);
                }}
                onKill={(): void => setPendingConfirm({ kind: "kill", member })}
                onOpenSession={onOpenMemberSession}
              />
            ))
          )}
        </Stack>
        <SwarmTaskList tasks={view.tasks} />
        <Divider />
        <SwarmBoardSection
          channels={channels}
          channelFilter={channelFilter}
          messages={swarm.messages}
          onChannelFilterChange={onChannelFilterChange}
        />
      </Box>
      {isActive && (
        <SwarmOwnerComposer
          channels={channels}
          members={view.members}
          busy={swarm.busyKey !== null}
          onSend={swarm.postMessage}
        />
      )}
    </Box>
  );
}
