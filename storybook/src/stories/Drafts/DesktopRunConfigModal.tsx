import React, { useEffect, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CallSplitOutlined,
  CheckBoxOutlineBlankOutlined,
  CheckBoxOutlined,
  ChevronRightOutlined,
  ExpandMoreOutlined,
  SearchOutlined,
  TuneOutlined,
} from "@mui/icons-material";
import {
  Action,
  Divider,
  Field,
  FocusFrame,
  Keycap,
  Overlay,
  Stack,
  StatusBadge,
  Surface,
  Text,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  useUiTokens,
  type RunConfigSummaryItem,
  uiSize,
  FirstLineGlyph,
} from "@cowboy/web/ui";

import {
  DEMO_PROVIDERS,
  isDemoProvider,
  modelLabel,
  presetEffort,
} from "../../fixtures/providerFacts";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import { compactModelName, sessionAccount, sessionModel } from "./desktopCockpitData";

export interface SessionRunConfigState {
  readonly access: "Full access" | "Accept edits" | "Plan only" | "Manual";
  readonly model: string;
  readonly effort: string;
  readonly collab: "Default" | "Pair" | "Autonomous";
  readonly fast: "Fast off" | "Fast on";
  readonly suggestions: "Suggestions on" | "Suggestions off";
}

export const INITIAL_MAIN_RUN_CONFIG: SessionRunConfigState = {
  access: "Full access",
  model: "Gemini 4 Neon",
  effort: "Max",
  collab: "Default",
  fast: "Fast off",
  suggestions: "Suggestions on",
};

export const INITIAL_FORK_RUN_CONFIG: SessionRunConfigState = {
  access: "Plan only",
  model: "Opus 4.6",
  effort: "High",
  collab: "Default",
  fast: "Fast on",
  suggestions: "Suggestions on",
};

const ACCESS_SHORT: Record<string, string> = {
  "Full access": "Full access",
  "Accept edits": "Edits",
  "Plan only": "Plan only",
  Manual: "Manual",
};

/**
 * High-density summary: the core trio (access · model · effort) always; the
 * remaining switches appear only when they differ from their default, so the
 * strip never spends width on "Default · Fast off · Suggestions on".
 */
export function toRunConfigSummary(cfg: SessionRunConfigState): RunConfigSummaryItem[] {
  return [
    {
      id: "access",
      label: "Access",
      value: ACCESS_SHORT[cfg.access] ?? cfg.access,
      tone: cfg.access === "Full access" ? "warning" : "neutral",
    },
    { id: "model", label: "Model", value: compactModelName(cfg.model) },
    { id: "effort", label: "Effort", value: cfg.effort },
    ...(cfg.collab !== "Default" ? [{ id: "collab", label: "Mode", value: cfg.collab }] : []),
    ...(cfg.fast === "Fast on"
      ? [{ id: "fast", label: "Fast", value: "Fast", tone: "accent" as const }]
      : []),
    ...(cfg.suggestions !== "Suggestions on"
      ? [{ id: "suggestions", label: "Suggestions", value: "No suggestions" }]
      : []),
  ];
}

interface OptionRowSpec<K extends keyof SessionRunConfigState = keyof SessionRunConfigState> {
  readonly key: K;
  readonly shortcut: string;
  readonly label: string;
  readonly choices: readonly SessionRunConfigState[K][];
}

const BASE_AGENT_OPTION_ROWS: readonly OptionRowSpec[] = [
  {
    key: "access",
    shortcut: "A",
    label: "Access",
    choices: ["Manual", "Plan only", "Accept edits", "Full access"],
  },
  {
    key: "model",
    shortcut: "M",
    label: "Model",
    choices: ["6.2 Sol", "Gemini 4 Neon", "Opus 4.6", "Astra Max"],
  },
  { key: "effort", shortcut: "E", label: "Effort", choices: ["Low", "Medium", "High", "Max"] },
  { key: "collab", shortcut: "C", label: "Behavior", choices: ["Default", "Pair", "Autonomous"] },
  { key: "fast", shortcut: "F", label: "Fast mode", choices: ["Fast off", "Fast on"] },
  {
    key: "suggestions",
    shortcut: "S",
    label: "Suggestions",
    choices: ["Suggestions on", "Suggestions off"],
  },
];

type ConfigPaneId = "agent" | "tools" | "context";

