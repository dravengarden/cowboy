import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  alpha,
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
  useTheme,
} from "@mui/material";
import { Add, DeleteOutline, DriveFileMoveOutlined, ExpandMore, Stop, WarningAmberRounded } from "@mui/icons-material";
import preview from "../../../.storybook/preview";
import {
  ApprovalChoiceButtons,
  BackgroundTasksBarView,
  ConfirmSheet,
  DeliveryPicker,
  DesktopApprovalDockView,
  DesktopLeaderMenuView,
  DesktopModal,
  DesktopModalBody,
  DesktopModalFooter,
  DesktopPromptBufferBar,
  DesktopShortcutBar,
  DesktopStatusLineView,
  DesktopWorkViewTabs,
  DraftDestinationModal,
  ReviewChangesList,
  entryKey,
  MessageBubble,
  PlanDock,
  ProviderMark,
  ProviderQuotaStatusRow,
  ProviderSurface,
  RunConfigurationDialogView,
  SessionActionBadgeView,
  SessionMachineBadge,
  SessionObligationBadgeView,
  SessionRowTitleView,
  Sheet,
  ShortcutKeycap,
  StatusChip,
  ThoughtCard,
  ToolCard,
  UsageGroupedSegment,
  type DesktopShortcutGroup,
  type RenderItem,
} from "@cowboy/web/components";
import type { ConfigOption, PlanEntry, SessionMeta } from "@cowboy/web/protocol";
import type { TaskSummary } from "@cowboy/web/backgroundTasks";
import {
  type RunConfigDraft,
  runConfigDraftChanges,
  runConfigDraftEdit,
  withRunConfigDraft,
} from "@cowboy/web/runConfigPresets";
import { currentOptionName } from "@cowboy/web/desktop/runConfigOptions";
import type { UsageAccountCard } from "@cowboy/web/usageAccounts";
import type { UsageWidgetGroup } from "@cowboy/web/usageWidget";
import type { DesktopWorkView } from "@cowboy/web/desktop/review/desktopWorkView";
import type { DesktopReviewChanges } from "@cowboy/web/desktop/review/useDesktopReviewChanges";
import { groupGitChanges, reviewQueue } from "@cowboy/web/review/gitReviewModel";
import type { SessionFoldersValue } from "@cowboy/web/sessionFolders";
import type { DeliveryOptions } from "@cowboy/web/deliveryPolicy";
import { desktopFocusBoundary, desktopFocusFill } from "@cowboy/web/theme";
import { DEFAULT_HOST_CONTEXT, PROVIDER_MANIFESTS } from "../../fixtures/providers";

type ProviderKey = "antigravity" | "claudeCode" | "codex";
type PaneId = "sessions" | "prompt" | "conversation";
type ToolItem = Extract<RenderItem, { kind: "tool" }>;

interface ChatEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
}

interface DraftEntry {
  id: string;
  text: string;
  savedAt: string;
}

interface DemoSession {
  id: string;
  title: string;
  repo: string;
  branch: string;
  machine: string;
  providerKey: ProviderKey;
  providerSlug: string;
  status: "Doing" | "Done";
  model: string;
  effort: string;
  usagePct: number;
  prompt: string;
  thoughtText: string;
  thoughtFinished: boolean;
  messages: readonly ChatEntry[];
  tools: readonly ToolItem[];
  drafts: readonly DraftEntry[];
}

const PROVIDER_MODELS: Record<ProviderKey, readonly string[]> = {
  antigravity: ["gemini-3.1-pro", "gemini-3.1-flash", "claude-sonnet-4-6"],
  claudeCode: ["claude-opus-4-7", "claude-sonnet-4-6", "claude-haiku-4-5"],
  codex: ["gpt-5.4", "gpt-5.4-mini", "o4-mini"],
};

const EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const;

const PROVIDER_SLUGS: Record<ProviderKey, string> = {
  antigravity: "antigravity",
  claudeCode: "claude-code",
  codex: "codex",
};

const FIXED_USAGE_NOW = Date.UTC(2026, 11, 1, 13, 30, 0);
const ANTIGRAVITY_USAGE_GROUPS: readonly UsageWidgetGroup[] = [
  {
    id: "gemini",
    label: "Gemini",
    binding: { periodLabel: "5h", remaining: 62, resetsAt: FIXED_USAGE_NOW + 2 * 3600_000 },
    windows: [
      { periodLabel: "5h", remaining: 62, resetsAt: FIXED_USAGE_NOW + 2 * 3600_000 },
      { periodLabel: "Weekly", remaining: 84, resetsAt: FIXED_USAGE_NOW + 3 * 86400_000 },
    ],
  },
  {
    id: "claude",
    label: "Claude",
    binding: { periodLabel: "5h", remaining: 39, resetsAt: FIXED_USAGE_NOW + 90 * 60_000 },
    windows: [
      { periodLabel: "5h", remaining: 39, resetsAt: FIXED_USAGE_NOW + 90 * 60_000 },
      { periodLabel: "Weekly", remaining: 58, resetsAt: FIXED_USAGE_NOW + 2 * 86400_000 },
    ],
  },
];
const DEMO_USAGE_ACCOUNT = { id: "acct-ag", title: "Antigravity · Draven" } as unknown as UsageAccountCard;

function makeDemoTasks(session: DemoSession): readonly TaskSummary[] {
  if (session.status !== "Doing") return [];
  const isPasskey = session.id === "s3";
  return [{
    key: isPasskey ? "call:passkey-review" : "subagent:ui-audit",
    source: isPasskey ? "call" : "subagent",
    title: isPasskey ? "Passkey biometric boundary check" : "Verify 44px touch targets",
    subtitle: isPasskey ? "codex · waiting" : "claude-code · 28s",
    group: isPasskey ? "needs_you" : "active",
    chip: isPasskey ? "Needs you" : "Working",
    attention: isPasskey ? "needs_you" : "none",
    parentKey: null,
    childAttention: 0,
    childCount: 0,
    canStop: !isPasskey,
    anchorSeq: 12,
    health: null,
    pendingRequests: isPasskey ? 1 : 0,
    sortAt: 1,
    diag: { source: isPasskey ? "call" : "subagent", entity: session.id, execution: "exec-1", incarnation: "inc-1", sourceRevision: "1", observedSeq: 12, anchorSeq: 12, reconciledBy: "live", reconciledAt: 0 },
  }];
}

function toDemoSessionMeta(session: DemoSession): SessionMeta {
  return {
    id: session.id,
    provider: session.providerSlug,
    cwd: `/srv/storage/fast0/agent/worktrees/${session.repo}/${session.branch}`,
    workspace_name: session.repo,
    title: session.title,
    status: session.status === "Doing" ? "busy" : "running",
    machine_id: session.machine,
    execution_binding: { machine_id: session.machine, machine_name: session.machine, remote: session.machine !== "hawk" },
  };
}

function buildDemoConfigOptions(session: DemoSession): readonly ConfigOption[] {
  return [
    {
      id: "model",
      name: "Model",
      category: "model",
      currentValue: session.model,
      options: PROVIDER_MODELS[session.providerKey].map((m) => ({ value: m, name: m })),
    },
    {
      id: "reasoning_effort",
      name: "Reasoning Effort",
      category: "thought_level",
      currentValue: session.effort,
      options: EFFORT_LEVELS.map((l) => ({ value: l, name: l })),
    },
  ];
}

const DEMO_COCKPIT_FOLDERS: SessionFoldersValue = {
  folders: [
    { id: "f-columbus", name: "Columbus Core", parent: null, position: 0, project: "cowboy" },
    { id: "f-security", name: "Security & Auth", parent: null, position: 1, project: "cardea" },
  ],
  placement: { s1: "f-columbus", s2: "f-columbus", s3: "f-security" },
};

const DEMO_COCKPIT_DELIVERY: DeliveryOptions = {
  target: { worker_epoch: "epoch-1", turn_id: "turn-9" },
  steer: true,
  wrap_up_steering: true,
  wrap_up_queued_supported: true,
  wrap_up_draft_supported: true,
  controls: { version: 2, next_checkpoint: true },
  status: "busy",
  paused: false,
  hold: null,
  policy: { mode: "next_turn", revision: 1 },
};

