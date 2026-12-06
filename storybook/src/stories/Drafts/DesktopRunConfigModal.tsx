import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CallSplitOutlined,
  CheckBoxOutlineBlankOutlined,
  CheckBoxOutlined,
  ChevronRightOutlined,
  ExpandMoreOutlined,
  SearchOutlined,
  SwapHorizRounded,
  UndoRounded,
  BoltRounded,
} from "@mui/icons-material";
import {
  Action,
  CacheImpactConfirm,
  CacheImpactMark,
  Divider,
  Field,
  FirstLineGlyph,
  FocusFrame,
  Keycap,
  Overlay,
  Stack,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  needsCacheConfirm,
  uiSize,
  useUiTokens,
  type CacheImpactChange,
  type CacheImpactState,
  type QuotaAccountReading,
  type RunConfigSummaryItem,
} from "@cowboy/web/ui";

import {
  DEMO_PROVIDERS,
  isDemoProvider,
  modelLabel,
  presetEffort,
} from "../../fixtures/providerFacts";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import { useDesktopCockpitData } from "./DesktopCockpitDataContext";
import {
  compactModelName,
  projectQuotas,
  sessionAccount,
  sessionModel,
  targetSessionId,
} from "./desktopCockpitData";
import type { PromptTarget } from "./cockpitFixtures";
import {
  DEMO_ACCOUNT_CHOICES,
  DELEGATED_INPUTS,
  EXECUTOR_PRESETS,
  INITIAL_DELEGATION,
  SESSION_CACHE,
  cacheFactsLine,
  type DelegationSettings,
} from "./desktopPromptFixtures";
import {
  DELEGATION_ROWS,
  DelegatedInputsSection,
  DelegationSection,
  FieldLabel,
  SegChoice,
  fieldRowSx,
} from "./DesktopDelegationPanel";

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
  /** L56: does changing this option discard the Provider's prompt cache? */
  readonly cacheImpact: boolean;
  readonly reason: string;
}