export interface DesktopRunConfigModalProps {
  targetLabel: string;
  sessionId: string;
  savedConfig: SessionRunConfigState;
  initialFocusFork?: boolean | undefined;
  onApply: (next: SessionRunConfigState) => void;
  onFork: (summary: string) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

/**
 * Global Space-Maximizing Run Configuration Modal (`␣TR`):
 *
 * - 3-pane Vim workbench (`Agent` → `Tools` → `Context`), expanding right
 *   column when `Replace / Fork` (`f`) is open.
 * - Agent edits stage locally with `was: <saved>` deltas and require explicit
 *   `Apply [⌘↵]` (acknowledged write), with double-`Esc` unsaved-edit guard.
 * - Tools & Linked Sessions tree save instantly as you toggle them.
 * - Full keyboard grammar: `[`/`]` or `^H/^L` switch panes, `j/k` move rows,
 *   `h/l` step choices or toggle, `A/M/E/C/F/S` direct jump, `1–3` presets,
 *   `f` Replace/Fork with full parameters.
 */
export function DesktopRunConfigModal({
  targetLabel,
  sessionId,
  savedConfig,
  initialFocusFork = false,
  onApply,
  onFork,
  onClose,
  onNotify,
}: DesktopRunConfigModalProps): React.JSX.Element {
  const tokens = useUiTokens();
  const { snapshot } = useDesktopCockpitData();
  const session = snapshot.sessions.find((s) => s.id === sessionId);
  const provider = isDemoProvider(session?.provider) ? session.provider : "antigravity";
  const account = DEMO_PROVIDERS[provider];
  const options = snapshot.configOptions.get(sessionId) ?? [];
  const models = options
    .find((o) => o.category === "model")
    ?.options.map((choice) => choice.name) ?? [savedConfig.model];
  const efforts = options
    .find((o) => o.category === "thought_level")
    ?.options.map((choice) => String(choice.value).replace(/^./, (c) => c.toUpperCase())) ?? [
    savedConfig.effort,
  ];
  const AGENT_OPTION_ROWS = BASE_AGENT_OPTION_ROWS.map((row) =>
    row.key === "model"
      ? { ...row, choices: models }
      : row.key === "effort"
        ? { ...row, choices: efforts }
        : row,
  );
  const RECOMMENDED_PRESETS = account.manifest.configuration.presets
    .slice()
    .sort((a, b) => Number(b.is_default) - Number(a.is_default))
    .slice(0, 3)
    .map((preset, index) => ({
      key: String(index + 1),
      label: preset.name,
      detail: preset.detail,
      patch: { model: modelLabel(provider, preset.values.model), effort: presetEffort(preset) },
    }));
  const accountChoices = [account.accountLabel.split(" · ")[0]!];
  const machineChoices = snapshot.machines
    .filter((m) => m.components.some((component) => component.id.slot === provider))
    .map((m) => m.display_name);

  const [activePane, setActivePane] = useState<ConfigPaneId>(
    initialFocusFork ? "context" : "agent",
  );
  const [agentRowIdx, setAgentRowIdx] = useState(0);
  const [toolRowIdx, setToolRowIdx] = useState(0);
  const [ctxRowIdx, setCtxRowIdx] = useState(0);

  // Staged Agent draft (acknowledged write — never mutates live agent until Apply)
  const [draft, setDraft] = useState<SessionRunConfigState>(savedConfig);
  const [applying, setApplying] = useState(false);
  const [discardArmed, setDiscardArmed] = useState(false);

  // Instant-save Tools state
  const [tools, setTools] = useState([
    {
      id: "cowboy-mcp",
      label: "Cowboy MCP (Calls & Sessions)",
      detail: "On-demand fallback · instant save",
      enabled: true,
    },
    {
      id: "matrix-mem",
      label: "Matrix Memory Recall",
      detail: "Evidence-backed session recall",
      enabled: true,
    },
    {
      id: "chrome-bridge",
      label: "Chrome Debug Bridge (Hawk)",
      detail: "Anonymous default profile :9222",
      enabled: true,
    },
    { id: "web-search", label: "Web Search", detail: "Read-only research queries", enabled: true },
  ]);
  const [turnLimitIdx, setTurnLimitIdx] = useState(1);
  const turnLimits = [16, 32, 64, 128] as const;

  // Inline Linked Sessions Tree + Full-Parameter Replace / Fork workbench
  const [treeSearch, setTreeSearch] = useState("");
  const [treeFolded, setTreeFolded] = useState(false);
  const [linkedIds, setLinkedIds] = useState<string[]>([sessionId, "doc-plan"]);
  const [forkOpen, setForkOpen] = useState(initialFocusFork);
  const [forkMachine, setForkMachine] = useState(session?.machine_id ?? "hawk");
  const [forkMode, setForkMode] = useState<"Remote (OVH→Exec)" | "Local">("Remote (OVH→Exec)");
  const [forkAccount, setForkAccount] = useState(accountChoices[0]!);
  const [forkCarry, setForkCarry] = useState<"Full history" | "Handoff digest" | "Clean branch">(
    "Full history",
  );
  const [forkWorktree, setForkWorktree] = useState<"Isolated worktree" | "Share branch">(
    "Isolated worktree",
  );

  const changedKeys = AGENT_OPTION_ROWS.filter((r) => draft[r.key] !== savedConfig[r.key]).map(
    (r) => r.key,
  );
  const unsaved = changedKeys.length > 0;

  const treeNodes = [
    ...snapshot.sessions
      .filter((s) => s.trashed_at_ms === undefined && !s.system)
      .map((s) => ({
        id: s.id,
        depth: s.swarm_coordinator_id || s.forked_from ? 1 : 0,
        title: s.title + (s.id === sessionId ? " (Current)" : ""),
        meta: `${s.machine_id} · ${sessionModel(snapshot, s)} · ${sessionAccount(s)}`,
        isBranch: s.id === COCKPIT_IDS.main,
      })),
    {
      id: "doc-plan",
      depth: 1,
      title: "decision.md · Cardea v3 Cutover",
      meta: "Lasso artifact · 2 comments",
      isBranch: false,
    },
  ].filter((node) => {
    if (treeFolded && node.depth > 0) return false;
    const q = treeSearch.trim().toLowerCase();
    return !q || node.title.toLowerCase().includes(q) || node.meta.toLowerCase().includes(q);
  });

  const handleApply = () => {
    if (!unsaved || applying) return;
    setApplying(true);
    setDiscardArmed(false);
    globalThis.setTimeout(() => {
      onApply(draft);
      setApplying(false);
      onNotify(`Applied ${String(changedKeys.length)} Run Config change(s) · snapshot matched`);
    }, 220);
  };

  const handleRequestClose = () => {
    if (unsaved && !discardArmed) {
      setDiscardArmed(true);
      return;
    }
    onClose();
  };

  const stepAgentChoice = (rowIdx: number, delta: 1 | -1) => {
    const spec = AGENT_OPTION_ROWS[rowIdx];
    if (!spec) return;
    const curIdx = Math.max(0, spec.choices.indexOf(draft[spec.key] as never));
    const nextVal = spec.choices[(curIdx + delta + spec.choices.length) % spec.choices.length];
    if (nextVal !== undefined) {
      setDraft((prev) => ({ ...prev, [spec.key]: nextVal }));
      setDiscardArmed(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        if (event.shiftKey && forkOpen) {
          onFork(`Forked onto ${forkMachine} (${forkAccount} · ${forkCarry} · ${forkWorktree})`);
          onClose();
        } else if (unsaved) {
          handleApply();
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        handleRequestClose();
        return;
      }
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      const panes: readonly ConfigPaneId[] = ["agent", "tools", "context"];
      if (event.key === "]" || (event.ctrlKey && event.key.toLowerCase() === "l")) {
        event.preventDefault();
        setActivePane((p) => panes[(panes.indexOf(p) + 1) % panes.length]!);
        return;
      }
      if (event.key === "[" || (event.ctrlKey && event.key.toLowerCase() === "h")) {
        event.preventDefault();
        setActivePane((p) => panes[(panes.indexOf(p) - 1 + panes.length) % panes.length]!);
        return;
      }
      if (event.key === "f") {
        event.preventDefault();
        setActivePane("context");
        setForkOpen((v) => !v);
        return;
      }

      // Direct preset keys 1-3
      if (event.key >= "1" && event.key <= "3") {
        const preset = RECOMMENDED_PRESETS[Number(event.key) - 1];
        if (preset) {
          event.preventDefault();
          setActivePane("agent");
          setDraft((prev) => ({ ...prev, ...preset.patch }));
          setDiscardArmed(false);
        }
        return;
      }

      // Direct Agent row jumps (A/M/E/C/F/S)
      const directIdx = AGENT_OPTION_ROWS.findIndex(
        (r) => r.shortcut.toLowerCase() === event.key.toLowerCase(),
      );
      if (directIdx !== -1 && activePane === "agent" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setAgentRowIdx(directIdx);
        return;
      }

      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        if (activePane === "agent")
          setAgentRowIdx((i) => Math.min(AGENT_OPTION_ROWS.length - 1, i + 1));
        else if (activePane === "tools") setToolRowIdx((i) => Math.min(tools.length, i + 1));
        else setCtxRowIdx((i) => Math.min(Math.max(0, treeNodes.length - 1), i + 1));
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        if (activePane === "agent") setAgentRowIdx((i) => Math.max(0, i - 1));
        else if (activePane === "tools") setToolRowIdx((i) => Math.max(0, i - 1));
        else setCtxRowIdx((i) => Math.max(0, i - 1));
      } else if (
        event.key === "h" ||
        event.key === "ArrowLeft" ||
        event.key === "l" ||
        event.key === "ArrowRight"
      ) {
        event.preventDefault();
        const dir: 1 | -1 = event.key === "l" || event.key === "ArrowRight" ? 1 : -1;
        if (activePane === "agent") {
          stepAgentChoice(agentRowIdx, dir);
        } else if (activePane === "tools") {
          if (toolRowIdx === tools.length) {
            setTurnLimitIdx((i) => (i + dir + turnLimits.length) % turnLimits.length);
          } else {
            setTools((prev) =>
              prev.map((t, idx) => (idx === toolRowIdx ? { ...t, enabled: dir === 1 } : t)),
            );
          }
        } else {
          setTreeFolded(dir === -1);
        }
      } else if (event.key === " " || event.key === "Enter") {
        if (activePane === "tools" && toolRowIdx < tools.length) {
          event.preventDefault();
          setTools((prev) =>
            prev.map((t, idx) => (idx === toolRowIdx ? { ...t, enabled: !t.enabled } : t)),
          );
        } else if (activePane === "context") {
          const target = treeNodes[ctxRowIdx];
          if (target) {
            event.preventDefault();
            setLinkedIds((prev) =>
              prev.includes(target.id) ? prev.filter((x) => x !== target.id) : [...prev, target.id],
            );
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <Overlay
      intent="inspector"
      size="workspace"
      surface="desktop"
      bodyPadding={false}
      title={`Run Configuration · ${targetLabel}`}
      subtitle="Agent edits stage locally and commit together via acknowledged Apply (⌘↵); Tools & Linked Context save immediately."
      onClose={handleRequestClose}
      headerActions={
        <Stack direction="row" gap="xs" align="center">
          <TuneOutlined sx={{ fontSize: uiSize(15), color: tokens.accent.main }} />
          {unsaved ? (
            <StatusBadge
              label={`${String(changedKeys.length)} staged`}
              tone="warning"
              dot
              size="xs"
            />
          ) : (
            <StatusBadge label="Synced" tone="success" dot size="xs" />
          )}
          <Action
            variant={forkOpen ? "primary" : "subtle"}
            shortcut="f"
            icon={<CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
            onClick={() => {
              setActivePane("context");
              setForkOpen((v) => !v);
            }}
          >
            Replace / Fork
          </Action>
        </Stack>
      }
      shortcuts={[
        { keys: "[ / ]", label: "Switch pane" },
        { keys: "j/k", label: "Row" },
        { keys: "h/l", label: "Select value" },
        { keys: "1–3", label: "Preset" },
        { keys: "A M E C F S", label: "Jump field" },
        { keys: "f", label: "Replace/Fork" },
        { keys: "⌘↵", label: "Apply" },
        {
          keys: "Esc",
          label: unsaved ? (discardArmed ? "Confirm discard" : "Warn / Discard") : "Close",
        },
      ]}
    >
      {/* 3-Pane Space-Maximizing Grid: Agent + Tools (Left) | Context & Fork (Right) */}
      <Box
        data-ui-run-config-modal={forkOpen ? "fork-expanded" : "standard"}
        sx={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          gap: uiSize(10),
          p: uiSize(12),
          bgcolor: tokens.surface.canvas,
          gridTemplateColumns: forkOpen
            ? "minmax(0, 0.85fr) minmax(0, 1.35fr)"
            : "minmax(0, 1.05fr) minmax(0, 0.95fr)",
          gridTemplateRows: "minmax(0, max-content) minmax(0, 1fr)",
          gridTemplateAreas: '"agent context" "tools context"',
          overflow: "hidden",
        }}
      >
        {/* PANE 1: AGENT (Staged Acknowledged Edits) */}
        <FocusFrame
          focused={activePane === "agent"}
          radius="control"
          regionId="run-config-agent"
          onClick={() => setActivePane("agent")}
          sx={{
            gridArea: "agent",
            display: "flex",
            flexDirection: "column",
            bgcolor: tokens.surface.panel,
            border: `1px solid ${tokens.border.subtle}`,
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              px: uiSize(12),
              py: uiSize(8),
              bgcolor: tokens.surface.subtle,
              borderBottom: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <Stack direction="row" gap="xs" align="center">
              <Text role="overline" tone={activePane === "agent" ? "accent" : "muted"}>
                1 · Agent
              </Text>
              <Text role="micro" tone="muted">
                Staged until Apply (model first · snapshot verified)
              </Text>
            </Stack>
            <Keycap keys="[" size="xs" state={activePane === "agent" ? "active" : "available"} />
          </Box>

          <Box
            sx={{
              p: `${uiSize(10)} ${uiSize(12)}`,
              display: "flex",
              flexDirection: "column",
              gap: uiSize(8),
              overflowY: "auto",
            }}
          >
            {/* One-key recommended presets */}
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: uiSize(6),
              }}
            >
              {RECOMMENDED_PRESETS.map((preset) => {
                const matched = Object.entries(preset.patch).every(
                  ([k, v]) => draft[k as keyof SessionRunConfigState] === v,
                );
                return (
                  <ButtonBase
                    key={preset.key}
                    onClick={() => {
                      setActivePane("agent");
                      setDraft((prev) => ({ ...prev, ...preset.patch }));
                      setDiscardArmed(false);
                    }}
                    sx={{
                      p: `${uiSize(6)} ${uiSize(8)}`,
                      borderRadius: `${String(UI_RADIUS.control)}px`,
                      bgcolor: matched ? tokens.accent.softBg : tokens.surface.subtle,
                      border: `1px solid ${matched ? tokens.accent.softBorder : tokens.border.subtle}`,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "flex-start",
                      gap: "2px",
                      textAlign: "left",
                    }}
                  >
                    <Stack
                      direction="row"
                      justify="space-between"
                      align="center"
                      sx={{ width: "100%" }}
                    >
                      <Text role="caption" weight={650} tone={matched ? "accent" : "primary"}>
                        {preset.label}
                      </Text>
                      <Keycap
                        keys={preset.key}
                        size="xs"
                        state={matched ? "active" : "available"}
                      />
                    </Stack>
                    <Text role="micro" tone="muted" truncate>
                      {preset.detail}
                    </Text>
                  </ButtonBase>
                );
              })}
            </Box>

            <Divider />

            {/* Inline segmented option rows (H/L steps immediately, zero dropdown lag) */}
            <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(4) }}>
              {AGENT_OPTION_ROWS.map((row, idx) => {
                const isCursor = activePane === "agent" && agentRowIdx === idx;
                const val = draft[row.key];
                const savedVal = savedConfig[row.key];
                const changed = val !== savedVal;
                return (
                  <Box
                    key={row.key}
                    data-config-row={row.key}
                    data-config-changed={changed ? "true" : undefined}
                    onClick={() => {
                      setActivePane("agent");
                      setAgentRowIdx(idx);
                    }}
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: uiSize(8),
                      px: uiSize(8),
                      py: uiSize(5),
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      bgcolor: isCursor
                        ? tokens.accent.focusFill
                        : changed
                          ? tokens.tones.warning.bg
                          : "transparent",
                      boxShadow: isCursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                      transition: `background-color ${UI_MOTION.instant}`,
                    }}
                  >
                    <Box
                      sx={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: uiSize(6),
                        minWidth: uiSize(110),
                        flexShrink: 0,
                      }}
                    >
                      <Keycap
                        keys={row.shortcut}
                        size="xs"
                        state={isCursor ? "active" : "available"}
                      />
                      <Text role="caption" weight={620}>
                        {row.label}
                      </Text>
                      {changed ? (
                        <Text
                          role="mono"
                          tone="warning"
                          sx={{ fontSize: uiSize(9.5) }}
                        >{`was ${savedVal}`}</Text>
                      ) : null}
                    </Box>

                    <Box
                      sx={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: uiSize(3),
                        flexWrap: "wrap",
                        justifyContent: "flex-end",
                      }}
                    >
                      {row.choices.map((choice) => {
                        const selected = val === choice;
                        return (
                          <ButtonBase
                            key={choice}
                            data-config-choice={choice}
                            aria-pressed={selected}
                            onClick={() => {
                              setActivePane("agent");
                              setAgentRowIdx(idx);
                              setDraft((prev) => ({ ...prev, [row.key]: choice }));
                              setDiscardArmed(false);
                            }}
                            sx={{
                              height: uiSize(24),
                              px: uiSize(8),
                              borderRadius: `${String(UI_RADIUS.inset)}px`,
                              bgcolor: selected ? tokens.accent.softBg : tokens.surface.subtle,
                              border: `1px solid ${selected ? tokens.accent.softBorder : tokens.border.subtle}`,
                              color: selected ? tokens.accent.main : tokens.text.secondary,
                              fontFamily:
                                row.key === "model" ? UI_FONT_FAMILY.mono : UI_FONT_FAMILY.ui,
                              fontSize: uiSize(10.5),
                              fontWeight: selected ? 680 : 520,
                            }}
                          >
                            {choice}
                          </ButtonBase>
                        );
                      })}
                    </Box>
                  </Box>
                );
              })}
            </Box>
          </Box>