function buildCockpitReviewChanges(session: DemoSession): DesktopReviewChanges {
  const raw = [
    { path: `web/src/desktop/RunConfigurationDialog.tsx`, status: "modified" as const, staged: true, unstaged: false, fingerprint: "fp-1", additions: 112, deletions: 48 },
    { path: `web/src/SessionDestinationTree.tsx`, status: "modified" as const, staged: false, unstaged: true, fingerprint: "fp-2", additions: 36, deletions: 12 },
    { path: `storybook/src/stories/Prototypes/CowboySurfaces.stories.tsx`, status: "modified" as const, staged: false, unstaged: true, fingerprint: "fp-3", additions: 84, deletions: 21 },
  ];
  const sections = groupGitChanges(raw);
  return {
    sections,
    queue: reviewQueue(sections),
    comparison: null,
    ownerKey: `${session.id}:local`,
    result: { apiVersion: 1, head: session.branch, revision: "rev-1", changes: raw, truncated: false, comparisons: [] },
    comparisonMatched: true,
    dataRevision: 1,
    loading: false,
    error: false,
    bufferMode: "owned",
    setComparison: () => {},
    refresh: () => {},
  };
}

const DEMO_COCKPIT_PLAN: PlanEntry[] = [
  { content: "Extract pure production Views from Desktop & Mobile containers", status: "completed", priority: "high" },
  { content: "Wire real PlanDock, Review, Move Draft Tree & DeliveryPicker", status: "in_progress", priority: "high" },
  { content: "Run full just check-compact & Chrome live verification", status: "pending", priority: "medium" },
];

const INITIAL_SESSIONS: readonly DemoSession[] = [
  {
    id: "s1",
    title: "Storybook 11 Cowboy Pilot",
    repo: "cowboy",
    branch: "feat/storybook-11-apple-device",
    machine: "hawk",
    providerKey: "antigravity",
    providerSlug: "antigravity",
    status: "Doing",
    model: "gemini-3.1-pro",
    effort: "high",
    usagePct: 38,
    prompt: "Inspect Cowboy's Desktop 3-pane cockpit density and always-visible Vim shortcuts.",
    thoughtText:
      "Audited Cowboy Desktop 3-pane cockpit + Vim 6 interaction primitives.\n\nRendering real Cowboy components inside Storybook 11 CSF 4 with live Apple Device & Desktop switching...",
    thoughtFinished: false,
    messages: [
      {
        id: "s1-m1",
        role: "user",
        text: "Run `just verify` and confirm iPhone 18 Pro safe areas and 44px touch targets pass.",
      },
      {
        id: "s1-m2",
        role: "assistant",
        text: "Verified `402×874` portrait (`safe-area` 62 / 0 / 34 / 0) and `874×402` landscape. Zero horizontal overflow and all bottom dock controls exceed `44×44px`.",
      },
    ],
    tools: [
      {
        kind: "tool",
        key: "s1-tool-1",
        id: "s1-tc-1",
        toolName: "Bash",
        toolKind: "execute",
        title: "nix develop -c just check-compact",
        status: "completed",
        rawInput: { command: "nix develop -c just check-compact" },
        content: [
          {
            type: "text",
            text: "web: typecheck (TS 7) OK\nweb: vitest (142 passed) OK\nstructure-ratchet: OK\nlogs-conformance (post, exit 0)",
          },
        ],
      },
    ],
    drafts: [
      {
        id: "s1-d1",
        text: "Audit Contrast & Dynamic Type 135% on MobileSessionsDock before merging.",
        savedAt: "14:22",
      },
    ],
  },
  {
    id: "s2",
    title: "Remove html_app & ux-pack",
    repo: "cowboy",
    branch: "chore/remove-html-app",
    machine: "hawk",
    providerKey: "claudeCode",
    providerSlug: "claude-code",
    status: "Done",
    model: "claude-opus-4-7",
    effort: "high",
    usagePct: 61,
    prompt: "",
    thoughtText:
      "Deleted legacy `html_app/` prototypes and `ux-pack` hooks across 201 files.\n\nRebased onto `origin/main` and verified `just check-compact` with zero regressions.",
    thoughtFinished: true,
    messages: [
      {
        id: "s2-m1",
        role: "user",
        text: "Delete legacy `html_app` files and confirm `just check-compact` stays green.",
      },
      {
        id: "s2-m2",
        role: "assistant",
        text: "Removed `-49,183` lines across 201 files, updated docs index, and pushed `c69ce2d91` to `origin/main`.",
      },
    ],
    tools: [
      {
        kind: "tool",
        key: "s2-tool-1",
        id: "s2-tc-1",
        toolName: "Bash",
        toolKind: "execute",
        title: "git diff --shortstat origin/main",
        status: "completed",
        rawInput: { command: "git diff --shortstat origin/main" },
        content: [
          {
            type: "text",
            text: " 201 files changed, 14 insertions(+), 49197 deletions(-)",
          },
        ],
      },
    ],
    drafts: [],
  },
  {
    id: "s3",
    title: "Cardea macOS Passkey UX",
    repo: "cardea",
    branch: "feat/passkey-sheet",
    machine: "macbook-air",
    providerKey: "codex",
    providerSlug: "codex",
    status: "Doing",
    model: "gpt-5.4",
    effort: "xhigh",
    usagePct: 84,
    prompt: "Check Passkey approval popover latency when resuming from background on iOS 26.",
    thoughtText:
      "Tracing `ASAuthorizationController` handoff timing on cold start vs background resume.\n\nConfirming connection prewarm never bypasses Face ID gating...",
    thoughtFinished: false,
    messages: [
      {
        id: "s3-m1",
        role: "user",
        text: "Measure cold-start prewarm to approval popover latency on iPhone 18 Pro.",
      },
      {
        id: "s3-m2",
        role: "assistant",
        text: "Prewarm socket connects in `68ms` before Face ID prompt; approval payload remains locked until biometric verification completes.",
      },
    ],
    tools: [
      {
        kind: "tool",
        key: "s3-tool-1",
        id: "s3-tc-1",
        toolName: "Bash",
        toolKind: "execute",
        title: "swift test --filter ApprovalPopoverLatencyTests",
        status: "completed",
        rawInput: { command: "swift test --filter ApprovalPopoverLatencyTests" },
        content: [
          {
            type: "text",
            text: "Test Suite 'ApprovalPopoverLatencyTests' passed (4 tests, 0.19s)",
          },
        ],
      },
    ],
    drafts: [
      {
        id: "s3-d1",
        text: "Verify push notification deep-link opens the exact pending approval card.",
        savedAt: "13:45",
      },
    ],
  },
];

function formatToolOutput(tool: ToolItem): string {
  if (!tool.content) return "(no output)";
  if (typeof tool.content === "string") return tool.content;
  if (Array.isArray(tool.content)) {
    if (tool.content.length === 0) return "(no output)";
    return tool.content
      .map((chunk: unknown) =>
        chunk && typeof chunk === "object" && "text" in chunk && typeof (chunk as { text?: unknown }).text === "string"
          ? (chunk as { text: string }).text
          : JSON.stringify(chunk, null, 2),
      )
      .join("\n");
  }
  return JSON.stringify(tool.content, null, 2);
}