const BASE_AGENT_OPTION_ROWS: readonly OptionRowSpec[] = [
  {
    key: "access",
    shortcut: "A",
    label: "Access",
    choices: ["Manual", "Plan only", "Accept edits", "Full access"],
    cacheImpact: false,
    reason: "",
  },
  {
    key: "model",
    shortcut: "M",
    label: "Model",
    choices: ["6.2 Sol", "Gemini 4 Neon", "Opus 4.6", "Astra Max"],
    cacheImpact: true,
    reason: "a cache belongs to one model; the next turn starts a new one",
  },
  {
    key: "effort",
    shortcut: "E",
    label: "Effort",
    choices: ["Low", "Medium", "High", "Max"],
    cacheImpact: true,
    reason: "reasoning effort is part of the cached request prefix",
  },
  {
    key: "collab",
    shortcut: "C",
    label: "Behavior",
    choices: ["Default", "Pair", "Autonomous"],
    cacheImpact: true,
    reason: "the behavior preset rewrites the system instructions",
  },
  {
    key: "fast",
    shortcut: "F",
    label: "Fast mode",
    choices: ["Fast off", "Fast on"],
    cacheImpact: false,
    reason: "",
  },
  {
    key: "suggestions",
    shortcut: "S",
    label: "Suggestions",
    choices: ["Suggestions on", "Suggestions off"],
    cacheImpact: true,
    reason: "unclassified option — counted as cache-breaking",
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

interface PendingCacheConfirm {
  readonly changes: readonly CacheImpactChange[];
  readonly apply: () => void;
  readonly fork?: (() => void) | undefined;
}

function quotaHint(reading: QuotaAccountReading | undefined): string {
  if (!reading) return "no reading";
  if (reading.balance) return reading.balance;
  const windows = reading.groups?.flatMap((g) => g.windows) ?? (reading.summary ? [reading.summary] : []);
  return windows
    .slice(0, 2)
    .map((w) => `${w.windowLabel} ${String(Math.round(w.remaining))}%`)
    .join(" · ");
}

function quotaLow(reading: QuotaAccountReading | undefined): boolean {
  const windows = reading?.groups?.flatMap((g) => g.windows) ?? [];
  return windows.some((w) => w.remaining < 25);
}

/**
 * Run Configuration (`␣TR`): a three-pane Vim workbench.
 *
 * - Agent: presets `1`–`9`, options `A M E C F S`, Account `U`. Edits stage as
 *   a draft (`was …` deltas) and `⌘↵` applies them together; when the staged
 *   set would discard a warm prompt cache, the one `CacheImpactConfirm`
 *   (L56) asks first — `⌘↵` apply and rebuild, `⇧↵` fork with the changes.
 *   After an apply, `⌘Z` reverts to the previous configuration.
 * - Tools: tools, unattended turn limit, Delegation (`G X N`). Tool and
 *   delegation-tool toggles confirm the cache impact, then save.
 * - Context: questions delegated children wait on (`1`–`9` answer, `I` free
 *   text), the linked-session tree, and Replace or fork (`R`): `⌘↵` replace,
 *   `⌘⇧↵` fork.
 * - `[`/`]` or `Ctrl-H/L` switch panes, `J/K` rows, `H/L` change the field.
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
  const { snapshot, rootId } = useDesktopCockpitData();
  const session = snapshot.sessions.find((s) => s.id === sessionId);
  const provider = isDemoProvider(session?.provider) ? session.provider : "antigravity";
  const providerFacts = DEMO_PROVIDERS[provider];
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
  const ACCOUNT_ROW = AGENT_OPTION_ROWS.length;
  const RECOMMENDED_PRESETS = providerFacts.manifest.configuration.presets
    .slice()
    .sort((a, b) => Number(b.is_default) - Number(a.is_default))
    .slice(0, 3)
    .map((preset, index) => ({
      key: String(index + 1),
      label: preset.name,
      detail: preset.detail,
      patch: { model: modelLabel(provider, preset.values.model), effort: presetEffort(preset) },
    }));
  const machineChoices = snapshot.machines
    .filter((m) => m.components.some((component) => component.id.slot === provider))
    .map((m) => m.display_name);

  const promptTarget = (["conv", "worker-m1", "worker-m2a", "fork1"] as const).find(
    (t) => targetSessionId(t, rootId) === sessionId,
  ) as PromptTarget | undefined;
  const cache: CacheImpactState = promptTarget ? SESSION_CACHE[promptTarget] : { state: "unknown" };

  const quotas = projectQuotas(snapshot);
  const accounts = DEMO_ACCOUNT_CHOICES.map((acc) => ({
    ...acc,
    compatible: acc.harnesses.includes(provider),
    reading: quotas.find((q) => q.id === acc.id),
  }));
  const compatibleAccounts = accounts.filter((a) => a.compatible);

  const [activePane, setActivePane] = useState<ConfigPaneId>(initialFocusFork ? "context" : "agent");
  const [agentRowIdx, setAgentRowIdx] = useState(0);
  const [toolRowIdx, setToolRowIdx] = useState(0);
  const [ctxRowIdx, setCtxRowIdx] = useState(0);

  // Staged Agent draft (acknowledged write — never mutates live agent until Apply)
  const [draft, setDraft] = useState<SessionRunConfigState>(savedConfig);
  const [savedAccountId, setSavedAccountId] = useState<string>(session?.provider_account_id ?? providerFacts.account);
  const [draftAccountId, setDraftAccountId] = useState<string>(savedAccountId);
  const [previous, setPrevious] = useState<{ config: SessionRunConfigState; accountId: string } | null>(null);
  const [applying, setApplying] = useState(false);
  const [discardArmed, setDiscardArmed] = useState(false);
  const [cacheConfirm, setCacheConfirm] = useState<PendingCacheConfirm | null>(null);

  const [tools, setTools] = useState([
    { id: "cowboy-mcp", label: "Cowboy MCP (Calls & Sessions)", detail: "On-demand fallback", enabled: true },
    { id: "matrix-mem", label: "Matrix Memory Recall", detail: "Evidence-backed session recall", enabled: true },
    { id: "chrome-bridge", label: "Chrome Debug Bridge (Hawk)", detail: "Anonymous default profile :9222", enabled: true },
    { id: "web-search", label: "Web Search", detail: "Read-only research queries", enabled: true },
  ]);
  const [turnLimitIdx, setTurnLimitIdx] = useState(1);
  const turnLimits = [16, 32, 64, 128] as const;
  const [delegation, setDelegation] = useState<DelegationSettings>(INITIAL_DELEGATION);
  const TURN_ROW = tools.length;
  const DELEGATION_FIRST = tools.length + 1;

  const [treeSearch, setTreeSearch] = useState("");
  const [treeFolded, setTreeFolded] = useState(false);
  const [linkedIds, setLinkedIds] = useState<string[]>([sessionId, "doc-plan"]);
  const [forkOpen, setForkOpen] = useState(initialFocusFork);
  const [forkMachine, setForkMachine] = useState(session?.machine_id ?? "hawk");
  const [forkMode, setForkMode] = useState<"Remote (OVH→Exec)" | "Local">("Remote (OVH→Exec)");
  const [forkAccount, setForkAccount] = useState(compatibleAccounts[0]?.name ?? "");
  const [forkCarry, setForkCarry] = useState<"Full history" | "Handoff digest" | "Clean branch">("Full history");
  const [forkWorktree, setForkWorktree] = useState<"Isolated worktree" | "Share branch">("Isolated worktree");

  const delegatedInputs = promptTarget === "conv" ? DELEGATED_INPUTS : [];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [freeText, setFreeText] = useState<Record<string, string>>({});
  const freeTextEls = useRef<Record<string, HTMLInputElement | null>>({});
  const searchRef = useRef<HTMLDivElement | null>(null);
  const pendingG = useRef(false);

  const changedKeys = AGENT_OPTION_ROWS.filter((r) => draft[r.key] !== savedConfig[r.key]).map((r) => r.key);
  const accountChanged = draftAccountId !== savedAccountId;
  const stagedCount = changedKeys.length + (accountChanged ? 1 : 0);
  const unsaved = stagedCount > 0;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? id;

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
  const openInputs = delegatedInputs.filter((i) => answers[i.id] === undefined);
  const ctxRows = [...openInputs.map((i) => ({ kind: "input" as const, id: i.id })), ...treeNodes.map((n) => ({ kind: "node" as const, id: n.id }))];
  const ctxCursor = ctxRows[Math.min(ctxRowIdx, Math.max(0, ctxRows.length - 1))];

  // -------------------------------------------------------------------------
  // Cache-gated changes (L56)
  // -------------------------------------------------------------------------

  const gate = (changes: readonly CacheImpactChange[], apply: () => void, fork?: () => void) => {
    if (needsCacheConfirm(changes, cache)) setCacheConfirm({ changes, apply, fork });
    else apply();
  };

  const draftChanges = (from: SessionRunConfigState, to: SessionRunConfigState, fromAcc: string, toAcc: string): CacheImpactChange[] => [
    ...(fromAcc !== toAcc
      ? [
          {
            label: "Account",
            from: accountName(fromAcc),
            to: accountName(toAcc),
            reason: "caches are per account; the worker restarts signed in to the new one",
          },
        ]
      : []),
    ...AGENT_OPTION_ROWS.filter((r) => r.cacheImpact && from[r.key] !== to[r.key]).map((r) => ({
      label: r.label,
      from: String(from[r.key]),
      to: String(to[r.key]),
      reason: r.reason,
    })),
  ];

  const commitDraft = (config: SessionRunConfigState, accountId: string, rememberPrevious: boolean) => {
    setApplying(true);
    setDiscardArmed(false);
    globalThis.setTimeout(() => {
      if (rememberPrevious) setPrevious({ config: savedConfig, accountId: savedAccountId });
      onApply(config);
      setSavedAccountId(accountId);
      setDraft(config);
      setDraftAccountId(accountId);
      setApplying(false);
      onNotify(
        rememberPrevious
          ? `Applied ${String(stagedCount)} change(s) · agent acknowledged · ⌘Z reverts`
          : "Reverted to the previous configuration · agent acknowledged",
      );
    }, 220);
  };

  const forkWith = (summary: string) => {
    onFork(summary);
    onClose();
  };

  const handleApply = () => {
    if (!unsaved || applying) return;
    const changes = draftChanges(savedConfig, draft, savedAccountId, draftAccountId);
    gate(
      changes,
      () => commitDraft(draft, draftAccountId, true),
      () => forkWith(`Forked with ${changes.map((c) => `${c.label} ${c.to}`).join(", ")} · Main keeps its cache`),
    );
  };

  const handleRevert = () => {
    if (!previous) return;
    const changes = draftChanges(savedConfig, previous.config, savedAccountId, previous.accountId);
    gate(changes, () => {
      commitDraft(previous.config, previous.accountId, false);
      setPrevious(null);
    });
  };

  const toggleTool = (idx: number, enabled?: boolean) => {
    const tool = tools[idx];
    if (!tool) return;
    const next = enabled ?? !tool.enabled;
    if (next === tool.enabled) return;
    gate(
      [
        {
          label: "Tools",
          from: `${tool.label} ${tool.enabled ? "on" : "off"}`,
          to: `${tool.label} ${next ? "on" : "off"}`,
          reason: "tool definitions are part of the cached system prompt",
        },
      ],
      () => {
        setTools((prev) => prev.map((t, i) => (i === idx ? { ...t, enabled: next } : t)));
        onNotify(`${tool.label} ${next ? "enabled" : "disabled"} · saved`);
      },
    );
  };

  const changeDelegation = (next: DelegationSettings) => {
    if (next.allow !== delegation.allow) {
      gate(
        [
          {
            label: "Cowboy calls tools",
            from: delegation.allow ? "Delegation allowed" : "No delegation",
            to: next.allow ? "Delegation allowed" : "No delegation",
            reason: "the calls tools join or leave the agent's tool list",
          },
        ],
        () => setDelegation(next),
      );
    } else setDelegation(next);
  };

  const toggleLinked = (id: string) => {
    const linked = linkedIds.includes(id);
    const title = treeNodes.find((n) => n.id === id)?.title ?? id;
    gate(
      [
        {
          label: "Linked context",
          from: linked ? `${title} linked` : `${String(linkedIds.length)} linked`,
          to: linked ? "unlinked" : `${title} linked`,
          reason: "linked session summaries sit in the cached context prefix",
        },
      ],
      () => setLinkedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])),
    );
  };

  const answer = (id: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    const input = delegatedInputs.find((i) => i.id === id);
    onNotify(`Answered ${input?.childTitle ?? "child"} · it resumes now`);
  };

  const handleRequestClose = () => {
    if (unsaved && !discardArmed) {
      setDiscardArmed(true);
      return;
    }
    onClose();
  };

  const stepAgentChoice = (rowIdx: number, delta: 1 | -1) => {
    if (rowIdx === ACCOUNT_ROW) {
      const list = compatibleAccounts;
      const cur = Math.max(0, list.findIndex((a) => a.id === draftAccountId));
      const next = list[(cur + delta + list.length) % list.length];
      if (next) setDraftAccountId(next.id);
      setDiscardArmed(false);
      return;
    }
    const spec = AGENT_OPTION_ROWS[rowIdx];
    if (!spec) return;
    const curIdx = Math.max(0, spec.choices.indexOf(draft[spec.key] as never));
    const nextVal = spec.choices[(curIdx + delta + spec.choices.length) % spec.choices.length];
    if (nextVal !== undefined) {
      setDraft((prev) => ({ ...prev, [spec.key]: nextVal }));
      setDiscardArmed(false);
    }
  };

  const replaceOrFork = (mode: "replace" | "fork") => {
    const summary = `${forkMachine} · ${forkMode} · ${forkAccount} · ${forkCarry} · ${forkWorktree}`;
    if (mode === "fork") forkWith(`Forked onto ${summary}`);
    else {
      onNotify(`Replaced ${targetLabel} with a new agent on ${summary}`);
      onClose();
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      // The cache confirm owns the keyboard while it is open.
      if (cacheConfirm) {
        if (event.key === "Enter" && event.shiftKey && cacheConfirm.fork) {
          event.preventDefault();
          setCacheConfirm(null);
          cacheConfirm.fork();
        } else if (event.key === "Enter" && mod) {
          event.preventDefault();
          setCacheConfirm(null);
          cacheConfirm.apply();
        } else if (event.key === "Escape") {
          event.preventDefault();
          setCacheConfirm(null);
        }
        return;
      }
      if (mod && event.key === "Enter") {
        event.preventDefault();
        if (forkOpen && activePane === "context") replaceOrFork(event.shiftKey ? "fork" : "replace");
        else if (event.shiftKey && forkOpen) replaceOrFork("fork");
        else if (unsaved) handleApply();
        return;
      }
      if (mod && event.key.toLowerCase() === "z" && previous) {
        event.preventDefault();
        handleRevert();
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") {
        if (event.key === "Escape") {
          event.preventDefault();
          target?.blur();
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        handleRequestClose();
        return;
      }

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
      if (mod || event.altKey) return;
      const k = event.key;
      const lk = k.toLowerCase();
      if (k !== "g") pendingG.current = false;

      if (lk === "r") {
        event.preventDefault();
        setActivePane("context");
        setForkOpen((v) => !v);
        return;
      }

      if (k >= "1" && k <= "9") {
        event.preventDefault();
        if (activePane === "context" && ctxCursor?.kind === "input") {
          const input = delegatedInputs.find((i) => i.id === ctxCursor.id);
          const opt = input?.options[Number(k) - 1];
          if (input && opt) answer(input.id, opt);
        } else if (activePane === "agent") {
          const preset = RECOMMENDED_PRESETS[Number(k) - 1];
          if (preset) {
            setDraft((prev) => ({ ...prev, ...preset.patch }));
            setDiscardArmed(false);
          }
        }
        return;
      }

      if (activePane === "agent") {
        const directIdx = AGENT_OPTION_ROWS.findIndex((r) => r.shortcut.toLowerCase() === lk);
        if (directIdx !== -1) {
          event.preventDefault();
          setAgentRowIdx(directIdx);
          return;
        }
        if (lk === "u") {
          event.preventDefault();
          setAgentRowIdx(ACCOUNT_ROW);
          return;
        }
      }
      if (activePane === "tools") {
        const dIdx = (["g", "x", "n"] as const).indexOf(lk as "g");
        if (dIdx !== -1) {
          event.preventDefault();
          setToolRowIdx(DELEGATION_FIRST + dIdx);
          return;
        }
      }
      if (activePane === "context") {
        if (lk === "i" && ctxCursor?.kind === "input") {
          event.preventDefault();
          freeTextEls.current[ctxCursor.id]?.focus();
          return;
        }
        if (k === "/") {
          event.preventDefault();
          searchRef.current?.querySelector("input")?.focus();
          return;
        }
      }

      const rowsIn = (pane: ConfigPaneId) =>
        pane === "agent" ? ACCOUNT_ROW + 1 : pane === "tools" ? DELEGATION_FIRST + DELEGATION_ROWS.length : ctxRows.length;
      const setRow = (fn: (i: number) => number) => {
        if (activePane === "agent") setAgentRowIdx((i) => fn(i));
        else if (activePane === "tools") setToolRowIdx((i) => fn(i));
        else setCtxRowIdx((i) => fn(i));
      };
      const last = rowsIn(activePane) - 1;
      if (k === "j" || k === "ArrowDown") {
        event.preventDefault();
        setRow((i) => Math.min(last, i + 1));
      } else if (k === "k" || k === "ArrowUp") {
        event.preventDefault();
        setRow((i) => Math.max(0, i - 1));
      } else if (k === "G") {
        event.preventDefault();
        setRow(() => last);
      } else if (k === "g") {
        event.preventDefault();
        if (pendingG.current) setRow(() => 0);
        pendingG.current = !pendingG.current;
      } else if (k === "h" || k === "ArrowLeft" || k === "l" || k === "ArrowRight") {
        event.preventDefault();
        const dir: 1 | -1 = k === "l" || k === "ArrowRight" ? 1 : -1;
        if (activePane === "agent") stepAgentChoice(agentRowIdx, dir);
        else if (activePane === "tools") {
          if (toolRowIdx < TURN_ROW) toggleTool(toolRowIdx, dir === 1);
          else if (toolRowIdx === TURN_ROW)
            setTurnLimitIdx((i) => (i + dir + turnLimits.length) % turnLimits.length);
          else {
            const row = DELEGATION_ROWS[toolRowIdx - DELEGATION_FIRST];
            if (row === "allow") changeDelegation({ ...delegation, allow: dir === 1 });
            else if (row === "executor") {
              const list = EXECUTOR_PRESETS.filter((p) => !p.gate);
              const cur = Math.max(0, list.findIndex((p) => p.id === delegation.executor));
              const next = list[(cur + dir + list.length) % list.length];
              if (next) changeDelegation({ ...delegation, executor: next.id });
            } else if (row === "children") {
              const steps = [1, 2, 4] as const;
              const cur = steps.indexOf(delegation.maxChildren);
              changeDelegation({ ...delegation, maxChildren: steps[(cur + dir + steps.length) % steps.length]! });
            }
          }
        } else setTreeFolded(dir === -1);
      } else if (k === " " || k === "Enter") {
        if (activePane === "tools" && toolRowIdx < TURN_ROW) {
          event.preventDefault();
          toggleTool(toolRowIdx);
        } else if (activePane === "context" && ctxCursor?.kind === "node") {
          event.preventDefault();
          toggleLinked(ctxCursor.id);
        } else if (activePane === "context" && ctxCursor?.kind === "input") {
          event.preventDefault();
          freeTextEls.current[ctxCursor.id]?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const paneHeader = (index: number, title: string, note: string, pane: ConfigPaneId, trailing?: React.ReactNode) => (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        px: uiSize(12),
        minHeight: uiSize(34),
        bgcolor: tokens.surface.subtle,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        flexShrink: 0,
      }}
    >
      <Text role="overline" tone={activePane === pane ? "accent" : "muted"} sx={{ whiteSpace: "nowrap" }}>
        {`${String(index)} · ${title}`}
      </Text>
      <Text role="micro" tone="muted" truncate sx={{ flex: 1, minWidth: 0 }}>
        {note}
      </Text>
      {trailing}
    </Box>
  );

  return (
    <>
      <Overlay
        intent="inspector"
        size="workspace"
        surface="desktop"
        bodyPadding={false}
        title={`Run Configuration · ${targetLabel}`}
        subtitle={`${providerFacts.manifest.display.name} · ${accountName(savedAccountId)} · agent edits stage until Apply (⌘↵)`}
        onClose={handleRequestClose}
        headerActions={
          <Stack direction="row" gap="xs" align="center" sx={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
            <Box
              title="Prompt cache — changes marked ⚡ rebuild it"
              sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), color: cache.state === "cold" ? tokens.text.muted : tokens.tones.warning.fg }}
            >
              <BoltRounded sx={{ fontSize: uiSize(12.5) }} />
              <Text role="micro" tone="muted" sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
                {cacheFactsLine(cache)}
              </Text>
            </Box>
            {previous ? (
              <Action
                variant="subtle"
                shortcut="⌘Z"
                icon={<UndoRounded sx={{ fontSize: uiSize(13.5) }} />}
                onClick={handleRevert}
              >
                {`Revert to ${compactModelName(previous.config.model)}`}
              </Action>
            ) : null}
            <Action
              variant={forkOpen ? "primary" : "subtle"}
              shortcut="R"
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
          { keys: "[ ]", label: "Pane" },
          { keys: "J K", label: "Field" },
          { keys: "H L", label: "Change" },
          { keys: "1–9", label: activePane === "context" ? "Answer" : "Preset" },
          {
            keys: activePane === "agent" ? "A M E C F S U" : activePane === "tools" ? "G X N" : "I /",
            label: activePane === "context" ? "Free answer · Filter" : "Jump",
          },
          { keys: "R", label: "Replace / Fork" },
          { keys: "⌘↵", label: forkOpen && activePane === "context" ? "Replace" : "Apply" },
          ...(forkOpen ? [{ keys: "⌘⇧↵", label: "Fork" }] : []),
          ...(previous ? [{ keys: "⌘Z", label: "Revert" }] : []),
          {
            keys: "Esc",
            label: unsaved ? (discardArmed ? "Confirm discard" : "Warn / Discard") : "Close",
          },
        ]}
      >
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
            gridTemplateRows: "minmax(0, 1.25fr) minmax(0, 1fr)",
            gridTemplateAreas: '"agent context" "tools context"',
            overflow: "hidden",
            [`@media (max-width: ${uiSize(860)})`]: {
              gridTemplateColumns: "minmax(0, 1fr)",
              gridTemplateRows: "auto",
              gridTemplateAreas: '"agent" "tools" "context"',
              overflowY: "auto",
            },
          }}
        >
          {/* PANE 1: AGENT */}
          <FocusFrame
            focused={activePane === "agent"}
            radius="control"
            regionId="run-config-agent"
            onClick={() => setActivePane("agent")}
            sx={{
              gridArea: "agent",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
              overflow: "hidden",
            }}
          >
            {paneHeader(1, "Agent", "Staged until Apply · model first · ⚡ rebuilds the prompt cache", "agent")}
            <Box
              sx={{
                flex: 1,
                minHeight: 0,
                p: `${uiSize(10)} ${uiSize(12)}`,
                display: "flex",
                flexDirection: "column",
                gap: uiSize(8),
                overflowY: "auto",
              }}
            >
              {/* One-key recommended presets */}
              <Box
                data-ui-run-config-presets=""
                sx={{
                  display: "grid",
                  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${uiSize(150)}), 1fr))`,
                  gap: uiSize(6),
                }}
              >
                {RECOMMENDED_PRESETS.map((preset) => {
                  const matched = Object.entries(preset.patch).every(
                    ([key, v]) => draft[key as keyof SessionRunConfigState] === v,
                  );
                  return (
                    <ButtonBase
                      key={preset.key}
                      data-ui-preset-card={preset.key}
                      title={`${preset.label} — ${preset.detail}`}
                      onClick={() => {
                        setActivePane("agent");
                        setDraft((prev) => ({ ...prev, ...preset.patch }));
                        setDiscardArmed(false);
                      }}
                      sx={{
                        minWidth: 0,
                        p: uiSize(8),
                        borderRadius: `${String(UI_RADIUS.control)}px`,
                        bgcolor: matched ? tokens.accent.softBg : tokens.surface.subtle,
                        border: `1px solid ${matched ? tokens.accent.softBorder : tokens.border.subtle}`,
                        display: "grid",
                        gridTemplateColumns: "minmax(0, 1fr) auto",
                        columnGap: uiSize(6),
                        rowGap: "2px",
                        alignItems: "start",
                        justifyItems: "start",
                        textAlign: "left",
                      }}
                    >
                      <Text
                        role="caption"
                        weight={650}
                        tone={matched ? "accent" : "primary"}
                        truncate
                        sx={{ width: "100%", lineHeight: 1.45 }}
                      >
                        {preset.label}
                      </Text>
                      <Box sx={{ display: "inline-flex", alignItems: "center", height: `calc(${UI_TYPE.md} * 1.45)` }}>
                        <Keycap keys={preset.key} size="xs" state={matched ? "active" : "available"} />
                      </Box>
                      <Text
                        role="micro"
                        tone="muted"
                        sx={{
                          gridColumn: "1 / -1",
                          width: "100%",
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                          overflowWrap: "anywhere",
                        }}
                      >
                        {preset.detail}
                      </Text>
                    </ButtonBase>
                  );
                })}
              </Box>

              <Divider />

              <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(2) }}>
                {AGENT_OPTION_ROWS.map((row, idx) => {
                  const isCursor = activePane === "agent" && agentRowIdx === idx;
                  const val = draft[row.key];
                  const changed = val !== savedConfig[row.key];
                  return (
                    <Box
                      key={row.key}
                      data-config-row={row.key}
                      data-config-changed={changed ? "true" : undefined}
                      onClick={() => {
                        setActivePane("agent");
                        setAgentRowIdx(idx);
                      }}
                      sx={fieldRowSx(tokens, isCursor, changed)}
                    >
                      <FieldLabel
                        keys={row.shortcut}
                        label={row.label}
                        cursor={isCursor}
                        cacheImpact={row.cacheImpact}
                        was={changed ? String(savedConfig[row.key]) : undefined}
                      />
                      <Box
                        sx={{
                          flex: 1,
                          minWidth: 0,
                          display: "flex",
                          flexWrap: "wrap",
                          gap: uiSize(3),
                          justifyContent: "flex-end",
                        }}
                      >
                        {row.choices.map((choice) => (
                          <SegChoice
                            key={choice}
                            selected={val === choice}
                            mono={row.key === "model"}
                            onClick={() => {
                              setActivePane("agent");
                              setAgentRowIdx(idx);
                              setDraft((prev) => ({ ...prev, [row.key]: choice }));
                              setDiscardArmed(false);
                            }}
                          >
                            {choice}
                          </SegChoice>
                        ))}
                      </Box>
                    </Box>
                  );
                })}

                {/* Account: same-harness accounts switch in place; others need Replace. */}
                <Box
                  data-config-row="account"
                  data-config-changed={accountChanged ? "true" : undefined}
                  onClick={() => {
                    setActivePane("agent");
                    setAgentRowIdx(ACCOUNT_ROW);
                  }}
                  sx={fieldRowSx(tokens, activePane === "agent" && agentRowIdx === ACCOUNT_ROW, accountChanged)}
                >
                  <FieldLabel
                    keys="U"
                    label="Account"
                    cursor={activePane === "agent" && agentRowIdx === ACCOUNT_ROW}
                    cacheImpact
                    was={accountChanged ? accountName(savedAccountId) : undefined}
                  />
                  <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: uiSize(3) }}>
                    <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(3), justifyContent: "flex-end" }}>
                      {accounts.map((acc) => {
                        const selected = draftAccountId === acc.id;
                        const low = quotaLow(acc.reading);
                        return (
                          <SegChoice
                            key={acc.id}
                            selected={selected}
                            disabled={!acc.compatible}
                            title={
                              acc.compatible
                                ? `${acc.name} · ${acc.brand} ${acc.plan}${acc.modelAfter && acc.harnesses[0] !== provider ? ` — model becomes ${acc.modelAfter}` : ""}`
                                : `${acc.name} runs a different harness — use Replace (R)`
                            }
                            onClick={() => {
                              setDraftAccountId(acc.id);
                              setDiscardArmed(false);
                            }}
                          >
                            <Box component="span" sx={{ fontWeight: selected ? 700 : 600 }}>
                              {acc.name}
                            </Box>
                            <Box
                              component="span"
                              sx={{
                                fontFamily: UI_FONT_FAMILY.mono,
                                fontSize: UI_TYPE.xs,
                                color: low ? tokens.tones.warning.fg : selected ? tokens.accent.main : tokens.text.muted,
                                ml: uiSize(3),
                              }}
                            >
                              {acc.compatible ? quotaHint(acc.reading) : `${quotaHint(acc.reading)} · via R`}
                            </Box>
                          </SegChoice>
                        );
                      })}
                    </Box>
                    <Text role="micro" tone="muted" sx={{ textAlign: "right" }}>
                      {accountChanged
                        ? `Restarts the worker on ${accountName(draftAccountId)}; the conversation resumes (session/load)${
                            accounts.find((a) => a.id === draftAccountId)?.modelAfter && provider !== "deepseek-harness"
                              ? ` · model becomes ${accounts.find((a) => a.id === draftAccountId)?.modelAfter ?? ""}`
                              : ""
                          }`
                        : `${providerFacts.manifest.display.name} accounts switch in place · others need Replace`}
                    </Text>
                  </Box>
                </Box>
              </Box>
            </Box>

            {unsaved ? (
              <Box
                data-ui-run-config-apply-bar="true"
                sx={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  justifyContent: "space-between",
                  gap: uiSize(8),
                  px: uiSize(12),
                  py: uiSize(8),
                  borderTop: `1px solid ${tokens.tones.warning.border}`,
                  bgcolor: tokens.tones.warning.bg,
                  flexShrink: 0,
                }}
              >
                <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), minWidth: 0 }}>
                  {draftChanges(savedConfig, draft, savedAccountId, draftAccountId).length ? <CacheImpactMark /> : null}
                  <Text role="caption" weight={640} tone={discardArmed ? "error" : "warning"}>
                    {discardArmed
                      ? `Unsaved edits (${String(stagedCount)}) — Esc again discards`
                      : `${String(stagedCount)} staged · live agent untouched until Apply`}
                  </Text>
                </Box>
                <Stack direction="row" gap="xs">
                  <Action
                    variant="ghost"
                    shortcut="Esc"
                    onClick={() => {
                      setDraft(savedConfig);
                      setDraftAccountId(savedAccountId);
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

          {/* PANE 2: TOOLS & DELEGATION */}
          <FocusFrame
            focused={activePane === "tools"}
            radius="control"
            regionId="run-config-tools"
            onClick={() => setActivePane("tools")}
            sx={{
              gridArea: "tools",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
              overflow: "hidden",
            }}
          >
            {paneHeader(2, "Tools & Delegation", "Saves as you change · ⚡ asks first while the cache is warm", "tools")}
            <Box
              sx={{
                flex: 1,
                minHeight: 0,
                p: `${uiSize(6)} ${uiSize(10)}`,
                display: "flex",
                flexDirection: "column",
                gap: uiSize(2),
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
                      toggleTool(idx);
                    }}
                    sx={{ ...fieldRowSx(tokens, isCursor), width: "100%", alignItems: "center", textAlign: "left" }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6) }}>
                        <Text role="caption" weight={600} truncate>
                          {tool.label}
                        </Text>
                        <CacheImpactMark />
                      </Box>
                      <Text role="micro" tone="muted" as="div" truncate>
                        {tool.detail}
                      </Text>
                    </Box>
                    <Box sx={{ display: "flex", gap: uiSize(3) }}>
                      <SegChoice selected={!tool.enabled} onClick={() => toggleTool(idx, false)}>
                        Off
                      </SegChoice>
                      <SegChoice selected={tool.enabled} onClick={() => toggleTool(idx, true)}>
                        On
                      </SegChoice>
                    </Box>
                  </ButtonBase>
                );
              })}
              <Box
                onClick={() => {
                  setActivePane("tools");
                  setToolRowIdx(TURN_ROW);
                }}
                sx={{ ...fieldRowSx(tokens, activePane === "tools" && toolRowIdx === TURN_ROW), alignItems: "center" }}
              >
                <Text role="caption" weight={600} sx={{ flex: 1 }}>
                  Unattended turn limit
                </Text>
                <Stack direction="row" gap="xxs">
                  {turnLimits.map((lim, idx) => (
                    <SegChoice key={lim} mono selected={idx === turnLimitIdx} onClick={() => setTurnLimitIdx(idx)}>
                      {String(lim)}
                    </SegChoice>
                  ))}
                </Stack>
              </Box>
              <DelegationSection
                value={delegation}
                cursorRow={activePane === "tools" ? toolRowIdx - DELEGATION_FIRST : -1}
                onFocusRow={(row) => {
                  setActivePane("tools");
                  setToolRowIdx(DELEGATION_FIRST + row);
                }}
                onChange={changeDelegation}
              />
            </Box>
          </FocusFrame>

          {/* PANE 3: CONTEXT — delegated inputs, linked sessions, Replace / Fork */}
          <FocusFrame
            focused={activePane === "context"}
            radius="control"
            regionId="run-config-context"
            onClick={() => setActivePane("context")}
            sx={{
              gridArea: "context",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
              overflow: "hidden",
            }}
          >
            {paneHeader(
              3,
              "Context",
              `${String(linkedIds.length)} linked · ⚡ linking rebuilds the cache`,
              "context",
            )}
            <Box
              sx={{
                flex: 1,
                minHeight: 0,
                display: "flex",
                flexDirection: forkOpen ? "row" : "column",
                gap: uiSize(12),
                overflow: "hidden",
                p: `${uiSize(10)} ${uiSize(12)}`,
                [`@media (max-width: ${uiSize(1100)})`]: { flexDirection: "column", overflowY: "auto" },
              }}
            >
              <Box
                sx={{
                  flex: forkOpen ? "1 1 50%" : 1,
                  minWidth: 0,
                  minHeight: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: uiSize(10),
                  overflowY: "auto",
                }}
              >
                <DelegatedInputsSection
                  inputs={delegatedInputs}
                  answers={answers}
                  cursorId={activePane === "context" && ctxCursor?.kind === "input" ? ctxCursor.id : null}
                  onFocus={(id) => {
                    setActivePane("context");
                    const idx = ctxRows.findIndex((r) => r.kind === "input" && r.id === id);
                    if (idx >= 0) setCtxRowIdx(idx);
                  }}
                  onAnswer={answer}
                  freeText={freeText}
                  onFreeText={(id, text) => setFreeText((prev) => ({ ...prev, [id]: text }))}
                  freeTextRef={(id, el) => {
                    freeTextEls.current[id] = el;
                  }}
                />

                <Box ref={searchRef}>
                  <Field
                    value={treeSearch}
                    onChange={setTreeSearch}
                    placeholder="Filter sessions & artifacts to link…"
                    leading={<SearchOutlined sx={{ fontSize: uiSize(13.5) }} />}
                    shortcut="/"
                  />
                </Box>

                <Box role="tree" aria-label="Linked sessions tree" sx={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  {treeNodes.map((node) => {
                    const rowIdx = ctxRows.findIndex((r) => r.kind === "node" && r.id === node.id);
                    const isCursor = activePane === "context" && ctxCursor?.kind === "node" && ctxCursor.id === node.id;
                    const linked = linkedIds.includes(node.id);
                    return (
                      <ButtonBase
                        key={node.id}
                        role="treeitem"
                        aria-selected={linked}
                        onClick={() => {
                          setActivePane("context");
                          setCtxRowIdx(rowIdx);
                          toggleLinked(node.id);
                        }}
                        sx={{
                          width: "100%",
                          display: "flex",
                          alignItems: "flex-start",
                          gap: uiSize(6),
                          pl: uiSize(8 + node.depth * 18),
                          pr: uiSize(8),
                          py: uiSize(6),
                          borderRadius: `${String(UI_RADIUS.inset)}px`,
                          bgcolor: isCursor ? tokens.accent.focusFill : linked ? tokens.surface.subtle : "transparent",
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
                            <Box sx={{ width: uiSize(13.5) }} />
                          )}
                          {linked ? (
                            <CheckBoxOutlined sx={{ fontSize: uiSize(15), color: tokens.accent.main }} />
                          ) : (
                            <CheckBoxOutlineBlankOutlined sx={{ fontSize: uiSize(15), color: tokens.text.muted }} />
                          )}
                        </FirstLineGlyph>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Text role="caption" weight={linked ? 640 : 520} as="div" truncate>
                            {node.title}
                          </Text>
                          <Text role="micro" tone="muted" as="div" truncate>
                            {node.meta}
                          </Text>
                        </Box>
                      </ButtonBase>
                    );
                  })}
                </Box>
              </Box>

              {/* Replace or fork: the new agent, all parameters at once. */}
              <Box
                data-ui-fork-workbench={forkOpen ? "open" : "closed"}
                sx={{
                  flex: forkOpen ? "1 1 50%" : "0 0 auto",
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                  gap: uiSize(8),
                  p: uiSize(10),
                  borderRadius: `${String(UI_RADIUS.control)}px`,
                  bgcolor: tokens.surface.subtle,
                  border: `1px solid ${forkOpen ? tokens.accent.softBorder : tokens.border.subtle}`,
                  alignSelf: forkOpen ? "flex-start" : "stretch",
                }}
              >
                <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6) }}>
                  <SwapHorizRounded sx={{ fontSize: uiSize(13.5), color: tokens.accent.main }} />
                  <Text role="caption" weight={660} sx={{ flex: 1 }}>
                    Replace or fork
                  </Text>
                  <Keycap keys="R" size="xs" state={forkOpen ? "active" : "available"} />
                </Box>
                {forkOpen ? (
                  <>
                    {(
                      [
                        { label: "Machine", choices: machineChoices, current: forkMachine, onPick: (v: string) => setForkMachine(v) },
                        {
                          label: "Placement",
                          choices: ["Remote (OVH→Exec)", "Local"] as const,
                          current: forkMode,
                          onPick: (v: string) => setForkMode(v as typeof forkMode),
                        },
                        {
                          label: "Account",
                          choices: compatibleAccounts.map((a) => a.name),
                          current: forkAccount,
                          onPick: (v: string) => setForkAccount(v),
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
                      <Box key={label} sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(8) }}>
                        <Text role="micro" tone="muted" sx={{ minWidth: uiSize(68), lineHeight: uiSize(24) }}>
                          {label}
                        </Text>
                        <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: uiSize(3) }}>
                          {choices.map((c) => (
                            <SegChoice key={c} selected={current === c} onClick={() => onPick(c)}>
                              {c}
                            </SegChoice>
                          ))}
                        </Box>
                      </Box>
                    ))}
                    <Text role="micro" tone="muted">
                      {`Replace retires ${targetLabel} and starts the new agent in its place (its cache is gone). Fork keeps ${targetLabel} and its cache, and starts a side session.`}
                    </Text>
                    <Box sx={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: uiSize(6) }}>
                      <Action
                        variant="secondary"
                        shortcut="⌘↵"
                        icon={<SwapHorizRounded sx={{ fontSize: uiSize(13.5) }} />}
                        onClick={() => replaceOrFork("replace")}
                      >
                        Replace
                      </Action>
                      <Action
                        variant="primary"
                        shortcut="⌘⇧↵"
                        icon={<CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
                        onClick={() => replaceOrFork("fork")}
                      >
                        Fork
                      </Action>
                    </Box>
                  </>
                ) : (
                  <Text role="micro" tone="muted">
                    A new agent on another machine, account or carryover — replacing this one, or beside it as a fork.
                  </Text>
                )}
              </Box>
            </Box>
          </FocusFrame>
        </Box>
      </Overlay>
      {cacheConfirm ? (
        <CacheImpactConfirm
          sessionLabel={targetLabel}
          cache={cache}
          changes={cacheConfirm.changes}
          onApply={() => {
            const pending = cacheConfirm;
            setCacheConfirm(null);
            pending.apply();
          }}
          onFork={
            cacheConfirm.fork
              ? () => {
                  const pending = cacheConfirm;
                  setCacheConfirm(null);
                  pending.fork?.();
                }
              : undefined
          }
          onCancel={() => setCacheConfirm(null)}
        />
      ) : null}
    </>
  );
}
