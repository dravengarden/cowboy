import React from "react";
import { Box, ButtonBase, ClickAwayListener, Popper, Tooltip } from "@mui/material";
import {
  CallSplitOutlined,
  ForwardToInboxOutlined,
  FrontHandOutlined,
  HubOutlined,
  PushPinOutlined,
  RateReviewOutlined,
  SmartToyOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import {
  Action,
  CacheImpactMark,
  CloseAction,
  FirstLineGlyph,
  Keycap,
  LoadingMark,
  Overlay,
  RowLeadingGlyph,
  StatusGlyph,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  uiSize,
  useUiTokens,
  type CacheImpactChange,
  type CacheImpactState,
} from "@cowboy/web/ui";
import type { ManagedCallDetail } from "@cowboy/web/managedCalls";
import type { SessionMeta } from "@cowboy/web/protocol";
import { COCKPIT_IDS, REVIEW_CALL_ID } from "../../runtime/cockpitWireFixtures";
import { DEMO_NOW, type LiveScenarioState } from "../../runtime/mockCowboyFixtures";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";
import type { DesktopSurfaceId, PromptTarget, WritableSessionMeta } from "./cockpitFixtures";
import { compactModelName, sessionAccount, sessionModel } from "./desktopCockpitData";

/*
 * Agents group (requirements L53). Every child a session started — forks,
 * subagents (background tasks), managed calls, reviews and delegations — lives
 * in one work-pane tab. This file owns the child model, the kind glyphs and
 * the `␣G` flyout; the strip lives in `DesktopWorkTabStrip.tsx`.
 */

export type AgentKind = "subagent" | "fork" | "call" | "review" | "delegation";
export type AgentState = "approval" | "failed" | "running" | "done";
export type AgentSection = "needs" | "running" | "done";

export interface AgentApproval {
  /** The request in full (monospace), as the approval dock draws it. */
  readonly subject: string;
  /** Production wording and order (`CallApprovalOverlay`). */
  readonly choices: readonly ("once" | "session" | "decline")[];
}

export interface AgentChild {
  readonly id: string;
  readonly kind: AgentKind;
  /** Row title in the flyout. */
  readonly title: string;
  /** Short readable title for `Agents › …` and pinned tabs (never a stub). */
  readonly shortTitle: string;
  readonly provider: string;
  readonly model: string;
  readonly account: string;
  readonly state: AgentState;
  readonly startedAtMs: number;
  readonly finishedAtMs?: number | undefined;
  /** Verdict / result / request line for calls, reviews and delegations. */
  readonly summary?: string | undefined;
  readonly summaryTone?: "success" | "error" | "warning" | "neutral" | undefined;
  /** Existing work-pane surface that renders this child, if any. */
  readonly surface?: DesktopSurfaceId | undefined;
  /** Managed call shown by the `call-astra` surface. */
  readonly callId?: string | undefined;
  readonly approval?: AgentApproval | undefined;
  /** Managed calls can be cancelled while running (`C`). */
  readonly cancellable?: boolean | undefined;
  /**
   * `R` re-runs a finished call/review in its child session. A re-run on a
   * different Provider/model rebuilds that session's prompt cache, so it goes
   * through `CacheImpactConfirm` (L56) unless the cache is cold.
   */
  readonly rerun?:
    | {
        readonly target: string;
        readonly changes: readonly CacheImpactChange[];
        readonly cache: CacheImpactState;
      }
    | undefined;
}

export const AGENT_SURFACES: readonly DesktopSurfaceId[] = [
  "worker-m1",
  "worker-m2a",
  "fork1",
  "call-astra",
];

/** Delegation choices keep the answer letters of their kinds (L64). */
export const DELEGATION_LETTER: Record<"once" | "session" | "decline", string> = {
  once: "Y",
  session: "A",
  decline: "N",
};

export const APPROVAL_CHOICE_LABEL: Record<"once" | "session" | "decline", string> = {
  once: "Allow once",
  session: "Allow for this session",
  decline: "Decline",
};

const KIND_WORD: Record<AgentKind, string> = {
  subagent: "Subagent",
  fork: "Fork",
  call: "Managed call",
  review: "Review",
  delegation: "Delegation",
};

export function sectionOf(child: AgentChild): AgentSection {
  if (child.state === "approval" || child.state === "failed") return "needs";
  return child.state === "running" ? "running" : "done";
}

export const SECTION_ORDER: readonly AgentSection[] = ["needs", "running", "done"];
export const SECTION_TITLE: Record<AgentSection, string> = {
  needs: "Needs you",
  running: "Running",
  done: "Done",
};

/** Children in flyout order (Needs you, Running, Done); `[g` / `]g` walk this order. */
export function orderAgentChildren(children: readonly AgentChild[]): AgentChild[] {
  return SECTION_ORDER.flatMap((s) => children.filter((c) => sectionOf(c) === s));
}

// ── Projection from the fixture world ─────────────────────────────────────────

function providerName(provider: string): string {
  return isDemoProvider(provider) ? DEMO_PROVIDERS[provider].manifest.display.name : provider;
}

function sessionFacts(
  snapshot: LiveScenarioState,
  id: string,
): { provider: string; model: string; account: string; session?: SessionMeta | undefined } {
  const session = snapshot.sessions.find((s) => s.id === id);
  if (!session) return { provider: "—", model: "—", account: "—" };
  const provider = providerName(session.provider);
  const model = compactModelName(sessionModel(snapshot, session));
  return {
    provider,
    // Grok's preset pins no model: do not repeat the Provider name as one.
    model: provider.toLowerCase().includes(model.toLowerCase()) ? "" : model,
    account: sessionAccount(session).split(" · ")[0] ?? "Default",
    session,
  };
}

const startedFromId = (id: string): number => Number(id.replace(/^sess-/, "")) || DEMO_NOW;

function callChild(snapshot: LiveScenarioState, call: ManagedCallDetail): AgentChild {
  const facts = sessionFacts(snapshot, call.child_session_id ?? "");
  const review = call.purpose === "review";
  const structured = call.result?.structured as
    | { verdict?: string; summary?: string; findings?: readonly { severity: string }[] }
    | undefined;
  const findings = structured?.findings ?? [];
  const verdict = structured?.verdict
    ? structured.verdict.charAt(0).toUpperCase() + structured.verdict.slice(1)
    : undefined;
  const findingWord = findings.length
    ? `${String(findings.length)} ${findings[0]?.severity ?? ""} finding${findings.length > 1 ? "s" : ""}`
    : "no findings";
  const preset = call.preset ?? "";
  const presetName = preset.split("-")[0] ?? preset;
  const cap = presetName.charAt(0).toUpperCase() + presetName.slice(1);
  return {
    id: call.call_id,
    kind: review ? "review" : "call",
    title: call.labels.task ?? "Managed call",
    shortTitle: `${cap} ${review ? "review" : "call"}`,
    provider: facts.provider,
    model: facts.model,
    account: facts.account,
    state:
      call.state === "failed"
        ? "failed"
        : call.state === "completed"
          ? "done"
          : call.state === "running" || call.state === "queued"
            ? "running"
            : "done",
    startedAtMs: call.started_at_ms ?? call.created_at_ms,
    finishedAtMs: call.finished_at_ms ?? undefined,
    summary:
      call.state === "failed"
        ? `${call.error?.code ?? "failed"} · ${call.error?.detail ?? "no result"}`
        : verdict
          ? `${verdict} · ${findingWord} — ${structured?.summary ?? call.result?.text ?? ""}`
          : (call.result?.text ?? undefined),
    summaryTone:
      call.state === "failed"
        ? "error"
        : structured?.verdict === "approve"
          ? "success"
          : structured?.verdict
            ? "warning"
            : "neutral",
    surface: "call-astra",
    callId: call.call_id,
    cancellable: call.state === "running" || call.state === "queued",
    rerun:
      call.state === "failed"
        ? {
            // The Provider was overloaded: re-run the review on Sol Max instead.
            target: "Sol Max",
            changes: [
              {
                label: "Provider",
                from: facts.provider,
                to: providerName("codex"),
                reason: "another Provider keeps its own prompt cache",
              },
              {
                label: "Model",
                from: facts.model,
                to: "Sol 6.2",
                reason: "the cached prefix is keyed to the model",
              },
            ],
            cache: { state: "warm", cachedTokens: 21_400, warmFor: "3m", rewriteCost: "≈ $0.32" },
          }
        : call.state === "completed"
          ? { target: cap, changes: [], cache: { state: "warm", cachedTokens: 42_800 } }
          : undefined,
  };
}

/**
 * Children of the root session from the shared fixture world, plus two
 * draft-local children the fixtures do not model yet: a running managed call
 * (so `C` has something to cancel) and a delegation waiting for approval
 * (the root's `awaiting.delegations`, materialised on the logs session).
 */
export function projectAgentChildren(
  snapshot: LiveScenarioState,
  rootId: string,
  metas: Record<PromptTarget, WritableSessionMeta>,
  runningByTarget: Readonly<Record<PromptTarget, boolean>> | undefined,
): AgentChild[] {
  const has = (id: string) => snapshot.sessions.some((s) => s.id === id);
  const out: AgentChild[] = [];
  const subagent = (target: "worker-m1" | "worker-m2a", short: string) => {
    const id = target === "worker-m1" ? COCKPIT_IDS.native : COCKPIT_IDS.codec;
    if (!has(id)) return;
    const facts = sessionFacts(snapshot, id);
    const running = runningByTarget?.[target] ?? metas[target].running ?? false;
    out.push({
      id: `agent-${target}`,
      kind: "subagent",
      title: metas[target].label,
      shortTitle: short,
      ...facts,
      state: running ? "running" : "done",
      // Every running child can be stopped from the flyout (L-15, L65 confirm).
      cancellable: running,
      startedAtMs: startedFromId(id),
      finishedAtMs: running ? undefined : DEMO_NOW - 40_000,
      surface: target,
    });
  };
  subagent("worker-m1", "M1 Native");
  subagent("worker-m2a", "M2a Protocol");

  if (has(COCKPIT_IDS.fork)) {
    const facts = sessionFacts(snapshot, COCKPIT_IDS.fork);
    const running = runningByTarget?.fork1 ?? false;
    out.push({
      id: "agent-fork1",
      kind: "fork",
      title: `${metas.fork1.label}`,
      shortTitle: "Fork d1-audit",
      ...facts,
      state: running ? "running" : "done",
      cancellable: running,
      startedAtMs: startedFromId(COCKPIT_IDS.fork),
      finishedAtMs: running ? undefined : DEMO_NOW - 6 * 60_000,
      summary: "Forked from Main at turn 14 · idle, ready for a prompt",
      summaryTone: "neutral",
      surface: "fork1",
    });
  }

  const calls = (snapshot.managedCalls ?? []).filter(
    (c) => c.placement.parent_session_id === rootId || c.call_id === REVIEW_CALL_ID,
  );
  for (const call of calls) out.push(callChild(snapshot, call));

  if (calls.length > 0) {
    out.push({
      id: "call-local-sol-crosscheck",
      kind: "call",
      title: "Cross-check outbox cutover plan against D1 schema",
      shortTitle: "Sol cross-check",
      provider: providerName("codex"),
      model: "Sol 6.2",
      account: "Pika",
      state: "running",
      startedAtMs: DEMO_NOW - 42_000,
      summary: "Reading 4 of 9 files · migrations/0007_outbox.sql",
      summaryTone: "neutral",
      cancellable: true,
    });
  }

  // The delegation is Main's child: other roots do not inherit it (L78 ownership).
  if (rootId === COCKPIT_IDS.main && has(COCKPIT_IDS.logs)) {
    const facts = sessionFacts(snapshot, COCKPIT_IDS.logs);
    out.push({
      id: "agent-delegation-logs",
      kind: "delegation",
      title: "Inspect outbox-runner logs on ovh",
      shortTitle: "Grok log scan",
      ...facts,
      state: "approval",
      startedAtMs: DEMO_NOW - 3 * 60_000,
      summary: "Wants to start a Grok session on ovh (read-only journal access)",
      summaryTone: "warning",
      approval: {
        subject:
          "delegate --provider grok --machine ovh --tools read-only \\\n  'journalctl -u outbox-runner --since -2h | summarise 410 replays'",
        choices: ["once", "session", "decline"],
      },
    });
  }
  return out;
}

// ── Mutable draft state (pins, clears, cancels, answers) ─────────────────────

export interface AgentsUiState {
  readonly pinned: readonly string[];
  readonly cleared: readonly string[];
  readonly cancelled: readonly string[];
  readonly answers: Readonly<Record<string, "once" | "session" | "decline">>;
  /** `R` re-runs: in place (rebuilding the cache) or in a fork (keeping it). */
  readonly reruns: Readonly<Record<string, "apply" | "fork">>;
}

export const INITIAL_AGENTS_UI: AgentsUiState = {
  pinned: [],
  cleared: [],
  cancelled: [],
  answers: {},
  reruns: {},
};

export function applyAgentsUi(children: readonly AgentChild[], ui: AgentsUiState): AgentChild[] {
  const withForks = children.flatMap((c) =>
    ui.reruns[c.id] === "fork" && c.rerun
      ? [
          c,
          {
            ...c,
            id: `${c.id}-rerun`,
            title: `${c.title} · re-run on ${c.rerun.target}`,
            shortTitle: `${c.rerun.target.split(" ")[0] ?? "Re-run"} re-run`,
            provider: c.rerun.changes.find((x) => x.label === "Provider")?.to ?? c.provider,
            model: c.rerun.changes.find((x) => x.label === "Model")?.to ?? c.model,
            account: "Pika",
            state: "running" as const,
            cancellable: true,
            startedAtMs: DEMO_NOW,
            finishedAtMs: undefined,
            summary: "Forked child session · the original session's cache is kept",
            summaryTone: "neutral" as const,
            surface: undefined,
            callId: undefined,
            rerun: undefined,
          },
        ]
      : [c],
  );
  return withForks
    .filter((c) => !ui.cleared.includes(c.id))
    .map((c) => {
      if (ui.reruns[c.id] === "apply" && c.rerun)
        return {
          ...c,
          state: "running" as const,
          cancellable: true,
          startedAtMs: DEMO_NOW,
          finishedAtMs: undefined,
          summary: `Re-running on ${c.rerun.target}${c.rerun.changes.length ? " · rebuilding the prompt cache" : ""}`,
          summaryTone: "neutral" as const,
          surface: undefined,
          callId: undefined,
          rerun: undefined,
        };
      if (ui.cancelled.includes(c.id))
        return {
          ...c,
          state: "failed" as const,
          finishedAtMs: DEMO_NOW,
          cancellable: false,
          summary: "Cancelled by you · partial output kept in the call log",
          summaryTone: "error" as const,
        };
      const answer = ui.answers[c.id];
      if (answer === "decline")
        return {
          ...c,
          state: "done" as const,
          approval: undefined,
          finishedAtMs: DEMO_NOW,
          summary: "Declined · the parent was told to continue without it",
          summaryTone: "neutral" as const,
        };
      if (answer)
        return {
          ...c,
          state: "running" as const,
          approval: undefined,
          // L-15: an approved delegation runs, so it can be cancelled.
          cancellable: true,
          summary: `${APPROVAL_CHOICE_LABEL[answer]} · starting on ovh`,
          summaryTone: "neutral" as const,
        };
      return c;
    });
}

// ── Glyphs ───────────────────────────────────────────────────────────────────

export function AgentKindGlyph({
  kind,
  size = 13,
  tone,
}: {
  kind: AgentKind | "group";
  size?: number | undefined;
  tone?: string | undefined;
}): React.JSX.Element {
  const sx = { fontSize: uiSize(size), color: tone ?? "inherit" };
  switch (kind) {
    case "subagent":
      return <SmartToyOutlined sx={sx} />;
    case "fork":
      return <CallSplitOutlined sx={sx} />;
    case "call":
      return <TerminalOutlined sx={sx} />;
    case "review":
      return <RateReviewOutlined sx={sx} />;
    case "delegation":
      return <ForwardToInboxOutlined sx={sx} />;
    default:
      return <HubOutlined sx={sx} />;
  }
}

/** One status glyph per row; the word lives in the tooltip (L20). */
export function AgentStateGlyph({
  state,
  size = 12,
}: {
  state: AgentState;
  size?: number | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  if (state === "approval")
    return (
      <Tooltip title="Waiting for your approval" placement="bottom" disableInteractive>
        <Box
          component="span"
          role="img"
          aria-label="Waiting for your approval"
          data-ui-status-glyph="approval"
          sx={{ display: "inline-flex", lineHeight: 0, flexShrink: 0 }}
        >
          <FrontHandOutlined sx={{ fontSize: uiSize(size + 1), color: tokens.tones.warning.fg }} />
        </Box>
      </Tooltip>
    );
  return <StatusGlyph status={state} size={size} />;
}

export function formatAgentTime(child: AgentChild): string {
  const span = (ms: number) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${String(s)}s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${String(m)}m ${String(s % 60).padStart(2, "0")}s`;
    return `${String(Math.floor(m / 60))}h ${String(m % 60).padStart(2, "0")}m`;
  };
  if (child.finishedAtMs !== undefined && child.state !== "running")
    return `${span(DEMO_NOW - child.finishedAtMs)} ago`;
  return span(DEMO_NOW - child.startedAtMs);
}

// ── Flyout ───────────────────────────────────────────────────────────────────

const LABEL_KEYS = "asdfghjklqwertyuiopzxcvbnm";

export interface AgentsFlyoutProps {
  anchorEl: HTMLElement | null;
  items: readonly AgentChild[];
  cursorId: string | null;
  viewedId: string | null;
  labelsArmed: boolean;
  pinned: readonly string[];
  onHoverRow: (id: string) => void;
  onOpenRow: (id: string) => void;
  onClose: () => void;
}

export function agentLabelFor(index: number): string {
  return LABEL_KEYS[index] ?? "";
}

function FooterKey({ k, word }: { k: string; word: string }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      component="span"
      sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(3), whiteSpace: "nowrap" }}
    >
      <Keycap keys={k} size="xs" />
      <Box component="span" sx={{ fontSize: UI_TYPE.sm, color: tokens.text.muted }}>
        {word}
      </Box>
    </Box>
  );
}

export function AgentsFlyout({
  anchorEl,
  items,
  cursorId,
  viewedId,
  labelsArmed,
  pinned,
  onHoverRow,
  onOpenRow,
  onClose,
}: AgentsFlyoutProps): React.JSX.Element {
  const tokens = useUiTokens();
  const ordered = orderAgentChildren(items);
  const listRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!cursorId) return;
    listRef.current
      ?.querySelector(`[data-agent-row="${CSS.escape(cursorId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [cursorId]);

  const runningCount = ordered.filter((c) => c.state === "running").length;
  return (
    <Popper
      open={Boolean(anchorEl)}
      anchorEl={anchorEl}
      placement="bottom-start"
      modifiers={[
        { name: "offset", options: { offset: [0, 4] } },
        { name: "preventOverflow", options: { padding: 8 } },
      ]}
      sx={{ zIndex: 1300 }}
    >
      <ClickAwayListener
        mouseEvent="onMouseDown"
        touchEvent="onTouchStart"
        onClickAway={(event) => {
          // D-09: a press on the Agents trigger toggles it; no close-then-reopen.
          if (anchorEl?.contains(event.target as Node)) return;
          onClose();
        }}
      >
        <Box
          role="dialog"
          aria-label="Agents"
          data-agents-flyout=""
          data-desktop-keys="own"
          data-ui-exclusive-layer=""
          sx={{
            width: uiSize(440),
            maxWidth: "calc(100vw - 24px)",
            maxHeight: `min(80vh, ${uiSize(645)})`, // S-03: 62rem at the 10.4px design root, scaled
            display: "flex",
            flexDirection: "column",
            bgcolor: tokens.surface.elevated,
            border: `1px solid ${tokens.border.strong}`,
            borderRadius: `${String(UI_RADIUS.panel)}px`,
            boxShadow: tokens.shadow.overlay,
            overflow: "hidden",
            fontFamily: UI_FONT_FAMILY.ui,
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: uiSize(6),
              px: uiSize(12),
              py: uiSize(8),
              borderBottom: `1px solid ${tokens.border.subtle}`,
              color: tokens.text.primary,
            }}
          >
            <AgentKindGlyph kind="group" size={13.5} tone={tokens.accent.main} />
            <Box component="span" sx={{ fontSize: UI_TYPE.base, fontWeight: 650 }}>
              Agents
            </Box>
            <Box
              component="span"
              sx={{
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: UI_TYPE.sm,
                color: tokens.text.muted,
              }}
            >
              {String(ordered.length)}
            </Box>
            {runningCount > 0 ? <LoadingMark size={11} label={`${String(runningCount)} running`} /> : null}
            <Box sx={{ flex: 1 }} />
            <Keycap keys="␣G" size="xs" state="active" />
            <CloseAction onClick={onClose} subject="Agents" />
          </Box>

          <Box ref={listRef} sx={{ flex: 1, minHeight: 0, overflowY: "auto", py: uiSize(4) }}>
            {ordered.length === 0 ? (
              <Box
                sx={{
                  px: uiSize(12),
                  py: uiSize(16),
                  fontSize: UI_TYPE.md,
                  color: tokens.text.muted,
                }}
              >
                No agents in this session. Forks, calls and reviews appear here.
              </Box>
            ) : null}
            {SECTION_ORDER.map((section) => {
              const rows = ordered.filter((c) => sectionOf(c) === section);
              if (rows.length === 0) return null;
              return (
                <Box key={section} data-agent-section={section} sx={{ pb: uiSize(4) }}>
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: uiSize(6),
                      px: uiSize(12),
                      pt: uiSize(6),
                      pb: uiSize(3),
                      fontSize: UI_TYPE.sm,
                      fontWeight: 650,
                      letterSpacing: "0.04em",
                      textTransform: "uppercase",
                      color: section === "needs" ? tokens.tones.warning.fg : tokens.text.muted,
                    }}
                  >
                    {SECTION_TITLE[section]}
                    <Box component="span" sx={{ fontFamily: UI_FONT_FAMILY.mono, fontWeight: 600 }}>
                      {String(rows.length)}
                    </Box>
                  </Box>
                  {rows.map((child) => {
                    const index = ordered.indexOf(child);
                    const isCursor = child.id === cursorId;
                    const isViewed = child.id === viewedId;
                    const isPinned = pinned.includes(child.id);
                    const bg = isCursor && isViewed
                      ? tokens.accent.focusFill
                      : isViewed
                        ? tokens.accent.softBg
                        : isCursor
                          ? tokens.surface.selected
                          : "transparent";
                    return (
                      <Box key={child.id} sx={{ px: uiSize(4) }}>
                        <ButtonBase
                          data-agent-row={child.id}
                          data-desktop-item=""
                          aria-current={isViewed ? "true" : undefined}
                          onMouseEnter={() => onHoverRow(child.id)}
                          onClick={() => onOpenRow(child.id)}
                          sx={{
                            width: "100%",
                            display: "flex",
                            alignItems: "flex-start",
                            gap: uiSize(8),
                            px: uiSize(8),
                            py: uiSize(6),
                            textAlign: "left",
                            borderRadius: `${String(UI_RADIUS.control)}px`,
                            bgcolor: bg,
                            color: tokens.text.primary,
                          }}
                        >
                          <FirstLineGlyph linePx={12.5} lineHeight={1.35}>
                            {labelsArmed ? (
                              <Box
                                component="span"
                                data-agent-label={agentLabelFor(index)}
                                sx={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  minWidth: uiSize(15),
                                  height: uiSize(15),
                                  borderRadius: `${String(UI_RADIUS.tail)}px`,
                                  bgcolor: tokens.tones.warning.solid,
                                  color: tokens.tones.warning.solidText,
                                  fontFamily: UI_FONT_FAMILY.mono,
                                  fontSize: UI_TYPE.sm,
                                  fontWeight: 800,
                                  textTransform: "uppercase",
                                }}
                              >
                                {agentLabelFor(index)}
                              </Box>
                            ) : (
                              <Box
                                component="span"
                                sx={{
                                  display: "inline-flex",
                                  color: isViewed ? tokens.accent.main : tokens.text.secondary,
                                }}
                              >
                                <RowLeadingGlyph
                                  row={{
                                    icon: (
                                      <Tooltip title={KIND_WORD[child.kind]} disableInteractive>
                                        <Box component="span" sx={{ display: "inline-flex" }}>
                                          <AgentKindGlyph kind={child.kind} size={13.5} />
                                        </Box>
                                      </Tooltip>
                                    ),
                                  }}
                                />
                              </Box>
                            )}
                          </FirstLineGlyph>
                          <Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: uiSize(1) }}>
                            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), minWidth: 0 }}>
                              <Box
                                component="span"
                                title={child.title}
                                sx={{
                                  flex: 1,
                                  minWidth: 0,
                                  fontSize: UI_TYPE.base,
                                  lineHeight: 1.35,
                                  fontWeight: isViewed ? 650 : 560,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {child.title}
                              </Box>
                              {isPinned ? (
                                <Tooltip title="Pinned as its own tab (␣GP returns it)" disableInteractive>
                                  <PushPinOutlined
                                    aria-label="Pinned"
                                    sx={{ fontSize: uiSize(11.5), color: tokens.text.muted }}
                                  />
                                </Tooltip>
                              ) : null}
                              <Box
                                component="span"
                                sx={{
                                  fontFamily: UI_FONT_FAMILY.mono,
                                  fontSize: UI_TYPE.xs,
                                  color: tokens.text.muted,
                                  fontVariantNumeric: "tabular-nums",
                                  whiteSpace: "nowrap",
                                  flexShrink: 0,
                                }}
                              >
                                {formatAgentTime(child)}
                              </Box>
                              <AgentStateGlyph state={child.state} />
                            </Box>
                            <Box
                              sx={{
                                display: "flex",
                                alignItems: "center",
                                gap: uiSize(6),
                                minWidth: 0,
                                fontSize: UI_TYPE.sm,
                                color: tokens.text.muted,
                              }}
                            >
                              <Box
                                component="span"
                                sx={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                              >
                                {[child.provider, child.model, child.account].filter(Boolean).join(" · ")}
                              </Box>
                              {isCursor && !labelsArmed ? (
                                <Box component="span" sx={{ display: "inline-flex", gap: uiSize(3), flexShrink: 0 }}>
                                  <Keycap keys="↵" size="xs" state="active" />
                                  {child.approval ? <Keycap keys="A" size="xs" state="active" /> : null}
                                  {child.cancellable ? <Keycap keys="C" size="xs" state="active" /> : null}
                                  {child.rerun ? (
                                    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(1) }}>
                                      {child.rerun.changes.length > 0 ? (
                                        <CacheImpactMark
                                          label={`Re-run on ${child.rerun.target}: ${child.rerun.changes.map((x) => `${x.label} ${x.from} → ${x.to}`).join(", ")} rebuilds the prompt cache`}
                                        />
                                      ) : null}
                                      <Keycap keys="R" size="xs" state="active" />
                                    </Box>
                                  ) : null}
                                  <Keycap keys="P" size="xs" state="active" />
                                </Box>
                              ) : null}
                            </Box>
                            {child.summary ? (
                              <Box
                                component="span"
                                title={child.summary}
                                sx={{
                                  fontSize: UI_TYPE.sm,
                                  lineHeight: 1.4,
                                  color:
                                    child.summaryTone === "error"
                                      ? tokens.tones.error.fg
                                      : child.summaryTone === "success"
                                        ? tokens.tones.success.fg
                                        : child.summaryTone === "warning"
                                          ? tokens.tones.warning.fg
                                          : tokens.text.secondary,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {child.summary}
                              </Box>
                            ) : null}
                          </Box>
                        </ButtonBase>

                      </Box>
                    );
                  })}
                </Box>
              );
            })}
          </Box>

          <Box
            data-agents-flyout-footer=""
            sx={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              columnGap: uiSize(10),
              rowGap: uiSize(4),
              px: uiSize(12),
              py: uiSize(7),
              borderTop: `1px solid ${tokens.border.subtle}`,
              bgcolor: tokens.surface.subtle,
            }}
          >
            <FooterKey k="J K" word="move" />
            <FooterKey k="↵" word="open" />
            <FooterKey k="'" word="jump" />
            <FooterKey k="P" word="pin / return (␣GP)" />
            <FooterKey k="X" word="clear done" />
          </Box>
        </Box>
      </ClickAwayListener>
    </Popper>
  );
}

