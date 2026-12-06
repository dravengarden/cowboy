import { derive, type RenderItem } from "@cowboy/web/derive";
/** Presentation adapters for Cockpit v4. View aliases belong to the draft,
 * while sessions, queue contents, calls, plans and usage retain wire ids. */
import type { ConfigOption, SessionMeta, WireQueued } from "@cowboy/web/protocol";
import { latestPlan, pendingPermissions } from "@cowboy/web/deriveTailSelectors";
import { usageLimits } from "@cowboy/web/usageLimits";
import { formatCompactCurrency } from "@cowboy/web/usageWidget";
import type { QuotaAccountReading } from "@cowboy/web/ui";
import {
  DEMO_PROVIDERS,
  DEMO_PROVIDER_IDS,
  demoPreset,
  isDemoProvider,
  modelLabel,
  presetEffort,
} from "../../fixtures/providerFacts";
import { COCKPIT_IDS, MAIN_EDIT_TEXT, type CockpitSeed } from "../../runtime/cockpitWireFixtures";
import {
  DEMO_NOW,
  DEMO_WORKSPACES,
  type LiveScenarioState,
} from "../../runtime/mockCowboyFixtures";
import type {
  AttachedChildSession,
  RowBadge,
  PendingPromptItem,
  PlanStepItem,
  PromptTarget,
  TrashItemFixture,
  WorkspaceGroup,
  WorkspaceItem,
  WritableSessionMeta,
} from "./cockpitFixtures";
import { INITIAL_WORKSPACES, INITIAL_TRASH_ITEMS } from "./cockpitFixtures";
import type { SessionRunConfigState } from "./DesktopRunConfigModal";

export const DESKTOP_TARGET_IDS: Record<PromptTarget, string> = {
  conv: COCKPIT_IDS.main,
  "worker-m1": COCKPIT_IDS.native,
  "worker-m2a": COCKPIT_IDS.codec,
  fork1: COCKPIT_IDS.fork,
};

export function targetSessionId(target: PromptTarget, rootId = COCKPIT_IDS.main as string): string {
  return target === "conv" ? rootId : DESKTOP_TARGET_IDS[target];
}

/**
 * Model names in dense chrome drop the provider family (the Provider is already
 * on the pane) and read "Variant version": `Gemini 4 Neon` → `Neon 4`,
 * `GPT-6.2-Sol` → `Sol 6.2`, `Opus 4.6` stays.
 */
export function compactModelName(model: string): string {
  const words = model
    .replace(/^(gpt|gemini|claude|deepseek|grok)[\s-]*/i, "")
    .split(/[\s-]+/)
    .filter(Boolean);
  const isVersion = (w: string) => /^v?\d/i.test(w);
  const version = words.filter(isVersion).map((w) => w.replace(/^v/i, ""));
  const names = words.filter((w) => !isVersion(w));
  return [...names, ...version].join(" ") || model;
}

export function sessionModel(snapshot: LiveScenarioState, session: SessionMeta): string {
  const option = snapshot.configOptions.get(session.id)?.find((o) => o.id === "model");
  return isDemoProvider(session.provider)
    ? modelLabel(
        session.provider,
        typeof option?.currentValue === "string" ? option.currentValue : undefined,
      )
    : session.provider;
}

export function sessionAccount(session: SessionMeta): string {
  return (
    DEMO_PROVIDER_IDS.map((id) => DEMO_PROVIDERS[id]).find(
      (p) => p.account === session.provider_account_id,
    )?.accountLabel ?? "Default"
  );
}

function sessionStatus(
  session: SessionMeta,
): Pick<WritableSessionMeta, "status" | "tone" | "running"> {
  if (session.attention?.approvals || session.attention?.questions)
    return { status: "Approval", tone: "warning", running: false };
  switch (session.status) {
    case "busy":
      return { status: "Doing", tone: "info", running: true };
    case "starting":
      return { status: "Starting", tone: "info", running: true };
    case "interrupted":
    case "crashed":
      return { status: "Interrupted", tone: "warning", running: false };
    case "exited":
      return { status: "Exited", tone: "warning", running: false };
    default:
      return { status: "Ready", tone: "success", running: false };
  }
}

