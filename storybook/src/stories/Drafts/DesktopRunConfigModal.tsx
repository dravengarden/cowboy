import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import { isBareModifierKey, layerAbove, usePendingG } from "./desktopFormRows";
import { imeOwnsKey, isEditableTarget } from "./desktopKeyOwnership";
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
  LockOutlined,
} from "@mui/icons-material";
import {
  Action,
  CacheImpactMark,
  Divider,
  Field,
  FirstLineGlyph,
  FocusFrame,
  KeyClaim,
  KeyScope,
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
  DEMO_PROVIDER_IDS,
  DEMO_PROVIDERS,
  isDemoProvider,
  modelLabel,
  presetEffort,
  type DemoProviderId,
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
import { CacheConfirmModal, PromptInterruptConfirm } from "./DesktopPromptPopovers";
import {
  DELEGATION_ROWS,
  DELEGATION_ROW_KEY,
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
  /** Pane focused on open (`␣A` with no approval lands on Context's delegated questions). */
  initialPane?: ConfigPaneId | undefined;
  onApply: (next: SessionRunConfigState) => void;
  onFork: (summary: string) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
  /**
   * Filled with the modal's own close path (unsaved edits warn first). The
   * host routes its `ModalLayer.onDismiss` (backdrop click) through it (L72).
   */
  requestCloseRef?: React.MutableRefObject<(() => void) | null> | undefined;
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
 * - Tools: tools, unattended turn limit, Delegation (`D X N`). Tool and
 *   delegation-tool toggles confirm the cache impact, then save.
 * - Context: questions delegated children wait on (`1`–`9` answer, `I` free
 *   text), Replace or fork (`R`: Provider, Preset, Model, Account — every
 *   account, the Provider follows it — Machine, Placement, Carryover,
 *   Worktree; `J/K` rows, `H/L` change; `⌘↵` replace after a confirm,
 *   `⌘⇧↵` fork) and the linked-session tree (the current session is locked).
 * - `[`/`]` or `Ctrl-H/L` switch panes, `J/K` rows, `H/L` change the field.
 */
export function DesktopRunConfigModal({
  targetLabel,
  sessionId,
  savedConfig,
  initialFocusFork = false,
  initialPane,
  onApply,
  onFork,
  onClose,
  onNotify,
  requestCloseRef,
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
  const machinesFor = (p: DemoProviderId) =>
    snapshot.machines
      .filter((m) => m.components.some((component) => component.id.slot === p))
      .map((m) => ({ id: m.id, label: m.display_name }));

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
  /** The model an account switch lands on (DeepSeek plugins pin their own model). */
  const accountModelAfter = (id: string): string | undefined => {
    const acc = accounts.find((a) => a.id === id);
    return acc?.modelAfter && acc.harnesses[0] !== provider ? acc.modelAfter : undefined;
  };

  const [activePane, setActivePane] = useState<ConfigPaneId>(initialPane ?? (initialFocusFork ? "context" : "agent"));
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
  const [forkProvider, setForkProvider] = useState<DemoProviderId>(provider);
  const presetsOf = (p: DemoProviderId) =>
    DEMO_PROVIDERS[p].manifest.configuration.presets
      .slice()
      .sort((a, b) => Number(b.is_default) - Number(a.is_default));
  const modelsOf = (p: DemoProviderId) => [
    ...new Set(presetsOf(p).map((preset) => modelLabel(p, preset.values.model))),
  ];
  const [forkPresetId, setForkPresetId] = useState(() => presetsOf(provider)[0]?.id ?? "");
  const [forkModel, setForkModel] = useState(savedConfig.model);
  // Machine ids, not display names (`hawk`, not `Hawk`).
  const [forkMachine, setForkMachine] = useState(session?.machine_id ?? machinesFor(provider)[0]?.id ?? "");
  const [forkMode, setForkMode] = useState<"Remote (OVH→Exec)" | "Local">("Remote (OVH→Exec)");
  const [forkAccountId, setForkAccountId] = useState(
    session?.provider_account_id ?? compatibleAccounts[0]?.id ?? "",
  );
  const [forkCarry, setForkCarry] = useState<"Full history" | "Handoff digest" | "Clean branch">("Full history");
  const [forkWorktree, setForkWorktree] = useState<"Isolated worktree" | "Share branch">("Isolated worktree");

  const delegatedInputs = promptTarget === "conv" ? DELEGATED_INPUTS : [];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [freeText, setFreeText] = useState<Record<string, string>>({});
  const freeTextEls = useRef<Record<string, HTMLInputElement | null>>({});
  const searchRef = useRef<HTMLDivElement | null>(null);
  const pendingG = usePendingG();
  const [replaceConfirm, setReplaceConfirm] = useState(false);
  /** A text field in the modal has focus: bare-letter caps go inactive (L70/L74). */
  const [typing, setTyping] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const applyTimer = useRef<ReturnType<typeof globalThis.setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (applyTimer.current !== null) globalThis.clearTimeout(applyTimer.current);
    },
    [],
  );
  // K-06: park focus in the modal on mount (so keys never reach a Prompt
  // textarea behind it) and give it back on close.
  useLayoutEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      if (prev?.isConnected) prev.focus({ preventScroll: true });
    };
  }, []);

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

  // Replace / Fork: every parameter of the new agent, each a keyboard row.
  const pickForkProvider = (p: DemoProviderId) => {
    setForkProvider(p);
    const first = presetsOf(p)[0];
    setForkPresetId(first?.id ?? "");
    setForkModel(modelLabel(p, first?.values.model));
    if (!accounts.some((a) => a.id === forkAccountId && a.harnesses.includes(p)))
      setForkAccountId(accounts.find((a) => a.harnesses.includes(p))?.id ?? "");
    if (!machinesFor(p).some((m) => m.id === forkMachine)) setForkMachine(machinesFor(p)[0]?.id ?? "");
  };
  const forkFields: {
    id: string;
    label: string;
    choices: readonly { id: string; label: string; title?: string | undefined }[];
    current: string;
    onPick: (id: string) => void;
  }[] = [
    {
      id: "provider",
      label: "Provider",
      choices: DEMO_PROVIDER_IDS.map((id) => ({ id, label: DEMO_PROVIDERS[id].manifest.display.name })),
      current: forkProvider,
      onPick: (id) => {
        if (isDemoProvider(id)) pickForkProvider(id);
      },
    },
    {
      id: "preset",
      label: "Preset",
      choices: presetsOf(forkProvider).map((preset) => ({ id: preset.id, label: preset.name, title: preset.detail })),
      current: forkPresetId,
      onPick: (id) => {
        const preset = presetsOf(forkProvider).find((x) => x.id === id);
        setForkPresetId(id);
        if (preset) setForkModel(modelLabel(forkProvider, preset.values.model));
      },
    },
    {
      id: "model",
      label: "Model",
      choices: modelsOf(forkProvider).map((m) => ({ id: m, label: m })),
      current: forkModel,
      onPick: setForkModel,
    },
    {
      id: "account",
      label: "Account",
      // Every account: picking one on another harness moves the Provider too.
      choices: accounts.map((a) => ({
        id: a.id,
        label: a.name,
        title: `${a.name} · ${a.brand} ${a.plan}${a.harnesses.includes(forkProvider) ? "" : " — switches the Provider"}`,
      })),
      current: forkAccountId,
      onPick: (id) => {
        const acc = accounts.find((a) => a.id === id);
        setForkAccountId(id);
        const next = acc?.harnesses.find((h) => isDemoProvider(h));
        if (acc && !acc.harnesses.includes(forkProvider) && next && isDemoProvider(next)) {
          pickForkProvider(next);
          setForkAccountId(id);
        }
      },
    },
    {
      id: "machine",
      label: "Machine",
      choices: machinesFor(forkProvider),
      current: forkMachine,
      onPick: setForkMachine,
    },
    {
      id: "placement",
      label: "Placement",
      choices: (["Remote (OVH→Exec)", "Local"] as const).map((v) => ({ id: v, label: v })),
      current: forkMode,
      onPick: (v) => setForkMode(v as typeof forkMode),
    },
    {
      id: "carry",
      label: "Carryover",
      choices: (["Full history", "Handoff digest", "Clean branch"] as const).map((v) => ({ id: v, label: v })),
      current: forkCarry,
      onPick: (v) => setForkCarry(v as typeof forkCarry),
    },
    {
      id: "worktree",
      label: "Worktree",
      choices: (["Isolated worktree", "Share branch"] as const).map((v) => ({ id: v, label: v })),
      current: forkWorktree,
      onPick: (v) => setForkWorktree(v as typeof forkWorktree),
    },
  ];
  const stepForkField = (id: string, delta: 1 | -1) => {
    const field = forkFields.find((f) => f.id === id);
    if (!field || field.choices.length === 0) return;
    const cur = Math.max(0, field.choices.findIndex((c) => c.id === field.current));
    const next = field.choices[(cur + delta + field.choices.length) % field.choices.length];
    if (next) field.onPick(next.id);
  };

  const ctxRows = [
    ...openInputs.map((i) => ({ kind: "input" as const, id: i.id })),
    ...(forkOpen ? forkFields.map((f) => ({ kind: "fork" as const, id: f.id })) : []),
    ...treeNodes.map((n) => ({ kind: "node" as const, id: n.id })),
  ];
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
    if (applyTimer.current !== null) globalThis.clearTimeout(applyTimer.current);
    applyTimer.current = globalThis.setTimeout(() => {
      applyTimer.current = null;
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

  /** Fork with a cache-breaking change instead (`⇧↵` in the cache confirm). */
  const forkInstead = (changes: readonly CacheImpactChange[]) => () =>
    forkWith(`Forked with ${changes.map((c) => `${c.label} ${c.to}`).join(", ")} · ${targetLabel} keeps its cache`);

  const handleApply = () => {
    if (!unsaved || applying) return;
    // An account switch that pins its own model moves the model with it.
    const modelAfter = accountChanged ? accountModelAfter(draftAccountId) : undefined;
    const next = modelAfter ? { ...draft, model: modelAfter } : draft;
    const changes = draftChanges(savedConfig, next, savedAccountId, draftAccountId);
    gate(changes, () => commitDraft(next, draftAccountId, true), forkInstead(changes));
  };

  const handleRevert = () => {
    if (!previous) return;
    const changes = draftChanges(savedConfig, previous.config, savedAccountId, previous.accountId);
    gate(
      changes,
      () => {
        commitDraft(previous.config, previous.accountId, false);
        setPrevious(null);
      },
      forkInstead(changes),
    );
  };

  const toggleTool = (idx: number, enabled?: boolean) => {
    const tool = tools[idx];
    if (!tool) return;
    const next = enabled ?? !tool.enabled;
    if (next === tool.enabled) return;
    const changes: CacheImpactChange[] = [
      {
        label: "Tools",
        from: `${tool.label} ${tool.enabled ? "on" : "off"}`,
        to: `${tool.label} ${next ? "on" : "off"}`,
        reason: "tool definitions are part of the cached system prompt",
      },
    ];
    gate(
      changes,
      () => {
        setTools((prev) => prev.map((t, i) => (i === idx ? { ...t, enabled: next } : t)));
        onNotify(`${tool.label} ${next ? "enabled" : "disabled"} · saved`);
      },
      forkInstead(changes),
    );
  };

  const changeDelegation = (next: DelegationSettings) => {
    if (next.allow !== delegation.allow) {
      const changes: CacheImpactChange[] = [
        {
          label: "Cowboy calls tools",
          from: delegation.allow ? "Delegation allowed" : "No delegation",
          to: next.allow ? "Delegation allowed" : "No delegation",
          reason: "the calls tools join or leave the agent's tool list",
        },
      ];
      gate(changes, () => setDelegation(next), forkInstead(changes));
    } else if (delegation.allow) setDelegation(next);
  };

  const toggleLinked = (id: string) => {
    // The session being configured is always its own context.
    if (id === sessionId) {
      onNotify(`${targetLabel} is always in its own context`);
      return;
    }
    const linked = linkedIds.includes(id);
    const title = treeNodes.find((n) => n.id === id)?.title ?? id;
    const changes: CacheImpactChange[] = [
      {
        label: "Linked context",
        from: linked ? `${title} linked` : `${String(linkedIds.length)} linked`,
        to: linked ? "unlinked" : `${title} linked`,
        reason: "linked session summaries sit in the cached context prefix",
      },
    ];
    gate(
      changes,
      () => setLinkedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])),
      forkInstead(changes),
    );
  };

  const answer = (id: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    const input = delegatedInputs.find((i) => i.id === id);
    onNotify(`Answered ${input?.childTitle ?? "child"} · it resumes now`);
  };

  const handleRequestClose = () => {
    if (cacheConfirm || replaceConfirm) return;
    if (unsaved && !discardArmed) {
      setDiscardArmed(true);
      return;
    }
    onClose();
  };
  if (requestCloseRef) requestCloseRef.current = handleRequestClose;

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

  const forkSummary = () =>
    [
      DEMO_PROVIDERS[forkProvider].manifest.display.name,
      forkModel,
      accountName(forkAccountId),
      machinesFor(forkProvider).find((m) => m.id === forkMachine)?.label ?? forkMachine,
      forkMode,
      forkCarry,
      forkWorktree,
    ].join(" · ");
  /** L65: Replace retires this session (and its cache) — always confirm first. */
  const replaceOrFork = (mode: "replace" | "fork") => {
    if (mode === "fork") forkWith(`Forked onto ${forkSummary()}`);
    else setReplaceConfirm(true);
  };
  const replaceNow = () => {
    setReplaceConfirm(false);
    onNotify(`Replaced ${targetLabel} with a new agent on ${forkSummary()}`);
    onClose();
  };
  const toggleFork = () => {
    const opening = !forkOpen;
    setActivePane("context");
    setForkOpen(opening);
    if (opening) setCtxRowIdx(openInputs.length);
  };

  /** `H/L` (and `Enter`/`Space` = forward) on the cursor row of the active pane. */
  const stepRow = (dir: 1 | -1, activate: boolean) => {
    if (activePane === "agent") stepAgentChoice(agentRowIdx, dir);
    else if (activePane === "tools") {
      if (toolRowIdx < TURN_ROW) {
        if (activate) toggleTool(toolRowIdx);
        else toggleTool(toolRowIdx, dir === 1);
      } else if (toolRowIdx === TURN_ROW)
        setTurnLimitIdx((i) => (i + dir + turnLimits.length) % turnLimits.length);
      else {
        const row = DELEGATION_ROWS[toolRowIdx - DELEGATION_FIRST];
        if (row === "allow") changeDelegation({ ...delegation, allow: activate ? !delegation.allow : dir === 1 });
        else if (!delegation.allow) onNotify("Delegation is off · turn it on first (D)");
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
    } else if (ctxCursor?.kind === "fork") stepForkField(ctxCursor.id, dir);
    else if (ctxCursor?.kind === "node") {
      if (activate) toggleLinked(ctxCursor.id);
      else setTreeFolded(dir === -1);
    } else if (ctxCursor?.kind === "input" && activate) freeTextEls.current[ctxCursor.id]?.focus();
  };

  // L-23: one window subscription for the modal's life; the handler is
  // re-read from a ref each render so it always sees current state.
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  keyHandler.current = (event: KeyboardEvent): void => {
    if (event.isComposing || imeOwnsKey(event) || event.defaultPrevented) return;
    const mod = event.metaKey || event.ctrlKey;
    // The cache / replace confirms own the keyboard (captured in their layer).
    if (cacheConfirm || replaceConfirm) return;
    // L82: a popup stacked above the modal (a menu, a nested confirm) owns
    // every key; layers beneath it (the BTW overlay) do not silence it.
    if (layerAbove(rootRef.current)) return;
    // R3-09: a focused text field owns its text keys and native undo — held
    // `Space` and `⌘Z` / `⌘⇧Z` stay in the field (never the modal's Revert).
    const editable = isEditableTarget(event.target);
    const undoKey = mod && !event.altKey && event.key.toLowerCase() === "z";
    // OS key repeat never applies, replaces or toggles twice.
    // Held browser chords (⌘[ Back, ⌘C…) keep repeating natively.
    if (event.repeat && (event.key === "Enter" || event.key === " " || undoKey)) {
      if (editable && event.key !== "Enter") return;
      event.preventDefault();
      return;
    }
    if (mod && event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) {
        // ⌘⇧↵ is Fork only; it never falls through to Apply.
        if (forkOpen) replaceOrFork("fork");
      } else if (forkOpen && activePane === "context") replaceOrFork("replace");
      else if (unsaved) handleApply();
      return;
    }
    if (undoKey && !event.shiftKey && !editable && previous) {
      event.preventDefault();
      handleRevert();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (editable) {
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
    // R2-13: bare `[` / `]` and Vim `Ctrl-H` / `Ctrl-L` (an intentional
    // Chrome override, chromeShortcutPolicy) switch panes. `⌘[` / `⌘]`
    // (macOS Back / Forward) and any other modified bracket pass through.
    const bare = !event.metaKey && !event.ctrlKey && !event.altKey;
    const vimCtrl = event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
    if ((bare && event.key === "]") || (vimCtrl && event.key.toLowerCase() === "l")) {
      event.preventDefault();
      setActivePane((p) => panes[(panes.indexOf(p) + 1) % panes.length]!);
      return;
    }
    if ((bare && event.key === "[") || (vimCtrl && event.key.toLowerCase() === "h")) {
      event.preventDefault();
      setActivePane((p) => panes[(panes.indexOf(p) - 1 + panes.length) % panes.length]!);
      return;
    }
    if (mod || event.altKey) return;
    const k = event.key;
    const lk = k.toLowerCase();
    if (isBareModifierKey(k)) return;
    const rowsIn = (pane: ConfigPaneId) =>
      pane === "agent" ? ACCOUNT_ROW + 1 : pane === "tools" ? DELEGATION_FIRST + DELEGATION_ROWS.length : ctxRows.length;
    const setRow = (fn: (i: number) => number) => {
      if (activePane === "agent") setAgentRowIdx((i) => fn(i));
      else if (activePane === "tools") setToolRowIdx((i) => fn(i));
      else setCtxRowIdx((i) => fn(i));
    };
    const last = rowsIn(activePane) - 1;
    // `gg` within timeoutlen; any other continuation is consumed (FOCUS.md).
    if (pendingG.take()) {
      event.preventDefault();
      if (k === "g") setRow(() => 0);
      return;
    }

    if (lk === "r") {
      event.preventDefault();
      toggleFork();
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
      const dIdx = DELEGATION_ROWS.map((r) => DELEGATION_ROW_KEY[r].toLowerCase()).indexOf(lk);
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
      pendingG.arm();
    } else if (k === "h" || k === "ArrowLeft" || k === "l" || k === "ArrowRight") {
      event.preventDefault();
      stepRow(k === "l" || k === "ArrowRight" ? 1 : -1, false);
    } else if (k === " " || k === "Enter") {
      // Enter / Space act on the cursor row: step a choice, toggle, link.
      event.preventDefault();
      stepRow(1, true);
    }
  };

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
            {/* C-06: bare `R` is inactive while a text field types. */}
            <KeyScope focused={!typing}>
              <Action
                variant={forkOpen ? "primary" : "subtle"}
                shortcut="R"
                icon={<CallSplitOutlined sx={{ fontSize: uiSize(13.5) }} />}
                onClick={toggleFork}
              >
                Replace / Fork
              </Action>
            </KeyScope>
          </Stack>
        }
        // Buttons already carry R / ⌘↵ / ⌘⇧↵ / ⌘Z (L79): the footer lists only
        // keys no control shows, for the active pane.
        shortcuts={[
          { keys: "[ ]", label: "Pane" },
          { keys: "J K", label: "Field" },
          { keys: "H L", label: "Change" },
          ...(activePane === "agent"
            ? [
                { keys: "1–9", label: "Preset" },
                { keys: "A M E C F S U", label: "Jump" },
              ]
            : activePane === "tools"
              ? [{ keys: DELEGATION_ROWS.map((r) => DELEGATION_ROW_KEY[r]).join(" "), label: "Jump" }]
              : [
                  ...(ctxCursor?.kind === "input"
                    ? [
                        { keys: "1–9", label: "Answer" },
                        { keys: "I", label: "Free answer" },
                      ]
                    : []),
                  { keys: "/", label: "Filter" },
                ]),
          {
            keys: "Esc",
            label: typing
              ? "Leave field"
              : unsaved
                ? discardArmed
                  ? "Confirm discard"
                  : "Warn / Discard"
                : "Close",
          },
        ]}
      >
        {/* R3-11 / L74: while a field types (Esc leaves it) or edits are
            unsaved (Esc warns, then discards), Esc does not simply close —
            the claim keeps the footer `Esc` hint live and dims the header ×. */}
        <KeyClaim keys={["Esc"]} active={typing || unsaved}>
        <Box
          ref={rootRef}
          tabIndex={-1}
          data-ui-run-config-root=""
          onFocus={(e: React.FocusEvent) => {
            const t = e.target as HTMLElement;
            setTyping(t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
          }}
          onBlur={() => setTyping(false)}
          sx={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            outline: "none",
            // S-01: layout thresholds follow the modal's own width (container
            // query rem tracks the live root font), never `@media` + rem.
            containerType: "inline-size",
          }}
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
            [`@container (max-width: ${uiSize(860)})`]: {
              gridTemplateColumns: "minmax(0, 1fr)",
              gridTemplateRows: "none",
              gridAutoRows: "auto",
              gridTemplateAreas: '"agent" "tools" "context"',
              overflowY: "auto",
              // Stacked panes keep a usable height and the modal body scrolls.
              "& > [data-ui-focus-frame]": { minHeight: `min(${uiSize(340)}, 70vh)` },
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
            <KeyScope focused={activePane === "agent" && !typing}>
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
                                ? `${acc.name} · ${acc.brand} ${acc.plan}${accountModelAfter(acc.id) ? ` — model becomes ${accountModelAfter(acc.id) ?? ""}` : ""}`
                                : `${acc.name} runs a different harness — use Replace (R), which lists every account`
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
                                color: low ? tokens.tones.warning.fg : selected ? tokens.accent.fg : tokens.text.muted,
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
                            accountModelAfter(draftAccountId)
                              ? ` · model becomes ${accountModelAfter(draftAccountId) ?? ""} on Apply`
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
                <KeyClaim keys={["⌘↵"]} active={!(forkOpen && activePane === "context")}>
                <Stack direction="row" gap="xs">
                  {/* Esc lives on the header × only (L79); Discard is a plain reset. */}
                  <Action
                    variant="ghost"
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
                </KeyClaim>
              </Box>
            ) : null}
            </KeyScope>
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
            <KeyScope focused={activePane === "tools" && !typing}>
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
                  // A row (not a <button>): its Off / On choices are the buttons.
                  <Box
                    key={tool.id}
                    data-config-row={tool.id}
                    onClick={() => {
                      setActivePane("tools");
                      setToolRowIdx(idx);
                      toggleTool(idx);
                    }}
                    sx={{ ...fieldRowSx(tokens, isCursor), width: "100%", alignItems: "center", textAlign: "left", cursor: "pointer" }}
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
                  </Box>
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
            </KeyScope>
          </FocusFrame>

          {/* PANE 3: CONTEXT — delegated inputs, linked sessions, Replace / Fork */}
          <FocusFrame
            focused={activePane === "context"}
            radius="control"
            regionId="run-config-context"
            onClick={() => setActivePane("context")}
            sx={{
              gridArea: "context",
              containerType: "inline-size",
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              bgcolor: tokens.surface.panel,
              border: `1px solid ${tokens.border.subtle}`,
              overflow: "hidden",
            }}
          >
            <KeyScope focused={activePane === "context" && !typing}>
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
                [`@container (max-width: ${uiSize(620)})`]: { flexDirection: "column", overflowY: "auto" },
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
                  typing={typing}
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
                    const locked = node.id === sessionId;
                    const linked = locked || linkedIds.includes(node.id);
                    return (
                      <ButtonBase
                        key={node.id}
                        role="treeitem"
                        aria-selected={linked}
                        aria-disabled={locked || undefined}
                        title={locked ? `${targetLabel} is always in its own context` : undefined}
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
                          // V-06: list rows take the control radius, like every list.
                          borderRadius: `${String(UI_RADIUS.control)}px`,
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
                          {locked ? (
                            <LockOutlined sx={{ fontSize: uiSize(15), color: tokens.text.muted }} />
                          ) : linked ? (
                            <CheckBoxOutlined sx={{ fontSize: uiSize(15), color: tokens.accent.fg }} />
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
                  <SwapHorizRounded sx={{ fontSize: uiSize(13.5), color: tokens.accent.fg }} />
                  <Text role="caption" weight={660} sx={{ flex: 1 }}>
                    Replace or fork
                  </Text>
                </Box>
                {forkOpen ? (
                  <KeyClaim keys={["⌘↵", "⌘⇧↵"]} active={activePane === "context"}>
                    {forkFields.map((field) => {
                      const isCursor =
                        activePane === "context" && ctxCursor?.kind === "fork" && ctxCursor.id === field.id;
                      return (
                        <Box
                          key={field.id}
                          data-ui-fork-field={field.id}
                          onClick={() => {
                            setActivePane("context");
                            const idx = ctxRows.findIndex((r) => r.kind === "fork" && r.id === field.id);
                            if (idx >= 0) setCtxRowIdx(idx);
                          }}
                          sx={{ ...fieldRowSx(tokens, isCursor), alignItems: "flex-start" }}
                        >
                          <Text role="micro" tone={isCursor ? "accent" : "muted"} sx={{ minWidth: uiSize(68), lineHeight: uiSize(24) }}>
                            {field.label}
                          </Text>
                          <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexWrap: "wrap", gap: uiSize(3) }}>
                            {field.choices.length === 0 ? (
                              <Text role="micro" tone="muted" sx={{ lineHeight: uiSize(24) }}>
                                No machine runs this Provider
                              </Text>
                            ) : (
                              field.choices.map((c) => (
                                <SegChoice
                                  key={c.id}
                                  selected={field.current === c.id}
                                  title={c.title}
                                  onClick={() => {
                                    setActivePane("context");
                                    const idx = ctxRows.findIndex((r) => r.kind === "fork" && r.id === field.id);
                                    if (idx >= 0) setCtxRowIdx(idx);
                                    field.onPick(c.id);
                                  }}
                                >
                                  {c.label}
                                </SegChoice>
                              ))
                            )}
                          </Box>
                        </Box>
                      );
                    })}
                    <Text role="micro" tone="muted">
                      {`Replace retires ${targetLabel} and starts the new agent in its place (its cache is gone; you confirm first). Fork keeps ${targetLabel} and its cache, and starts a side session.`}
                    </Text>
                    <Box sx={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: uiSize(6) }}>
                      <Action
                        variant="secondary"
                        shortcut="⌘↵"
                        icon={<SwapHorizRounded sx={{ fontSize: uiSize(13.5) }} />}
                        onClick={() => replaceOrFork("replace")}
                      >
                        Replace…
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
                  </KeyClaim>
                ) : (
                  <Text role="micro" tone="muted">
                    A new agent on another machine, account or carryover — replacing this one, or beside it as a fork.
                  </Text>
                )}
              </Box>
            </Box>
            </KeyScope>
          </FocusFrame>
        </Box>
        </Box>
        </KeyClaim>
      </Overlay>
      {cacheConfirm ? (
        <CacheConfirmModal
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
      {replaceConfirm ? (
        <PromptInterruptConfirm
          title={`Replace ${targetLabel}?`}
          subtitle={`New agent · ${forkSummary()}`}
          icon={<SwapHorizRounded />}
          tone="danger"
          summary={`${targetLabel} is retired and the new agent takes its place in this session's slot.`}
          stops={[`${targetLabel}'s worker${session?.status === "busy" ? " and its running turn" : ""}`]}
          lost={[
            ...(cache.state === "cold" ? [] : [`${targetLabel}'s warm prompt cache`]),
            ...(forkCarry === "Full history" ? [] : [`Verbatim history (${forkCarry.toLowerCase()} carries over)`]),
          ]}
          keeps={["The transcript, worktree and linked context", "Queue and Drafts"]}
          cache={cache}
          confirmLabel="Replace"
          alternative={{
            label: "Fork instead",
            run: () => {
              setReplaceConfirm(false);
              replaceOrFork("fork");
            },
          }}
          onCancel={() => setReplaceConfirm(false)}
          onConfirm={replaceNow}
        />
      ) : null}
    </>
  );
}