// ── Interrupt confirm (L65) ─────────────────────────────────────────────────

export interface InterruptFacts {
  readonly title: string;
  readonly subject: string;
  /** What stops. */
  readonly stops: string;
  /** What is lost. */
  readonly lost: string;
  /** What keeps running. */
  readonly keeps: string;
  readonly confirmLabel: string;
  /** The key that asked for it; pressing it again also confirms (`C` `C`). */
  readonly triggerKey: string;
  /**
   * The prompt cache this also throws away (L56), merged into this one
   * confirm instead of a second modal (L-23). `⇧↵` then forks instead.
   */
  readonly cacheNote?: string | undefined;
}

/** Facts for cancelling a running call / review / delegation / subagent. */
export function cancelFacts(child: AgentChild): InterruptFacts {
  const who = [child.provider, child.model].filter(Boolean).join(" · ");
  return {
    title: `Cancel ${child.shortTitle}?`,
    subject: `${KIND_WORD[child.kind]}${who ? ` · ${who}` : ""} · running ${formatAgentTime(child)}`,
    stops: `${child.title} stops now; its turn in progress is abandoned.`,
    lost: "Anything it has not returned yet. Partial output stays in the call log.",
    keeps: "Main and every other agent keep running.",
    confirmLabel: `Cancel ${KIND_WORD[child.kind].toLowerCase()}`,
    triggerKey: "C",
  };
}