export function projectTargetMeta(
  snapshot: LiveScenarioState,
  rootId: string,
): Record<PromptTarget, WritableSessionMeta> {
  return Object.fromEntries(
    Object.entries(DESKTOP_TARGET_IDS).map(([target, id]) => {
      const t = target as PromptTarget;
      const session = snapshot.sessions.find((s) => s.id === (t === "conv" ? rootId : id));
      const relation = t === "conv" ? "root" : t === "fork1" ? "forked" : "spawned";
      const shortLabel =
        t === "conv"
          ? rootId === COCKPIT_IDS.main
            ? "Main"
            : (session?.title ?? "Session")
          : t === "worker-m1"
            ? "M1"
            : t === "worker-m2a"
              ? "M2a"
              : "Fork #1";
      const meta: WritableSessionMeta = {
        id: t,
        label: session
          ? t === "conv"
            ? session.title
            : t === "fork1"
              ? `Fork #1 · ${session.title}`
              : session.title
          : `${shortLabel} · not started`,
        shortLabel,
        relation,
        relationTag: relation === "root" ? "Root" : relation === "forked" ? "Fork" : "Spawned",
        provider: session?.provider ?? "",
        model: session ? sessionModel(snapshot, session) : "—",
        host: session ? `${session.machine_id} · ${sessionAccount(session)}` : "—",
        provenance:
          relation === "root"
            ? "Workspace session"
            : relation === "forked"
              ? "Forked from Main · native conversation"
              : "Spawned by Main · parent watching",
        ...(session
          ? sessionStatus(session)
          : { status: "Not started", tone: "warning" as const, running: false }),
      };
      return [t, meta];
    }),
  ) as Record<PromptTarget, WritableSessionMeta>;
}

function attachedChildren(snapshot: LiveScenarioState): AttachedChildSession[] {
  const metas = projectTargetMeta(snapshot, COCKPIT_IDS.main);
  return (["worker-m1", "worker-m2a", "fork1"] as const).flatMap((target) => {
    if (!snapshot.sessions.some((s) => s.id === DESKTOP_TARGET_IDS[target])) return [];
    const m = metas[target];
    return [
      {
        id: target,
        relation: target === "fork1" ? "forked" : "spawned",
        title: m.label,
        subtitle: m.host,
        badge: m.status,
        tone: m.tone,
        running: m.running,
      },
    ];
  });
}

/** Row facts, attention first; healthy states stay wordless (glyph only). */
function sessionBadges(
  session: SessionMeta,
  children: readonly AttachedChildSession[],
): RowBadge[] {
  const out: RowBadge[] = [];
  const a = session.attention;
  if (a?.approvals)
    out.push({
      id: "approval",
      label: "Approval needed",
      count: a.approvals,
      tone: "warning",
      icon: "approval",
      hint: "The agent is waiting for your approval",
    });
  if (a?.questions)
    out.push({
      id: "question",
      label: "Question",
      count: a.questions,
      tone: "warning",
      icon: "question",
      hint: "The agent asked you a question",
    });
  if (session.status === "interrupted" || session.status === "crashed")
    out.push({
      id: "interrupted",
      label: "Interrupted",
      tone: "warning",
      icon: "interrupted",
      hint: "The turn stopped — resume or retry",
    });
  if (session.paused)
    out.push({
      id: "paused",
      label: "Queue paused",
      tone: "warning",
      icon: "paused",
      hint: "Queued prompts will not send until resumed",
    });
  if (session.provider_update_available)
    out.push({
      id: "update",
      label: `Update ${session.provider_update_available.version}`,
      tone: "accent",
      icon: "update",
      hint: `Provider update available — ␣TN to apply`,
    });
  const workers = children.filter((c) => c.relation === "spawned").length;
  const forks = children.filter((c) => c.relation === "forked").length;
  if (workers)
    out.push({
      id: "workers",
      label: "Spawned workers",
      count: workers,
      tone: "info",
      icon: "workers",
    });
  if (forks) out.push({ id: "fork", label: "Forks", count: forks, tone: "warning", icon: "fork" });
  if (session.background_tasks)
    out.push({
      id: "bg",
      label: "Background tasks",
      count: session.background_tasks,
      icon: "background",
    });
  if (
    session.context_used &&
    session.context_size &&
    session.context_used / session.context_size >= 0.8
  ) {
    const pct = Math.round((100 * session.context_used) / session.context_size);
    out.push({
      id: "context",
      label: `Context ${String(pct)}% full`,
      tone: pct >= 90 ? "error" : "warning",
      icon: "context",
      hint: "Compact soon (⌘⇧.)",
    });
  }
  if (session.next_schedule_ms) {
    const d = new Date(session.next_schedule_ms);
    const hhmm = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    out.push({
      id: "schedule",
      label: `Scheduled ${hhmm} UTC`,
      icon: "schedule",
      hint: "Next scheduled send",
    });
  }
  return out;
}