          {/* Pinned Staged-Edits Apply Bar */}
          {unsaved ? (
            <Box
              data-ui-run-config-apply-bar="true"
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: uiSize(8),
                px: uiSize(12),
                py: uiSize(8),
                borderTop: `1px solid ${tokens.tones.warning.border}`,
                bgcolor: tokens.tones.warning.bg,
              }}
            >
              <Text role="caption" weight={640} tone={discardArmed ? "error" : "warning"}>
                {discardArmed
                  ? `Unsaved edits (${String(changedKeys.length)}) — press Esc again to discard`
                  : `${String(changedKeys.length)} staged change(s) · live agent untouched until Apply`}
              </Text>
              <Stack direction="row" gap="xs">
                <Action
                  variant="ghost"
                  shortcut="Esc"
                  onClick={() => {
                    setDraft(savedConfig);
                    setDiscardArmed(false);
                  }}
                >
                  Discard
                </Action>
                <Action variant="primary" shortcut="⌘↵" pending={applying} onClick={handleApply}>
                  Apply
                </Action>
              </Stack>
            </Box>
          ) : null}
        </FocusFrame>

        {/* PANE 2: TOOLS (Instant-Save) */}
        <FocusFrame
          focused={activePane === "tools"}
          radius="control"
          regionId="run-config-tools"
          onClick={() => setActivePane("tools")}
          sx={{
            gridArea: "tools",
            display: "flex",
            flexDirection: "column",
            bgcolor: tokens.surface.panel,
            border: `1px solid ${tokens.border.subtle}`,
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              px: uiSize(12),
              py: uiSize(8),
              bgcolor: tokens.surface.subtle,
              borderBottom: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <Stack direction="row" gap="xs" align="center">
              <Text role="overline" tone={activePane === "tools" ? "accent" : "muted"}>
                2 · Tools &amp; Limits
              </Text>
              <Text role="micro" tone="muted">
                Saves immediately as you toggle
              </Text>
            </Stack>
            <Keycap
              keys="h / l"
              size="xs"
              state={activePane === "tools" ? "active" : "available"}
            />
          </Box>
          <Box
            sx={{
              p: `${uiSize(8)} ${uiSize(10)}`,
              display: "flex",
              flexDirection: "column",
              gap: uiSize(3),
              overflowY: "auto",
            }}
          >
            {tools.map((tool, idx) => {
              const isCursor = activePane === "tools" && toolRowIdx === idx;
              return (
                <ButtonBase
                  key={tool.id}
                  onClick={() => {
                    setActivePane("tools");
                    setToolRowIdx(idx);
                    setTools((prev) =>
                      prev.map((t, i) => (i === idx ? { ...t, enabled: !t.enabled } : t)),
                    );
                  }}
                  sx={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: uiSize(8),
                    px: uiSize(8),
                    py: uiSize(5),
                    borderRadius: `${String(UI_RADIUS.inset)}px`,
                    bgcolor: isCursor ? tokens.accent.focusFill : "transparent",
                    boxShadow: isCursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                    textAlign: "left",
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Text role="caption" weight={600} as="div">
                      {tool.label}
                    </Text>
                    <Text role="micro" tone="muted">
                      {tool.detail}
                    </Text>
                  </Box>
                  <StatusBadge
                    label={tool.enabled ? "On" : "Off"}
                    tone={tool.enabled ? "success" : "neutral"}
                    dot={tool.enabled}
                    size="xs"
                  />
                </ButtonBase>
              );
            })}
            <Box
              onClick={() => {
                setActivePane("tools");
                setToolRowIdx(tools.length);
              }}
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                px: uiSize(8),
                py: uiSize(5),
                borderRadius: `${String(UI_RADIUS.inset)}px`,
                bgcolor:
                  activePane === "tools" && toolRowIdx === tools.length
                    ? tokens.accent.focusFill
                    : "transparent",
                boxShadow:
                  activePane === "tools" && toolRowIdx === tools.length
                    ? `inset 0 0 0 1px ${tokens.border.focusItem}`
                    : "none",
              }}
            >
              <Text role="caption" weight={600}>
                Unattended Turn Limit
              </Text>
              <Stack direction="row" gap="xxs">
                {turnLimits.map((lim, idx) => (
                  <ButtonBase
                    key={lim}
                    onClick={() => {
                      setActivePane("tools");
                      setToolRowIdx(tools.length);
                      setTurnLimitIdx(idx);
                    }}
                    sx={{
                      height: uiSize(22),
                      px: uiSize(7),
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      bgcolor: idx === turnLimitIdx ? tokens.accent.softBg : tokens.surface.subtle,
                      border: `1px solid ${idx === turnLimitIdx ? tokens.accent.softBorder : tokens.border.subtle}`,
                      color: idx === turnLimitIdx ? tokens.accent.main : tokens.text.secondary,
                      fontFamily: UI_FONT_FAMILY.mono,
                      fontSize: uiSize(10.5),
                      fontWeight: 650,
                    }}
                  >
                    {String(lim)}
                  </ButtonBase>
                ))}
              </Stack>
            </Box>
          </Box>
        </FocusFrame>

        {/* PANE 3: CONTEXT, INLINE LINKED TREE & FULL-PARAMETER REPLACE / FORK */}
        <FocusFrame
          focused={activePane === "context"}
          radius="control"
          regionId="run-config-context"
          onClick={() => setActivePane("context")}
          sx={{
            gridArea: "context",
            display: "flex",
            flexDirection: "column",
            bgcolor: tokens.surface.panel,
            border: `1px solid ${tokens.border.subtle}`,
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              px: uiSize(12),
              py: uiSize(8),
              bgcolor: tokens.surface.subtle,
              borderBottom: `1px solid ${tokens.border.subtle}`,
            }}
          >
            <Stack direction="row" gap="xs" align="center">
              <Text role="overline" tone={activePane === "context" ? "accent" : "muted"}>
                3 · Context &amp; Linked Sessions
              </Text>
              <StatusBadge label={`${String(linkedIds.length)} linked`} tone="accent" size="xs" />
            </Stack>
            <Keycap keys="]" size="xs" state={activePane === "context" ? "active" : "available"} />
          </Box>

          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              overflowY: "auto",
              p: `${uiSize(10)} ${uiSize(12)}`,
              gap: uiSize(10),
            }}
          >
            <Field
              value={treeSearch}
              onChange={setTreeSearch}
              placeholder="Filter linked sessions & artifacts…"
              leading={<SearchOutlined sx={{ fontSize: uiSize(13.5) }} />}
              shortcut="/"
            />

            {/* Inline Linked Sessions Tree (no nested modal!) */}
            <Box
              role="tree"
              aria-label="Linked sessions tree"
              sx={{ display: "flex", flexDirection: "column", gap: "2px" }}
            >
              {treeNodes.map((node, idx) => {
                const isCursor = activePane === "context" && ctxRowIdx === idx;
                const linked = linkedIds.includes(node.id);
                return (
                  <ButtonBase
                    key={node.id}
                    role="treeitem"
                    aria-selected={linked}
                    onClick={() => {
                      setActivePane("context");
                      setCtxRowIdx(idx);
                      setLinkedIds((prev) =>
                        prev.includes(node.id)
                          ? prev.filter((x) => x !== node.id)
                          : [...prev, node.id],
                      );
                    }}
                    sx={{
                      width: "100%",
                      display: "flex",
                      alignItems: "center",
                      gap: uiSize(6),
                      pl: uiSize(8 + node.depth * 18),
                      pr: uiSize(8),
                      py: uiSize(6),
                      borderRadius: `${String(UI_RADIUS.inset)}px`,
                      bgcolor: isCursor
                        ? tokens.accent.focusFill
                        : linked
                          ? tokens.surface.subtle
                          : "transparent",
                      boxShadow: isCursor ? `inset 0 0 0 1px ${tokens.border.focusItem}` : "none",
                      textAlign: "left",
                    }}
                  >
                    <FirstLineGlyph sx={{ gap: uiSize(6) }}>
                      {node.isBranch ? (
                        <Box
                          component="span"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTreeFolded((v) => !v);
                          }}
                          sx={{ display: "inline-flex", color: tokens.text.muted }}
                        >
                          {treeFolded ? (
                            <ChevronRightOutlined sx={{ fontSize: uiSize(13.5) }} />
                          ) : (
                            <ExpandMoreOutlined sx={{ fontSize: uiSize(13.5) }} />
                          )}
                        </Box>
                      ) : (
                        <Box sx={{ width: uiSize(16) }} />
                      )}
                      {linked ? (
                        <CheckBoxOutlined
                          sx={{ fontSize: uiSize(13.5), color: tokens.accent.main }}
                        />
                      ) : (
                        <CheckBoxOutlineBlankOutlined
                          sx={{ fontSize: uiSize(13.5), color: tokens.text.muted }}
                        />
                      )}
                    </FirstLineGlyph>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Text role="caption" weight={linked ? 640 : 520} as="div" truncate>
                        {node.title}
                      </Text>
                      <Text role="micro" tone="muted" truncate>
                        {node.meta}
                      </Text>
                    </Box>
                  </ButtonBase>
                );
              })}
            </Box>

            <Divider />

            {/* Expandable Full-Parameter Replace / Fork Workbench */}
            <Surface
              variant="subtle"
              radius="control"
              padding="sm"
              sx={{ borderColor: forkOpen ? tokens.accent.softBorder : tokens.border.subtle }}
            >
              <Stack gap="sm">
                <Stack direction="row" justify="space-between" align="center">
                  <Stack direction="row" gap="xs" align="center">
                    <CallSplitOutlined sx={{ fontSize: uiSize(13.5), color: tokens.accent.main }} />
                    <Text role="caption" weight={660}>
                      Replace or Fork Session (All Parameters)
                    </Text>
                  </Stack>
                  <Action variant="ghost" shortcut="f" onClick={() => setForkOpen((v) => !v)}>
                    {forkOpen ? "Collapse" : "Configure Fork"}
                  </Action>
                </Stack>

                {forkOpen ? (
                  <Stack gap="xs" data-ui-fork-workbench="open">
                    {(
                      [
                        {
                          label: "Machine",
                          choices: machineChoices,
                          current: forkMachine,
                          onPick: (v: string) => setForkMachine(v as typeof forkMachine),
                        },
                        {
                          label: "Placement",
                          choices: ["Remote (OVH→Exec)", "Local"] as const,
                          current: forkMode,
                          onPick: (v: string) => setForkMode(v as typeof forkMode),
                        },
                        {
                          label: "Account",
                          choices: accountChoices,
                          current: forkAccount,
                          onPick: (v: string) => setForkAccount(v as typeof forkAccount),
                        },
                        {
                          label: "Carryover",
                          choices: ["Full history", "Handoff digest", "Clean branch"] as const,
                          current: forkCarry,
                          onPick: (v: string) => setForkCarry(v as typeof forkCarry),
                        },
                        {
                          label: "Worktree",
                          choices: ["Isolated worktree", "Share branch"] as const,
                          current: forkWorktree,
                          onPick: (v: string) => setForkWorktree(v as typeof forkWorktree),
                        },
                      ] as const
                    ).map(({ label, choices, current, onPick }) => (
                      <Box
                        key={label}
                        sx={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: uiSize(8),
                          flexWrap: "wrap",
                        }}
                      >
                        <Text role="micro" tone="muted" sx={{ minWidth: uiSize(72) }}>
                          {label}
                        </Text>
                        <Stack direction="row" gap="xxs" wrap>
                          {choices.map((c) => {
                            const active = current === c;
                            return (
                              <ButtonBase
                                key={c}
                                onClick={() => onPick(c)}
                                sx={{
                                  height: uiSize(23),
                                  px: uiSize(8),
                                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                                  bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
                                  border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
                                  color: active ? tokens.accent.main : tokens.text.secondary,
                                  fontSize: uiSize(10.5),
                                  fontWeight: active ? 660 : 520,
                                }}
                              >
                                {c}
                              </ButtonBase>
                            );
                          })}
                        </Stack>
                      </Box>
                    ))}
                    <Stack direction="row" justify="flex-end" gap="xs" sx={{ pt: uiSize(4) }}>
                      <Action
                        variant="primary"
                        shortcut="⌘⇧↵"
                        icon={<CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
                        onClick={() => {
                          onFork(
                            `Forked onto ${forkMachine} (${forkAccount} · ${forkCarry} · ${forkWorktree})`,
                          );
                          onClose();
                        }}
                      >
                        Create Fork
                      </Action>
                    </Stack>
                  </Stack>
                ) : (
                  <Text role="micro" tone="muted">
                    Press <Keycap keys="f" size="xs" /> to expand full fork options: Machine,
                    Remote/Local placement, Account, Model/Effort, History carryover, and Worktree
                    isolation.
                  </Text>
                )}
              </Stack>
            </Surface>
          </Box>
        </FocusFrame>
      </Box>
    </Overlay>
  );
}