function nowTimeLabel(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function MobileAgentPrototype() {
  const [providerKey, setProviderKey] = useState<ProviderKey>("claudeCode");
  const [messages, setMessages] = useState<readonly ChatEntry[]>(INITIAL_SESSIONS[0]!.messages);
  const [tools, setTools] = useState<readonly ToolItem[]>(INITIAL_SESSIONS[0]!.tools);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [providerSheetOpen, setProviderSheetOpen] = useState(false);
  const [inspectedTool, setInspectedTool] = useState<ToolItem | null>(null);
  const [quotaRefreshing, setQuotaRefreshing] = useState(false);
  const [mobilePlanDismissed, setMobilePlanDismissed] = useState(false);
  const [quotaDetails, setQuotaDetails] = useState("5h window 61% used · resets in 2h 14m");
  const streamTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current);
    };
  }, []);

  const manifest = PROVIDER_MANIFESTS[providerKey];

  const handleStop = () => {
    if (streamTimerRef.current !== null) {
      window.clearTimeout(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    setStreaming(false);
  };

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed || streaming) return;
    const now = Date.now();
    setMessages((prev) => [...prev, { id: `u-${now}`, role: "user", text: trimmed }]);
    setDraft("");
    setStreaming(true);
    streamTimerRef.current = window.setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: `${manifest.display.name} verified on iPhone 18 Pro: "${trimmed}"`,
        },
      ]);
      setTools((prev) => [
        ...prev,
        {
          kind: "tool",
          key: `mobile-tool-${Date.now()}`,
          id: `mobile-tc-${Date.now()}`,
          toolName: "Bash",
          toolKind: "execute",
          title: `cowboy probe --provider ${PROVIDER_SLUGS[providerKey]}`,
          status: "completed",
          rawInput: { prompt: trimmed, provider: PROVIDER_SLUGS[providerKey] },
          content: [{ type: "text", text: `OK · ${manifest.display.name} responded in 620ms` }],
        },
      ]);
      setStreaming(false);
      streamTimerRef.current = null;
    }, 650);
  };

  const handleRefreshQuota = async () => {
    setQuotaRefreshing(true);
    await new Promise((resolve) => window.setTimeout(resolve, 450));
    setQuotaDetails(`5h window 61% used · refreshed ${nowTimeLabel()}`);
    setQuotaRefreshing(false);
  };

  return (
    <Box
      sx={{
        height: "100%",
        minHeight: "100%",
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.default",
      }}
    >
      {/* Passive upper header — tap to switch Provider */}
      <Box
        component="header"
        onClick={() => setProviderSheetOpen(true)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setProviderSheetOpen(true);
          }
        }}
        sx={{
          pt: "calc(var(--apple-safe-area-top, 0px) + 8px)",
          px: 2,
          pb: 1,
          borderBottom: 1,
          borderColor: "divider",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1,
          cursor: "pointer",
          "&:active": { bgcolor: "action.hover" },
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <ProviderMark manifest={manifest} size={20} appearance="accentBadge" />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700} noWrap>
              cowboy · storybook-11
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap display="block">
              hawk · {manifest.display.name} · tap to switch
            </Typography>
          </Box>
        </Stack>
        <StatusChip
          label={streaming ? "Doing" : "Done"}
          color={streaming ? "primary" : "success"}
          variant="outlined"
        />
      </Box>

      {/* Reading stream */}
      <Box
        component="main"
        sx={{
          flex: 1,
          overflowY: "auto",
          px: "var(--cowboy-reading-padding, 8px)",
          py: 1.5,
          display: "flex",
          flexDirection: "column",
          gap: 1.25,
        }}
      >
        {messages.map((msg) => (
          <MessageBubble
            key={msg.id}
            role={msg.role}
            provider={PROVIDER_SLUGS[providerKey]}
            desktop={false}
            chunks={[{ type: "text", text: msg.text }]}
          />
        ))}
        {tools.map((tool) => (
          <ToolCard
            key={tool.key}
            item={tool}
            desktop={false}
            selected={inspectedTool?.key === tool.key}
            onOpen={() => setInspectedTool(tool)}
          />
        ))}
        {streaming && (
          <ThoughtCard
            sections={[`Running interactive verification on ${manifest.display.name}...`]}
            streaming
            provider={PROVIDER_SLUGS[providerKey]}
            manifest={manifest}
            desktop={false}
          />
        )}
      </Box>

      {/* Bottom composer — Act Below (>=44px touch targets) */}
      <Box
        component="footer"
        sx={{
          borderTop: 1,
          borderColor: "divider",
          px: 1.5,
          pt: 1,
          pb: "calc(var(--apple-safe-area-bottom, 0px) + var(--apple-keyboard-height, 0px) + 10px)",
          bgcolor: "background.paper",
        }}
      >
        <Stack spacing={0.75}>
          {!mobilePlanDismissed && (
            <PlanDock
              entries={DEMO_COCKPIT_PLAN}
              desktop={false}
              onDismiss={() => setMobilePlanDismissed(true)}
            />
          )}
          <BackgroundTasksBarView
            sessionId="mobile-s1"
            desktop={false}
            tasks={makeDemoTasks(INITIAL_SESSIONS[0]!)}
            onOpen={() => setProviderSheetOpen(true)}
          />
          <ProviderQuotaStatusRow
            displayName={manifest.display.name}
            details={quotaDetails}
            activeTurn={streaming}
            desktop={false}
            refreshing={quotaRefreshing}
            refresh={handleRefreshQuota}
          />
          <Stack direction="row" spacing={1} alignItems="center">
            <TextField
              size="small"
              fullWidth
              placeholder={`Message ${manifest.display.name} on hawk...`}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
            />
            {streaming ? (
              <Button
                variant="outlined"
                color="warning"
                onClick={handleStop}
                sx={{ minHeight: 44, minWidth: 68, textTransform: "none" }}
              >
                Stop
              </Button>
            ) : (
              <Button
                variant="contained"
                onClick={handleSend}
                disabled={!draft.trim()}
                sx={{ minHeight: 44, minWidth: 68, textTransform: "none" }}
              >
                Send
              </Button>
            )}
          </Stack>
        </Stack>
      </Box>

      {/* Provider Switcher Sheet */}
      <Sheet
        open={providerSheetOpen}
        onClose={() => setProviderSheetOpen(false)}
        title="Switch Active Provider"
      >
        <Stack spacing={1} sx={{ p: 2 }}>
          {(["claudeCode", "antigravity", "codex"] as const).map((key) => {
            const m = PROVIDER_MANIFESTS[key];
            const active = key === providerKey;
            return (
              <Paper
                key={key}
                variant="outlined"
                onClick={() => {
                  setProviderKey(key);
                  setProviderSheetOpen(false);
                }}
                sx={{
                  p: 1.5,
                  minHeight: 48,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  borderColor: active ? "primary.main" : "divider",
                  bgcolor: active ? (t) => alpha(t.palette.primary.main, 0.12) : "transparent",
                }}
              >
                <Stack direction="row" spacing={1.25} alignItems="center">
                  <ProviderMark manifest={m} size={20} appearance="accentBadge" />
                  <Box>
                    <Typography variant="body2" fontWeight={700}>
                      {m.display.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {m.display.vendor} · {PROVIDER_MODELS[key][0]}
                    </Typography>
                  </Box>
                </Stack>
                {active && <Chip size="small" color="primary" label="Active" />}
              </Paper>
            );
          })}
        </Stack>
      </Sheet>

      {/* Tool Output Inspector Sheet */}
      <Sheet
        open={inspectedTool !== null}
        onClose={() => setInspectedTool(null)}
        title={inspectedTool ? `${inspectedTool.toolName} · ${inspectedTool.title}` : "Tool Output"}
      >
        {inspectedTool && (
          <Stack spacing={1.5} sx={{ p: 2 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>
              status: {inspectedTool.status} · kind: {inspectedTool.toolKind}
            </Typography>
            <Paper variant="outlined" sx={{ p: 1.25, bgcolor: "background.default" }}>
              <Typography
                component="pre"
                variant="caption"
                sx={{ m: 0, whiteSpace: "pre-wrap", fontFamily: "monospace" }}
              >
                {formatToolOutput(inspectedTool)}
              </Typography>
            </Paper>
          </Stack>
        )}
      </Sheet>
    </Box>
  );
}

function DesktopCockpitPrototype() {
  const theme = useTheme();
  const [sessions, setSessions] = useState<readonly DemoSession[]>(INITIAL_SESSIONS);
  const [activeSessionId, setActiveSessionId] = useState<string>("s1");
  const [focusedPane, setFocusedPane] = useState<PaneId>("prompt");
  const [vimMode, setVimMode] = useState<"normal" | "insert">("normal");
  const [leaderOpen, setLeaderOpen] = useState(false);

  // Modals & sheets
  const [runConfigOpen, setRunConfigOpen] = useState(false);
  const [runConfigDraft, setRunConfigDraft] = useState<RunConfigDraft>({});
  const [discardArmed, setDiscardArmed] = useState(false);
  const [approvalDismissed, setApprovalDismissed] = useState<Record<string, boolean>>({});
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [workView, setWorkView] = useState<DesktopWorkView>("conversation");
  const [movingDraft, setMovingDraft] = useState<DraftEntry | null>(null);
  const [deliveryAnchor, setDeliveryAnchor] = useState<HTMLElement | null>(null);
  const [reviewOpenKey, setReviewOpenKey] = useState<string | undefined>(undefined);
  const [planDismissed, setPlanDismissed] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [usageRefreshing, setUsageRefreshing] = useState(false);
  const [usageUpdatedAt, setUsageUpdatedAt] = useState("just now");
  const [inspectedTool, setInspectedTool] = useState<ToolItem | null>(null);
  const [selectedToolIdx, setSelectedToolIdx] = useState(0);
  const [pendingDeleteDraft, setPendingDeleteDraft] = useState<DraftEntry | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastInsertJRef = useRef<number>(0);
  const streamTimersRef = useRef<Map<string, number>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0]!,
    [sessions, activeSessionId],
  );
  const activeManifest = PROVIDER_MANIFESTS[activeSession.providerKey];

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    const timers = streamTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const updateSession = useCallback(
    (sessionId: string, updater: (session: DemoSession) => DemoSession) => {
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? updater(s) : s)));
    },
    [],
  );

  const savedConfigOptions = useMemo(() => buildDemoConfigOptions(activeSession), [activeSession]);
  const draftConfigOptions = useMemo(
    () => withRunConfigDraft(savedConfigOptions, runConfigDraft),
    [savedConfigOptions, runConfigDraft],
  );
  const draftConfigChanges = useMemo(
    () => runConfigDraftChanges(savedConfigOptions, runConfigDraft),
    [savedConfigOptions, runConfigDraft],
  );
  const savedConfigNames = useMemo(
    () =>
      new Map(
        draftConfigChanges.map(({ configId }) => {
          const saved = savedConfigOptions.find((o) => o.id === configId);
          return [configId, saved ? currentOptionName(saved) : ""] as const;
        }),
      ),
    [draftConfigChanges, savedConfigOptions],
  );

  const openRunConfig = useCallback(() => {
    setLeaderOpen(false);
    setRunConfigDraft({});
    setDiscardArmed(false);
    setRunConfigOpen(true);
  }, []);

  const applyRunConfig = useCallback(() => {
    const nextModel = String(draftConfigOptions.find((o) => o.id === "model")?.currentValue ?? activeSession.model);
    const nextEffort = String(draftConfigOptions.find((o) => o.id === "reasoning_effort")?.currentValue ?? activeSession.effort);
    updateSession(activeSession.id, (s) => ({
      ...s,
      model: nextModel,
      effort: nextEffort,
    }));
    setRunConfigDraft({});
    setDiscardArmed(false);
    setRunConfigOpen(false);
    showToast(`Applied ${nextModel} · ${nextEffort}`);
  }, [activeSession.effort, activeSession.id, activeSession.model, draftConfigOptions, showToast, updateSession]);

  const handleSaveDraft = useCallback(() => {
    const trimmed = activeSession.prompt.trim();
    if (!trimmed) {
      showToast("Prompt is empty — type something before saving a draft");
      return;
    }
    const newDraft: DraftEntry = {
      id: `d-${Date.now()}`,
      text: trimmed,
      savedAt: nowTimeLabel(),
    };
    updateSession(activeSession.id, (s) => ({
      ...s,
      prompt: "",
      drafts: [newDraft, ...s.drafts],
    }));
    setLeaderOpen(false);
    showToast("Saved draft");
  }, [activeSession.id, activeSession.prompt, showToast, updateSession]);

  const handleStop = useCallback(() => {
    const timer = streamTimersRef.current.get(activeSession.id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      streamTimersRef.current.delete(activeSession.id);
    }
    updateSession(activeSession.id, (s) => ({
      ...s,
      status: "Done",
      thoughtFinished: true,
    }));
    showToast("Stopped active turn");
  }, [activeSession.id, showToast, updateSession]);

  const handleSend = useCallback(() => {
    const trimmed = activeSession.prompt.trim();
    if (!trimmed) return;
    const sid = activeSession.id;
    const providerLabel = activeManifest.display.name;
    const existingTimer = streamTimersRef.current.get(sid);
    if (existingTimer !== undefined) window.clearTimeout(existingTimer);

    updateSession(sid, (s) => ({
      ...s,
      prompt: "",
      status: "Doing",
      thoughtText: `Running "${trimmed.slice(0, 72)}" with ${s.model} (${s.effort})...`,
      thoughtFinished: false,
      messages: [...s.messages, { id: `u-${Date.now()}`, role: "user", text: trimmed }],
    }));

    const timer = window.setTimeout(() => {
      updateSession(sid, (s) => ({
        ...s,
        status: "Done",
        thoughtText: `Completed verification on ${s.machine} (${s.model} · ${s.effort}).\n\nAll assertions passed with zero console errors.`,
        thoughtFinished: true,
        usagePct: Math.min(99, s.usagePct + 2),
        messages: [
          ...s.messages,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            text: `${providerLabel} (\`${s.model}\`, effort \`${s.effort}\`) executed your request on \`${s.machine}\`: "${trimmed}"`,
          },
        ],
        tools: [
          ...s.tools,
          {
            kind: "tool",
            key: `tool-${Date.now()}`,
            id: `tc-${Date.now()}`,
            toolName: "Bash",
            toolKind: "execute",
            title: `cowboy run --model ${s.model} --effort ${s.effort}`,
            status: "completed",
            rawInput: { prompt: trimmed, model: s.model, effort: s.effort, machine: s.machine },
            content: [
              {
                type: "text",
                text: `session=${s.id} branch=${s.branch}\nstatus=ok elapsed=680ms`,
              },
            ],
          },
        ],
      }));
      streamTimersRef.current.delete(sid);
    }, 700);

    streamTimersRef.current.set(sid, timer);
  }, [activeManifest.display.name, activeSession.id, activeSession.prompt, updateSession]);

  const handleNewSession = useCallback(() => {
    const idx = sessions.length + 1;
    const providers: readonly ProviderKey[] = ["antigravity", "claudeCode", "codex"];
    const providerKey = providers[idx % providers.length]!;
    const id = `s-${Date.now()}`;
    const next: DemoSession = {
      id,
      title: `Interactive Session #${idx}`,
      repo: "cowboy",
      branch: `feat/prototype-${idx}`,
      machine: "hawk",
      providerKey,
      providerSlug: PROVIDER_SLUGS[providerKey],
      status: "Done",
      model: PROVIDER_MODELS[providerKey][0]!,
      effort: "high",
      usagePct: 24,
      prompt: "",
      thoughtText: `Initialized fresh isolated worktree on hawk with ${PROVIDER_MANIFESTS[providerKey].display.name}.`,
      thoughtFinished: true,
      messages: [
        {
          id: `${id}-m1`,
          role: "assistant",
          text: `Ready on \`hawk\` (\`feat/prototype-${idx}\`). Type a prompt below or press \`R\` to change model/effort.`,
        },
      ],
      tools: [],
      drafts: [],
    };
    setSessions((prev) => [next, ...prev]);
    setActiveSessionId(id);
    setFocusedPane("prompt");
    setLeaderOpen(false);
    showToast(`Created ${next.title}`);
    window.setTimeout(() => promptInputRef.current?.focus(), 0);
  }, [sessions.length, showToast]);

  const handleRefreshUsage = useCallback(async () => {
    setUsageRefreshing(true);
    await new Promise((resolve) => window.setTimeout(resolve, 420));
    setUsageUpdatedAt(nowTimeLabel());
    setUsageRefreshing(false);
  }, []);

  const anyModalOpen =
    runConfigOpen || usageOpen || inspectedTool !== null || pendingDeleteDraft !== null || movingDraft !== null;

  // Global Vim / Desktop keyboard handler (IME-safe)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.key === "Process") return;

      // Cmd/Ctrl+Enter inside Run Config applies staged edits
      if (runConfigOpen && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        applyRunConfig();
        return;
      }

      if (anyModalOpen) return;

      // Global shortcuts available in both normal & insert mode
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        handleSend();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        e.preventDefault();
        handleStop();
        return;
      }

      // If currently typing in prompt textarea
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        target?.isContentEditable === true;

      if (isTextInput) {
        if (e.key === "Escape") {
          e.preventDefault();
          target.blur();
          setVimMode("normal");
        }
        return;
      }

      // Leader mode commands
      if (leaderOpen) {
        e.preventDefault();
        const k = e.key.toLowerCase();
        if (k === "escape" || k === " ") {
          setLeaderOpen(false);
        } else if (k === "r") {
          openRunConfig();
        } else if (k === "u") {
          setLeaderOpen(false);
          setUsageOpen(true);
        } else if (k === "d") {
          handleSaveDraft();
        } else if (k === "n") {
          handleNewSession();
        } else if (k === "1") {
          setFocusedPane("sessions");
          setLeaderOpen(false);
        } else if (k === "2") {
          setFocusedPane("prompt");
          setLeaderOpen(false);
        } else if (k === "3") {
          setFocusedPane("conversation");
          setLeaderOpen(false);
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const panes: readonly PaneId[] = ["sessions", "prompt", "conversation"];
      const paneIdx = panes.indexOf(focusedPane);

      switch (e.key) {
        case " ":
          e.preventDefault();
          setLeaderOpen(true);
          break;
        case "1":
          e.preventDefault();
          setFocusedPane("sessions");
          break;
        case "2":
          e.preventDefault();
          setFocusedPane("prompt");
          break;
        case "3":
          e.preventDefault();
          setFocusedPane("conversation");
          break;
        case "h":
        case "ArrowLeft":
          e.preventDefault();
          setFocusedPane(panes[Math.max(0, paneIdx - 1)]!);
          break;
        case "l":
        case "ArrowRight":
          e.preventDefault();
          setFocusedPane(panes[Math.min(panes.length - 1, paneIdx + 1)]!);
          break;
        case "j":
        case "ArrowDown": {
          e.preventDefault();
          if (focusedPane === "sessions") {
            const idx = sessions.findIndex((s) => s.id === activeSession.id);
            const next = sessions[Math.min(sessions.length - 1, idx + 1)];
            if (next) setActiveSessionId(next.id);
          } else if (focusedPane === "conversation" && activeSession.tools.length > 0) {
            setSelectedToolIdx((i) => Math.min(activeSession.tools.length - 1, i + 1));
          }
          break;
        }
        case "k":
        case "ArrowUp": {
          e.preventDefault();
          if (focusedPane === "sessions") {
            const idx = sessions.findIndex((s) => s.id === activeSession.id);
            const prev = sessions[Math.max(0, idx - 1)];
            if (prev) setActiveSessionId(prev.id);
          } else if (focusedPane === "conversation" && activeSession.tools.length > 0) {
            setSelectedToolIdx((i) => Math.max(0, i - 1));
          }
          break;
        }
        case "i":
          e.preventDefault();
          setFocusedPane("prompt");
          setVimMode("insert");
          promptInputRef.current?.focus();
          break;
        case "Enter":
          e.preventDefault();
          if (focusedPane === "conversation") {
            const tool = activeSession.tools[selectedToolIdx] ?? activeSession.tools[0];
            if (tool) setInspectedTool(tool);
          } else {
            setFocusedPane("prompt");
            setVimMode("insert");
            promptInputRef.current?.focus();
          }
          break;
        case "r":
        case "R":
          e.preventDefault();
          openRunConfig();
          break;
        case "u":
        case "U":
          e.preventDefault();
          setUsageOpen(true);
          break;
        case "d":
        case "D":
          e.preventDefault();
          handleSaveDraft();
          break;
        case "n":
        case "N":
          e.preventDefault();
          handleNewSession();
          break;
        default:
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeSession.id,
    activeSession.tools,
    anyModalOpen,
    applyRunConfig,
    focusedPane,
    handleNewSession,
    handleSaveDraft,
    handleSend,
    handleStop,
    leaderOpen,
    openRunConfig,
    runConfigOpen,
    selectedToolIdx,
    sessions,
  ]);

  const shortcutGroups: readonly DesktopShortcutGroup[] = [
    {
      label: "Panes",
      slots: [
        { shortcut: "h", label: "Left", availability: vimMode === "normal" ? "available" : "inactive" },
        { shortcut: "l", label: "Right", availability: vimMode === "normal" ? "available" : "inactive" },
        { shortcut: "Space", label: "Leader", availability: leaderOpen ? "active" : "available" },
      ],
    },
    {
      label: "Prompt",
      slots: [
        {
          shortcut: "Mod+Enter",
          label: "Send",
          availability: activeSession.prompt.trim() ? "available" : "inactive",
        },
        {
          shortcut: "Mod+.",
          label: "Stop",
          availability: activeSession.status === "Doing" ? "available" : "inactive",
        },
        {
          shortcut: "d",
          label: "Draft",
          availability: activeSession.prompt.trim() ? "available" : "inactive",
        },
      ],
    },
    {
      label: "Global",
      slots: [
        { shortcut: "r", label: "Config", availability: runConfigOpen ? "active" : "available" },
        { shortcut: "u", label: "Usage", availability: usageOpen ? "active" : "available" },
        { shortcut: "n", label: "New", availability: "available" },
      ],
    },
  ];

  const paneSx = (pane: PaneId) => {
    const focused = focusedPane === pane;
    return {
      display: "flex",
      flexDirection: "column",
      minHeight: 0,
      borderRadius: 2,
      border: "1px solid",
      borderColor: focused ? desktopFocusBoundary(theme) : "divider",
      bgcolor: focused ? desktopFocusFill(theme) : "background.paper",
      transition: "border-color 140ms ease, background-color 140ms ease",
      overflow: "hidden",
    };
  };


  return (
    <Box
      sx={{
        position: "relative",
        height: "100dvh",
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.default",
      }}
    >
      {/* Slim Desktop Top Bar */}
      <Box
        sx={{
          px: 2,
          py: 1,
          borderBottom: 1,
          borderColor: "divider",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1.5,
          flexWrap: "wrap",
        }}
      >
        <Stack direction="row" spacing={1.25} alignItems="center">
          <Button
            size="small"
            color="inherit"
            onClick={openRunConfig}
            sx={{ textTransform: "none", px: 0.75, gap: 1, minHeight: 28 }}
          >
            <ProviderMark manifest={activeManifest} size={18} appearance="accentBadge" />
            <Typography variant="body2" fontWeight={700}>
              {activeSession.repo} · {activeSession.branch}
            </Typography>
          </Button>
          <StatusChip
            label={activeSession.status}
            color={activeSession.status === "Doing" ? "primary" : "success"}
            variant="outlined"
          />
          <Chip
            size="small"
            variant="outlined"
            label={`${activeSession.model} · ${activeSession.effort}`}
            onClick={openRunConfig}
            sx={{ fontFamily: "monospace", fontSize: "0.7rem", cursor: "pointer" }}
          />
          {toast && (
            <Typography variant="caption" color="primary.main" fontWeight={600}>
              {toast}
            </Typography>
          )}
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            size="small"
            variant="outlined"
            onClick={openRunConfig}
            endIcon={
              <ShortcutKeycap
                keyLabel="R"
                variant="context"
                availability={runConfigOpen ? "active" : "available"}
              />
            }
          >
            Run Config
          </Button>
          <Button
            size="small"
            variant="outlined"
            onClick={() => setUsageOpen(true)}
            endIcon={
              <ShortcutKeycap
                keyLabel="U"
                variant="context"
                availability={usageOpen ? "active" : "available"}
              />
            }
          >
            Usage · {activeSession.usagePct}%
          </Button>
        </Stack>
      </Box>

      {/* 3-Pane Cockpit */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          p: 1.5,
          display: "grid",
          gridTemplateColumns: "minmax(220px, 280px) minmax(320px, 1fr) minmax(360px, 1.35fr)",
          gap: 1.5,
        }}
      >
        {/* Pane 1: Sessions */}
        <Box onClick={() => setFocusedPane("sessions")} sx={paneSx("sessions")}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            sx={{ px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}
          >
            <Stack direction="row" spacing={0.75} alignItems="center">
              <Typography variant="caption" fontWeight={700} color="text.secondary">
                SESSIONS
              </Typography>
              <Button
                size="small"
                onClick={(e) => {
                  e.stopPropagation();
                  handleNewSession();
                }}
                startIcon={<Add sx={{ fontSize: 14 }} />}
                sx={{ minWidth: 0, px: 0.75, py: 0, fontSize: "0.7rem", textTransform: "none" }}
              >
                New
              </Button>
            </Stack>
            <ShortcutKeycap
              keyLabel="1"
              variant="context"
              availability={focusedPane === "sessions" ? "active" : "available"}
            />
          </Stack>
          <Stack spacing={0.75} sx={{ p: 1, overflowY: "auto", flex: 1 }}>
            {sessions.map((session) => {
              const selected = session.id === activeSession.id;
              return (
                <Paper
                  key={session.id}
                  variant="outlined"
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveSessionId(session.id);
                    setSelectedToolIdx(0);
                    setFocusedPane("sessions");
                  }}
                  sx={{
                    p: 1,
                    cursor: "pointer",
                    borderColor: selected ? "primary.main" : "divider",
                    bgcolor: selected ? alpha(theme.palette.primary.main, 0.14) : "transparent",
                    "&:hover": {
                      borderColor: selected ? "primary.main" : "text.secondary",
                    },
                  }}
                >
                  <SessionRowTitleView
                    session={toDemoSessionMeta(session)}
                    providerIcon={
                      <ProviderMark
                        manifest={PROVIDER_MANIFESTS[session.providerKey]}
                        size={16}
                        appearance="plain"
                      />
                    }
                    runningCalls={session.id === "s1" ? 1 : 0}
                  />
                  <Stack direction="row" spacing={0.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                    <Typography variant="caption" color="text.secondary" noWrap>
                      {session.repo} · {session.model}
                    </Typography>
                    <SessionMachineBadge session={toDemoSessionMeta(session)} compact />
                    <SessionActionBadgeView
                      label={session.id === "s3" && !approvalDismissed.s3 ? "1 approval" : null}
                    />
                    <SessionObligationBadgeView pending={session.id === "s3" ? 1 : 0} />
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        </Box>

        {/* Pane 2: Prompt + Drafts */}
        <Box onClick={() => setFocusedPane("prompt")} sx={paneSx("prompt")}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            sx={{ px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}
          >
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" fontWeight={700} color="text.secondary">
                PROMPT · {vimMode.toUpperCase()}
              </Typography>
              {vimMode === "insert" && (
                <Typography variant="caption" color="text.secondary">
                  (Esc or jj → Normal)
                </Typography>
              )}
            </Stack>
            <ShortcutKeycap
              keyLabel="2"
              variant="context"
              availability={focusedPane === "prompt" ? "active" : "available"}
            />
          </Stack>

          <BackgroundTasksBarView
            sessionId={activeSession.id}
            desktop
            tasks={makeDemoTasks(activeSession)}
            shortcut={<ShortcutKeycap keyLabel="␣G" variant="context" />}
            onOpen={() => showToast(`Opened background tasks for ${activeSession.title}`)}
          />
          {activeSession.id === "s1" && !planDismissed && (
            <PlanDock
              entries={DEMO_COCKPIT_PLAN}
              desktop
              shortcut={<ShortcutKeycap keyLabel="␣P" variant="context" />}
              onDismiss={() => {
                setPlanDismissed(true);
                showToast("Dismissed PlanDock");
              }}
            />
          )}
          {editingDraftId && (
            <DesktopPromptBufferBar
              kind="draft"
              index={0}
              total={Math.max(1, activeSession.drafts.length + 1)}
              dirty={activeSession.prompt.trim().length > 0}
              saving={false}
              savedLabel="Restored"
              holdStatus="none"
              flashHint={null}
              onBack={() => setEditingDraftId(null)}
              onDiscard={() => {
                setEditingDraftId(null);
                updateSession(activeSession.id, (cur) => ({ ...cur, prompt: "" }));
              }}
            />
          )}
          <Stack spacing={1.25} sx={{ p: 1.5, flex: 1, minHeight: 0, overflowY: "auto" }}>
            <TextField
              inputRef={promptInputRef}
              multiline
              minRows={5}
              fullWidth
              placeholder={`Message ${activeManifest.display.name} (${activeSession.model})...`}
              value={activeSession.prompt}
              onFocus={() => {
                setFocusedPane("prompt");
                setVimMode("insert");
              }}
              onBlur={() => setVimMode("normal")}
              onChange={(e) => {
                const value = e.target.value;
                updateSession(activeSession.id, (s) => ({ ...s, prompt: value }));
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.key === "Process") return;
                // Vim insert-mode `jj` exit to normal mode (350ms window)
                if (e.key === "j" && !e.metaKey && !e.ctrlKey && !e.altKey) {
                  const now = Date.now();
                  if (now - lastInsertJRef.current < 350 && activeSession.prompt.endsWith("j")) {
                    e.preventDefault();
                    lastInsertJRef.current = 0;
                    updateSession(activeSession.id, (s) => ({
                      ...s,
                      prompt: s.prompt.slice(0, -1),
                    }));
                    promptInputRef.current?.blur();
                    setVimMode("normal");
                    return;
                  }
                  lastInsertJRef.current = now;
                } else {
                  lastInsertJRef.current = 0;
                }
              }}
            />

            {activeSession.status === "Doing" && (
              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
                <ProviderSurface
                  manifest={activeManifest}
                  slot="loading"
                  host={DEFAULT_HOST_CONTEXT}
                />
                <Button
                  size="small"
                  color="warning"
                  variant="outlined"
                  startIcon={<Stop sx={{ fontSize: 15 }} />}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleStop();
                  }}
                >
                  Stop
                </Button>
              </Stack>
            )}

            {/* Saved Drafts */}
            {activeSession.drafts.length > 0 && (
              <Box>
                <Typography
                  variant="caption"
                  fontWeight={700}
                  color="text.secondary"
                  sx={{ display: "block", mb: 0.75 }}
                >
                  SAVED DRAFTS ({activeSession.drafts.length})
                </Typography>
                <Stack spacing={0.75}>
                  {activeSession.drafts.map((d) => (
                    <Paper
                      key={d.id}
                      variant="outlined"
                      sx={{
                        px: 1,
                        py: 0.75,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 1,
                        cursor: "pointer",
                        "&:hover": { borderColor: "primary.main" },
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        updateSession(activeSession.id, (s) => ({
                          ...s,
                          prompt: d.text,
                          drafts: s.drafts.filter((x) => x.id !== d.id),
                        }));
                        setEditingDraftId(d.id);
                        showToast("Restored draft into prompt");
                        promptInputRef.current?.focus();
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="caption" noWrap display="block">
                          {d.text}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Saved {d.savedAt} · click to restore
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={0.25}>
                        <IconButton
                          size="small"
                          aria-label="Move draft"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMovingDraft(d);
                          }}
                        >
                          <DriveFileMoveOutlined fontSize="small" />
                        </IconButton>
                        <IconButton
                          size="small"
                          aria-label="Delete draft"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDeleteDraft(d);
                          }}
                        >
                          <DeleteOutline fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              </Box>
            )}

            <Box sx={{ flex: 1 }} />
            <Stack direction="row" justifyContent="space-between" alignItems="center">
              <Button
                size="small"
                color="inherit"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSaveDraft();
                }}
                disabled={!activeSession.prompt.trim()}
                endIcon={
                  <ShortcutKeycap
                    keyLabel="D"
                    variant="context"
                    availability={activeSession.prompt.trim() ? "available" : "inactive"}
                  />
                }
              >
                Save Draft
              </Button>
              <Stack direction="row" spacing={0.5} alignItems="center">
                <Button
                  size="small"
                  variant="outlined"
                  aria-label="Delivery options"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeliveryAnchor(e.currentTarget);
                  }}
                  sx={{ minWidth: 32, px: 0.75 }}
                >
                  <ExpandMore fontSize="small" />
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSend();
                  }}
                  disabled={!activeSession.prompt.trim()}
                  endIcon={
                    <ShortcutKeycap
                      keyLabel="Mod+Enter"
                      variant="modal"
                      onPrimary
                      availability={activeSession.prompt.trim() ? "available" : "inactive"}
                    />
                  }
                >
                  Send
                </Button>
              </Stack>
            </Stack>
          </Stack>
        </Box>

        {/* Pane 3: Conversation */}
        <Box onClick={() => setFocusedPane("conversation")} sx={paneSx("conversation")}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            sx={{ px: 1, py: 0.5, borderBottom: 1, borderColor: "divider" }}
          >
            <DesktopWorkViewTabs
              view={workView}
              onChange={(next) => {
                setWorkView(next);
                setFocusedPane("conversation");
              }}
              tasks={{
                hasTasks: makeDemoTasks(activeSession).length > 0,
                activeCount: makeDemoTasks(activeSession).filter((t) => t.group === "active").length,
                needsYouCount: makeDemoTasks(activeSession).filter((t) => t.group === "needs_you").length,
                failedUnseenCount: 0,
              }}
            />
            <ShortcutKeycap
              keyLabel="3"
              variant="context"
              availability={focusedPane === "conversation" ? "active" : "available"}
            />
          </Stack>
          {workView === "review" ? (
            <Box sx={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
              <ReviewChangesList
                sessionId={activeSession.id}
                agentSessionId={activeSession.id}
                findings={[]}
                changes={buildCockpitReviewChanges(activeSession)}
                reviewed={new Set()}
                progress={{}}
                openKey={reviewOpenKey}
                unreadOnly={false}
                onUnreadOnly={() => {}}
                streamMode={false}
                onToggleStream={() => showToast("Toggled All-Changes Stream")}
                filter=""
                compareRequest={0}
                onOpen={(entry) => {
                  setReviewOpenKey(entryKey(entry));
                  showToast(`Reviewing ${entry.change.path}`);
                }}
              />
            </Box>
          ) : (
          <Box
            sx={{
              flex: 1,
              overflowY: "auto",
              px: "var(--cowboy-reading-padding, 8px)",
              py: 1.5,
              display: "flex",
              flexDirection: "column",
              gap: 1.25,
            }}
          >
            {activeSession.messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                role={msg.role}
                provider={activeSession.providerSlug}
                desktop
                chunks={[{ type: "text", text: msg.text }]}
              />
            ))}
            <ThoughtCard
              sections={activeSession.thoughtText.split("\n\n")}
              streaming={!activeSession.thoughtFinished}
              provider={activeSession.providerSlug}
              manifest={activeManifest}
              desktop
            />
            {activeSession.tools.map((tool, index) => (
              <ToolCard
                key={tool.key}
                item={tool}
                desktop
                selected={
                  inspectedTool?.key === tool.key ||
                  (focusedPane === "conversation" && selectedToolIdx === index)
                }
                onOpen={() => {
                  setSelectedToolIdx(index);
                  setInspectedTool(tool);
                }}
              />
            ))}
          </Box>
          )}
          {activeSession.id === "s3" && !approvalDismissed.s3 && (
            <DesktopApprovalDockView
              kind="permission"
              sessionId={activeSession.id}
              approvalTarget="permission:passkey-push"
              approvalRequest="passkey-push:1"
              promptKey="permission:s3:1"
              tone="warning"
              icon={<WarningAmberRounded sx={{ fontSize: 16 }} />}
              title="Permission required"
              detail="1 of 1 waiting"
              busyId={null}
              notice={null}
              noticeTone="warning"
              choices={[
                {
                  id: "allow",
                  label: "Allow once",
                  primary: true,
                  reject: false,
                  run: () => {
                    setApprovalDismissed((prev) => ({ ...prev, s3: true }));
                    showToast("Approved permission request");
                  },
                },
                {
                  id: "deny",
                  label: "Deny",
                  primary: false,
                  reject: true,
                  run: () => {
                    setApprovalDismissed((prev) => ({ ...prev, s3: true }));
                    showToast("Denied permission request");
                  },
                },
              ]}
            >
              <Typography variant="caption" sx={{ fontFamily: "monospace" }}>
                swift test --filter PasskeyBiometricGateTests
              </Typography>
            </DesktopApprovalDockView>
          )}
        </Box>
      </Box>

      {/* Real Production DesktopLeaderMenuView (Space Leader which-key) */}
      {leaderOpen && (
        <DesktopLeaderMenuView
          compact
          title="Leader"
          groups={[
            {
              label: "Here",
              highlight: true,
              entries: [
                { key: "r", keyLabel: "R", title: "Run configuration", enabled: true, onRun: openRunConfig },
                { key: "u", keyLabel: "U", title: "Usage & quotas", enabled: true, onRun: () => { setLeaderOpen(false); setUsageOpen(true); } },
                { key: "d", keyLabel: "D", title: "Save draft", enabled: Boolean(activeSession.prompt.trim()), onRun: handleSaveDraft },
                { key: "n", keyLabel: "N", title: "New session", enabled: true, onRun: handleNewSession },
              ],
            },
            {
              label: "Panes",
              entries: [
                { key: "1", keyLabel: "1", title: "Focus Sessions", enabled: true, onRun: () => { setFocusedPane("sessions"); setLeaderOpen(false); } },
                { key: "2", keyLabel: "2", title: "Focus Prompt", enabled: true, onRun: () => { setFocusedPane("prompt"); setLeaderOpen(false); } },
                { key: "3", keyLabel: "3", title: "Focus Conversation", enabled: true, onRun: () => { setFocusedPane("conversation"); setLeaderOpen(false); } },
              ],
            },
          ]}
        />
      )}

      {/* Canonical Keyboard-Owned Footer */}
      <DesktopShortcutBar groups={shortcutGroups} />
      <DesktopStatusLineView
        modeLabel={leaderOpen ? "COMMAND" : "NORMAL"}
        modeColor={leaderOpen ? "secondary.main" : "primary.main"}
        modeTooltip="Workspace mode"
        paneLabel={focusedPane.toUpperCase()}
        regionSegment={workView === "review" ? "REVIEW" : null}
        hints={[
          { keys: "Ctrl+H/J/K/L", label: "Window" },
          { keys: "Space", label: "Leader", priority: "high" },
          ...(activeSession.status === "Doing" ? [{ keys: "Ctrl+C", label: "Stop", priority: "high" as const }] : []),
        ]}
        allHighPriority={leaderOpen}
        status={activeSession.status === "Doing" ? "busy" : "running"}
        syncLabel="LIVE"
        syncColor="success.main"
        syncTooltip="Connected to Cowboy controller"
        syncLive
        onOpenCommands={() => setLeaderOpen((v) => !v)}
        onOpenShortcuts={() => setLeaderOpen(true)}
      />

      {/* Real Production 3-Pane RunConfigurationDialogView */}
      <RunConfigurationDialogView
        open={runConfigOpen}
        onClose={() => {
          if (draftConfigChanges.length > 0 && !discardArmed) {
            setDiscardArmed(true);
            return;
          }
          setRunConfigOpen(false);
        }}
        dead={false}
        status={activeSession.status === "Doing" ? "busy" : "running"}
        options={savedConfigOptions}
        draftOptions={draftConfigOptions}
        optionPresentations={new Map()}
        savedNames={savedConfigNames}
        unsaved={draftConfigChanges.length > 0}
        draftChangesCount={draftConfigChanges.length}
        discardArmed={discardArmed}
        onEditConfig={(id, value) => {
          setRunConfigDraft((prev) => runConfigDraftEdit(prev, savedConfigOptions, id, value));
          setDiscardArmed(false);
        }}
        onApply={applyRunConfig}
        onDiscard={() => {
          setRunConfigDraft({});
          setDiscardArmed(false);
        }}
        toolsContent={
          <Stack spacing={1}>
            <Typography variant="body2" color="text.secondary">
              Managed MCP & workspace tools for {activeManifest.display.name}:
            </Typography>
            <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
              <Chip size="small" label="cowboy-mcp" color="primary" variant="outlined" />
              <Chip size="small" label="chrome-devtools" color="primary" variant="outlined" />
              <Chip size="small" label="matrix-memory" color="primary" variant="outlined" />
            </Stack>
          </Stack>
        }
        contextContent={
          <Stack spacing={1}>
            <Typography variant="body2" fontWeight={600}>
              {activeSession.machine} · {activeSession.repo} · {activeSession.branch}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Isolated worktree session. Agent changes stage locally until Apply (⌘↵).
            </Typography>
          </Stack>
        }
      />

      {/* Usage & Quotas Modal */}
      <DesktopModal
        open={usageOpen}
        onClose={() => setUsageOpen(false)}
        title="Provider Usage & Quotas"
        description={`Live capacity across hawk & macbook-air · updated ${usageUpdatedAt}`}
        width={620}
        footer={
          <DesktopModalFooter>
            <Button
              size="small"
              variant="outlined"
              disabled={usageRefreshing}
              onClick={() => void handleRefreshUsage()}
              sx={{ textTransform: "none", fontWeight: 600 }}
            >
              {usageRefreshing ? "Refreshing..." : "Refresh All"}
            </Button>
            <Button
              size="small"
              variant="contained"
              disableElevation
              onClick={() => setUsageOpen(false)}
              endIcon={<ShortcutKeycap keyLabel="Esc" variant="modal" onPrimary />}
              sx={{ textTransform: "none", fontWeight: 600 }}
            >
              Close
            </Button>
          </DesktopModalFooter>
        }
      >
        <DesktopModalBody>
        <Stack spacing={1.5}>
          <UsageGroupedSegment
            groups={ANTIGRAVITY_USAGE_GROUPS}
            kind="antigravity"
            account={DEMO_USAGE_ACCOUNT}
            refreshing={usageRefreshing}
            now={FIXED_USAGE_NOW}
            label="Antigravity quotas"
            nameCell={
              <Stack direction="row" spacing={0.5} alignItems="center">
                <ProviderMark manifest={PROVIDER_MANIFESTS.antigravity} size={14} appearance="plain" />
                <Typography variant="caption" fontWeight={700}>Antigravity</Typography>
              </Stack>
            }
            sx={{ display: "inline-grid", px: 1.25, py: 0.75, borderRadius: 1.5, border: 1, borderColor: "divider", bgcolor: "background.default" }}
          />
          <ProviderQuotaStatusRow
            displayName="Antigravity"
            details={`38% used · Gemini 3.1 Pro healthy · updated ${usageUpdatedAt}`}
            activeTurn={activeSession.providerKey === "antigravity" && activeSession.status === "Doing"}
            desktop
            refreshing={usageRefreshing}
            refresh={handleRefreshUsage}
          />
          <ProviderQuotaStatusRow
            displayName="Claude Code"
            details={`61% used · 5h window resets in 2h 14m · updated ${usageUpdatedAt}`}
            activeTurn={activeSession.providerKey === "claudeCode" && activeSession.status === "Doing"}
            desktop
            refreshing={usageRefreshing}
            refresh={handleRefreshUsage}
          />
          <ProviderQuotaStatusRow
            displayName="Codex"
            details={`84% used · weekly quota nearing soft limit · updated ${usageUpdatedAt}`}
            activeTurn={activeSession.providerKey === "codex" && activeSession.status === "Doing"}
            desktop
            refreshing={usageRefreshing}
            refresh={handleRefreshUsage}
          />
        </Stack>
        </DesktopModalBody>
      </DesktopModal>

      {/* Tool Output Inspector Modal */}
      <DesktopModal
        open={inspectedTool !== null}
        onClose={() => setInspectedTool(null)}
        title={inspectedTool ? `${inspectedTool.toolName} · ${inspectedTool.title}` : "Tool Inspector"}
        description={
          inspectedTool
            ? `status: ${inspectedTool.status} · kind: ${inspectedTool.toolKind}`
            : ""
        }
        width={680}
        footer={
          <DesktopModalFooter>
            <Button
              size="small"
              variant="contained"
              disableElevation
              onClick={() => setInspectedTool(null)}
              endIcon={<ShortcutKeycap keyLabel="Esc" variant="modal" onPrimary />}
              sx={{ textTransform: "none", fontWeight: 600 }}
            >
              Close
            </Button>
          </DesktopModalFooter>
        }
      >
        {inspectedTool && (
          <DesktopModalBody>
          <Stack spacing={1.5}>
            {inspectedTool.rawInput !== undefined && (
              <Box>
                <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ mb: 0.5, display: "block" }}>
                  INPUT
                </Typography>
                <Paper variant="outlined" sx={{ p: 1.25, bgcolor: "background.default" }}>
                  <Typography
                    component="pre"
                    variant="caption"
                    sx={{ m: 0, whiteSpace: "pre-wrap", fontFamily: "monospace" }}
                  >
                    {JSON.stringify(inspectedTool.rawInput, null, 2)}
                  </Typography>
                </Paper>
              </Box>
            )}
            <Box>
              <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ mb: 0.5, display: "block" }}>
                OUTPUT
              </Typography>
              <Paper variant="outlined" sx={{ p: 1.25, bgcolor: "background.default" }}>
                <Typography
                  component="pre"
                  variant="caption"
                  sx={{ m: 0, whiteSpace: "pre-wrap", fontFamily: "monospace" }}
                >
                  {formatToolOutput(inspectedTool)}
                </Typography>
              </Paper>
            </Box>
          </Stack>
          </DesktopModalBody>
        )}
      </DesktopModal>

      {/* Real Production DeliveryPicker */}
      <DeliveryPicker
        sessionId={activeSession.id}
        anchor={deliveryAnchor}
        busy={activeSession.status === "Doing"}
        paused={false}
        queueCount={activeSession.drafts.length}
        steerReady={activeSession.status === "Doing"}
        wrapUpReady={activeSession.providerKey === "antigravity" && activeSession.status === "Doing"}
        contextReady
        ownerAuthored
        deliveryOptions={DEMO_COCKPIT_DELIVERY}
        onClose={() => setDeliveryAnchor(null)}
        onNextTurn={() => { setDeliveryAnchor(null); handleSend(); }}
        onQueueFront={() => { setDeliveryAnchor(null); showToast("Moved message to queue front"); }}
        onSteer={() => { setDeliveryAnchor(null); handleSend(); showToast("Steered into active turn"); }}
        onWrapUp={() => { setDeliveryAnchor(null); handleSend(); showToast("Sent Antigravity wrap-up steer"); }}
        onSendAndPause={() => { setDeliveryAnchor(null); handleSend(); showToast("Sent & paused queue"); }}
        onStop={() => { setDeliveryAnchor(null); handleStop(); }}
      />

      {/* Real Production DraftDestinationModal (Move Draft Tree) */}
      {movingDraft && (
        <DraftDestinationModal
          title="Move draft to session"
          sourceId={activeSession.id}
          sessions={sessions.map(toDemoSessionMeta)}
          folders={DEMO_COCKPIT_FOLDERS}
          order={["cowboy", "cardea"]}
          accounts={null}
          onPick={(target) => {
            const moved = movingDraft;
            setSessions((prev) =>
              prev.map((sess) => {
                if (sess.id === activeSession.id) {
                  return { ...sess, drafts: sess.drafts.filter((d) => d.id !== moved.id) };
                }
                if (sess.id === target.id) {
                  return { ...sess, drafts: [moved, ...sess.drafts] };
                }
                return sess;
              }),
            );
            setMovingDraft(null);
            showToast(`Moved draft to ${target.title}`);
          }}
          onClose={() => setMovingDraft(null)}
        />
      )}

      {/* ConfirmSheet for Destructive Draft Deletion */}
      <ConfirmSheet
        open={pendingDeleteDraft !== null}
        onClose={() => setPendingDeleteDraft(null)}
        title="Delete saved draft?"
        confirm={{
          label: "Delete Draft",
          color: "error",
          onConfirm: () => {
            if (!pendingDeleteDraft) return;
            const targetId = pendingDeleteDraft.id;
            updateSession(activeSession.id, (s) => ({
              ...s,
              drafts: s.drafts.filter((d) => d.id !== targetId),
            }));
            setPendingDeleteDraft(null);
            showToast("Deleted draft");
          },
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {pendingDeleteDraft?.text}
        </Typography>
      </ConfirmSheet>
    </Box>
  );
}

const meta = preview.meta({
  title: "Prototypes/Cowboy Full-Page Surfaces",
  parameters: {
    layout: "fullscreen",
  },
});

export const MobileAgent = meta.story({
  name: "Mobile Agent",
  parameters: {
    appleDevice: {
      defaults: {
        device: "iphone18Pro",
        orientation: "portrait",
        chrome: true,
        keyboard: false,
        theme: "dark",
      },
    },
  },
  render: () => <MobileAgentPrototype />,
});

export const DesktopCockpit = meta.story({
  name: "Desktop · 3-Pane Vim Cockpit",
  parameters: {
    appleDevice: {
      defaults: {
        device: "desktop",
        chrome: false,
        theme: "dark",
      },
    },
  },
  render: () => <DesktopCockpitPrototype />,
});