function sessionRow(snapshot: LiveScenarioState, session: SessionMeta): WorkspaceItem {
  const st = sessionStatus(session);
  const children = session.id === COCKPIT_IDS.main ? attachedChildren(snapshot) : [];
  return {
    id: session.id,
    kind: "session",
    title: session.title,
    subtitle: `${session.machine_id} · ${compactModelName(sessionModel(snapshot, session))} · ${sessionAccount(session).split(" · ")[0]}`,
    badge: session.attention?.approvals
      ? `${session.attention.approvals} approval`
      : children.length
        ? `${children.filter((c) => c.relation === "spawned").length}w · ${children.filter((c) => c.relation === "forked").length}f`
        : st.status,
    tone: st.tone,
    running: st.running,
    badges: sessionBadges(session, children),
    ...(children.length ? { attachedChildren: children } : {}),
  };
}

export function projectWorkspaces(snapshot: LiveScenarioState): WorkspaceGroup[] {
  const sources = [DEMO_WORKSPACES.cardea, DEMO_WORKSPACES.garden, DEMO_WORKSPACES.stormbird];
  const uiOnly = INITIAL_WORKSPACES.map((w) => ({
    ...w,
    id: w.id === "ws-cowboy" ? DEMO_WORKSPACES.cardea.id : w.id,
    // These surfaces (documents, database and remote browser) are design
    // prototypes rather than claimed server session records.
    items: w.items.filter((i) => i.kind !== "session"),
  }));
  return [
    ...sources.map((source) => ({
      id: source.id,
      name: source.display_name,
      binding: `${source.canonical_path.split("/").slice(-2).join("/")} · ${snapshot.machines
        .filter((m) => m.workspaces.some((w) => w.id === source.id))
        .map((m) => m.id)
        .join(" / ")}`,
      items: [
        ...snapshot.sessions
          .filter(
            (s) =>
              s.workspace_id === source.id &&
              s.trashed_at_ms === undefined &&
              !s.swarm_coordinator_id &&
              !s.forked_from &&
              !s.system,
          )
          .map((s) => sessionRow(snapshot, s)),
        ...(uiOnly.find((w) => w.id === source.id)?.items ?? []),
      ],
    })),
    ...uiOnly.filter((w) => w.id === "ws-inbox"),
  ];
}

/** Preserve sidebar DnD/detach state, updating only dynamic session readings. */
export function refreshWorkspaceReadings(
  workspaces: readonly WorkspaceGroup[],
  snapshot: LiveScenarioState,
): WorkspaceGroup[] {
  return workspaces.map((workspace) => ({
    ...workspace,
    items: workspace.items.map((item) => {
      const detached = item.id.startsWith("detached-")
        ? DESKTOP_TARGET_IDS[item.id.slice(9) as PromptTarget]
        : undefined;
      const session = snapshot.sessions.find((s) => s.id === (detached ?? item.id));
      if (!session || item.kind !== "session") return item;
      const current = sessionRow(snapshot, session);
      return {
        ...item,
        ...current,
        id: item.id,
        attachedChildren: item.attachedChildren?.flatMap((child) => {
          const fresh = current.attachedChildren?.find((c) => c.id === child.id);
          return fresh ? [fresh] : [];
        }),
        ...(item.attachedChildren && !session.attention?.approvals
          ? {
              badge: item.attachedChildren.length
                ? `${item.attachedChildren.filter((c) => c.relation === "spawned").length}w · ${item.attachedChildren.filter((c) => c.relation === "forked").length}f`
                : sessionStatus(session).status,
            }
          : {}),
      };
    }),
  }));
}