/** Facts for a re-run that would stop the run in progress. */
export function rerunStopFacts(child: AgentChild, target: string): InterruptFacts {
  return {
    title: `Stop ${child.shortTitle} and re-run?`,
    subject: `${KIND_WORD[child.kind]} · re-run on ${target}`,
    stops: `The run in progress stops and starts again on ${target}.`,
    lost: "The current run's unfinished turn and any result it has not returned.",
    keeps: "Main and every other agent keep running.",
    confirmLabel: "Stop and re-run",
    triggerKey: "R",
  };
}

/**
 * One confirm for every interrupting Agents action (L65): what stops, what is
 * lost, what keeps running. `⌘↵` confirms, the triggering key again confirms,
 * `Esc` cancels. Keys are routed by the work stage's key layer.
 */
export function InterruptConfirm({
  facts,
  onConfirm,
  onCancel,
  onFork,
}: {
  facts: InterruptFacts;
  onConfirm: () => void;
  onCancel: () => void;
  /** With `facts.cacheNote`: keep this cache and re-run in a fork (`⇧↵`). */
  onFork?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const rows: readonly [string, string, string][] = [
    ["Stops", facts.stops, tokens.tones.error.fg],
    ["Lost", facts.lost, tokens.tones.warning.fg],
    ...(facts.cacheNote
      ? [["Prompt cache", facts.cacheNote, tokens.tones.warning.fg] as [string, string, string]]
      : []),
    ["Keeps running", facts.keeps, tokens.tones.success.fg],
  ];
  return (
    <Overlay
      intent="confirm"
      size="compact"
      title={facts.title}
      subtitle={facts.subject}
      onClose={onCancel}
      shortcuts={[
        { keys: facts.triggerKey, label: "Again confirms" },
      ]}
      footer={
        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: uiSize(6), flexWrap: "wrap" }}>
          {facts.cacheNote && onFork ? (
            <Action variant="secondary" shortcut="⇧↵" onClick={onFork}>
              Fork instead
            </Action>
          ) : null}
          <Action variant="danger" shortcut="⌘↵" onClick={onConfirm}>
            {facts.confirmLabel}
          </Action>
        </Box>
      }
    >
      <Box
        data-agent-interrupt-confirm=""
        sx={{
          display: "grid",
          gridTemplateColumns: `max-content minmax(0, 1fr)`,
          columnGap: uiSize(12),
          rowGap: uiSize(8),
          alignItems: "baseline",
        }}
      >
        {rows.map(([label, text, tone]) => (
          <React.Fragment key={label}>
            <Text role="caption" weight={650} sx={{ color: tone }}>
              {label}
            </Text>
            <Text role="body">{text}</Text>
          </React.Fragment>
        ))}
      </Box>
    </Overlay>
  );
}