export function projectTrash(snapshot: LiveScenarioState): TrashItemFixture[] {
  return [
    ...snapshot.sessions
      .filter((s) => s.trashed_at_ms !== undefined)
      .map(
        (s): TrashItemFixture => ({
          id: s.id,
          kind: "session",
          title: s.title,
          originalWorkspaceId: s.workspace_id ?? "",
          originalWorkspaceName: s.workspace_name ?? "",
          meta: `Session · ${Math.max(0, 30 - Math.floor((DEMO_NOW - s.trashed_at_ms!) / 86_400_000))}d left`,
        }),
      ),
    ...INITIAL_TRASH_ITEMS.filter((i) => i.kind === "draft"),
  ];
}

export function projectPending(
  items: readonly WireQueued[],
  kind: PendingPromptItem["kind"],
): PendingPromptItem[] {
  return items.map((item) => ({
    id: item.id,
    text: item.text,
    kind,
    meta: item.schedule
      ? `Scheduled · ${new Date(item.schedule.fire_at_ms).toISOString().slice(11, 16)} UTC`
      : kind === "queued"
        ? "Next turn · queued"
        : "Saved draft",
    wire: item,
  }));
}

export function pendingToWire(
  items: readonly PendingPromptItem[],
  kind: PendingPromptItem["kind"],
): WireQueued[] {
  return items.map((item) => {
    const wire = item.wire;
    const schedule = kind === "draft" ? wire?.schedule : undefined;
    return {
      id: item.id,
      text: item.text,
      content: wire?.text === item.text ? wire.content : [{ type: "text", text: item.text }],
      origin: wire?.origin ?? { kind: "owner" },
      ...(wire?.cmid ? { cmid: wire.cmid } : {}),
      ...(schedule ? { schedule } : {}),
    };
  });
}

export function projectPlan(snapshot: LiveScenarioState, id: string): PlanStepItem[] {
  return (latestPlan(snapshot.timelines.get(id) ?? [])?.entries ?? []).map((entry, index) => ({
    id: `${id}-plan-${index}`,
    label: entry.content,
    done: entry.status === "completed",
    active: entry.status === "in_progress",
  }));
}

export function projectApprovals(snapshot: LiveScenarioState, id: string) {
  return pendingPermissions(snapshot.timelines.get(id) ?? []);
}

export function contextPercent(snapshot: LiveScenarioState, id: string): number {
  const s = snapshot.sessions.find((item) => item.id === id);
  return s?.context_size
    ? Math.min(100, Math.round(((s.context_used ?? 0) * 100) / s.context_size))
    : 0;
}

function resetIn(seconds: number | undefined): string | undefined {
  if (!seconds) return undefined;
  const mins = Math.max(0, Math.ceil((seconds * 1000 - DEMO_NOW) / 60_000));
  return mins >= 1440
    ? `${Math.floor(mins / 1440)}d${Math.floor((mins % 1440) / 60)}h`
    : mins >= 60
      ? `${Math.floor(mins / 60)}h${mins % 60}m`
      : `${mins}m`;
}

export function projectQuotas(snapshot: LiveScenarioState): QuotaAccountReading[] {
  return snapshot.usage.providers.flatMap((usage): QuotaAccountReading[] => {
    const provider = DEMO_PROVIDER_IDS.find(
      (id) => DEMO_PROVIDERS[id].usageProvider === usage.provider,
    );
    if (!provider) return [];
    const info = DEMO_PROVIDERS[provider];
    const limits = usageLimits(usage);
    // A metered API account has no quota windows; show its credit balance.
    if (!limits.length) {
      // Production resolves the balance shape from plugin overlays, which
      // Storybook does not load; read the account's reported balance directly.
      const reported = (usage.account as { balanceInfos?: { currency: string; total_balance: string | number }[] } | undefined)?.balanceInfos?.[0];
      const amount = reported ? Number(reported.total_balance) : Number.NaN;
      const balance = reported && Number.isFinite(amount) ? { currency: reported.currency, balance: amount } : undefined;
      return balance
        ? [
            {
              id: info.account,
              accountName: info.brand,
              balance: formatCompactCurrency(balance.balance, balance.currency),
            },
          ]
        : [];
    }
    const groups = new Map<
      string,
      { windowLabel: string; remaining: number; resetIn?: string }[]
    >();
    for (const limit of limits) {
      const parts = limit.label.split(" · ");
      const label = parts.length > 1 ? parts[0]! : info.brand;
      const windowLabel = parts.at(-1) === "Weekly" ? "W" : parts.at(-1)!;
      const reset = resetIn(limit.resetsAt);
      const windows = groups.get(label) ?? [];
      windows.push({
        windowLabel,
        remaining: limit.remaining,
        ...(reset ? { resetIn: reset } : {}),
      });
      groups.set(label, windows);
    }
    return [
      {
        id: info.account,
        accountName: info.brand,
        groups: [...groups].map(([label, windows]) => ({ label, windows })),
      },
    ];
  });
}

export function runConfigFromWire(snapshot: LiveScenarioState, id: string): SessionRunConfigState {
  const session = snapshot.sessions.find((s) => s.id === id);
  const options = snapshot.configOptions.get(id) ?? [];
  const effort = options.find((o) => o.category === "thought_level");
  const effortDisplay = effort
    ? String(effort.currentValue).replace(/^./, (c) => c.toUpperCase())
    : "Provider default";
  return {
    access:
      id === COCKPIT_IDS.fork
        ? "Plan only"
        : session?.provider === "claude-code"
          ? "Accept edits"
          : "Full access",
    model: session ? sessionModel(snapshot, session) : "—",
    effort: effortDisplay,
    collab: session?.swarm_coordinator_id ? "Autonomous" : "Default",
    fast: "Fast off",
    suggestions: "Suggestions on",
  };
}

export function applyRunConfigToWire(
  options: readonly ConfigOption[],
  cfg: SessionRunConfigState,
): ConfigOption[] {
  return options.map((option) => {
    const choice =
      option.category === "model"
        ? option.options.find((c) => c.name === cfg.model)
        : option.category === "thought_level"
          ? option.options.find((c) => String(c.value).toLowerCase() === cfg.effort.toLowerCase())
          : undefined;
    return choice ? { ...option, currentValue: choice.value } : option;
  });
}

export function initialEditorDrafts(seed: CockpitSeed): Record<PromptTarget, string> {
  const fresh =
    seed.scenario === "empty" ||
    seed.transcriptCase === "empty" ||
    seed.transcriptCase === "loading";
  return {
    conv: fresh ? "" : MAIN_EDIT_TEXT,
    "worker-m1": fresh ? "" : "Verify the landscape snapshot with large Dynamic Type on falcon.",
    "worker-m2a": fresh
      ? ""
      : "Include the legacy-client compatibility matrix in your final report.",
    fork1: fresh ? "" : "Compare fixture database row counts; no writes.",
  };
}

export const DESKTOP_AUTOMATIONS = [
  {
    id: "auto-outbox",
    workspaceId: DEMO_WORKSPACES.cardea.id,
    workspaceName: "Cardea",
    title: "APNs Outbox Drift Check",
    schedule: "09:00 UTC · last run ok",
    status: "Active",
    tone: "success" as const,
  },
  {
    id: "auto-garden",
    workspaceId: DEMO_WORKSPACES.garden.id,
    workspaceName: "Garden",
    title: "Book index rebuild report",
    schedule: "Daily 08:00 UTC",
    status: "Active",
    tone: "success" as const,
  },
];

/** The assistant reply with `key`, else the latest one (the reader's selected message). */
export function latestAssistantReply(
  snapshot: LiveScenarioState,
  sessionId: string,
  key?: string | null,
): Extract<RenderItem, { kind: "message" }> | undefined {
  const replies = derive(snapshot.timelines.get(sessionId) ?? []).filter(
    (row): row is Extract<RenderItem, { kind: "message" }> =>
      row.kind === "message" && row.role === "assistant",
  );
  return (key ? replies.find((r) => r.key === key) : undefined) ?? replies.at(-1);
}