/**
 * Pane body for a child that no existing surface renders (draft-local calls
 * and the delegation): provenance, the request or progress, and its keys.
 */
export function AgentChildDetail({
  child,
  onCancel,
  onBackToMain,
}: {
  child: AgentChild;
  onCancel: () => void;
  onBackToMain: () => void;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-agent-detail={child.id}
      sx={{
        p: uiSize(14),
        display: "flex",
        flexDirection: "column",
        gap: uiSize(12),
        width: "100%",
        boxSizing: "border-box",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: uiSize(8) }}>
        <FirstLineGlyph linePx={15} lineHeight={1.3}>
          <AgentKindGlyph kind={child.kind} size={15} tone={tokens.accent.main} />
        </FirstLineGlyph>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ fontSize: UI_TYPE.xl, fontWeight: 650, lineHeight: 1.3, color: tokens.text.primary }}>
            {child.title}
          </Box>
          <Box sx={{ fontSize: UI_TYPE.md, color: tokens.text.muted, mt: uiSize(2) }}>
            {[KIND_WORD[child.kind], child.provider, child.model, child.account, formatAgentTime(child)]
              .filter(Boolean)
              .join(" · ")}
          </Box>
        </Box>
        <AgentStateGlyph state={child.state} size={14} />
      </Box>
      {child.summary ? (
        <Box sx={{ fontSize: UI_TYPE.lg, lineHeight: 1.6, color: tokens.text.secondary }}>
          {child.summary}
        </Box>
      ) : null}
      {child.approval ? (
        <Box
          sx={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: uiSize(6),
            fontSize: UI_TYPE.md,
            color: tokens.text.secondary,
          }}
        >
          Waiting for you in the approval dock below — answer with
          {child.approval.choices.map((choice) => (
            <Keycap key={choice} keys={`␣A${DELEGATION_LETTER[choice]}`} size="xs" />
          ))}
        </Box>
      ) : null}
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(8) }}>
        {child.cancellable ? (
          <ButtonBase
            onClick={onCancel}
            sx={{
              gap: uiSize(6),
              height: uiSize(24),
              px: uiSize(8),
              borderRadius: `${String(UI_RADIUS.control)}px`,
              border: `1px solid ${tokens.tones.error.border}`,
              color: tokens.tones.error.fg,
              fontSize: UI_TYPE.md,
            }}
          >
            Cancel call
            <Keycap keys="␣GC" size="xs" />
          </ButtonBase>
        ) : null}
        <ButtonBase
          onClick={onBackToMain}
          sx={{
            gap: uiSize(6),
            height: uiSize(24),
            px: uiSize(8),
            borderRadius: `${String(UI_RADIUS.control)}px`,
            border: `1px solid ${tokens.border.subtle}`,
            color: tokens.text.secondary,
            fontSize: UI_TYPE.md,
          }}
        >
          Back to Main
          <Keycap keys="␣C" size="xs" />
        </ButtonBase>
      </Box>
    </Box>
  );
}
