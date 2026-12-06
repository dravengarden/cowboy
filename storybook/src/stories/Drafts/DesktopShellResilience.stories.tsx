import React, { useState } from "react";
import { Box } from "@mui/material";
import preview from "../../../.storybook/preview";
import { ProviderMark } from "@cowboy/web/components";
import {
  Action,
  KeyClaimRoot,
  Surface,
  Text,
  UI_RADIUS,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";
import { CockpitThemeStage } from "./CockpitThemeStage";
import {
  DesktopAccountParkedStrip,
  DesktopConnectionChip,
  DesktopEmptyWorkspaceStage,
  DesktopHoldUnconfirmedNotice,
  DesktopPriorSendModal,
  DesktopQuotaExhaustedStrip,
  DesktopReadOnlySystemSession,
  DesktopSessionGuardChip,
  DesktopSessionGuardModal,
  DesktopSyncStatusSegment,
  DesktopUncertainEffectModal,
  DesktopUpdateBanner,
  ResilienceModalStage,
  type PriorSendHeldRow,
  type ResilienceSyncPhase,
} from "./DesktopShellResilience";

const providerMark = (provider: string): React.ReactNode =>
  isDemoProvider(provider) ? (
    <ProviderMark manifest={DEMO_PROVIDERS[provider].manifest} size={14} scaleWithFont="ui" />
  ) : undefined;

const SAMPLE_HELD_ROWS: readonly PriorSendHeldRow[] = [
  {
    id: "held-1",
    text: "Run `just test-rust-filter artifact_browser` and confirm the symlink containment test passes before merging.",
    attachments: 1,
  },
  {
    id: "held-2",
    text: "Also verify the narrow-width folding rules at 100% font scale so no keycap ever clips.",
    attachments: 0,
  },
  {
    id: "held-3",
    text: "Attach the CDP screenshot diff when done.",
    attachments: 2,
  },
];

const SYSTEM_ENTRIES = [
  {
    id: "sys-1",
    timestamp: "14:02 UTC",
    summary: "Reclaimed 2 idle workers on hawk (memory pressure < 18% available)",
    detail: "Hibernated sess-1796511042 and sess-1796519820 without discarding draft or queue state.",
  },
  {
    id: "sys-2",
    timestamp: "14:15 UTC",
    summary: "Adopted signed Provider update claude-code v3.21.4 on sleeping sessions",
    detail: "Running sessions retained v3.21.3 until next explicit reload (␣TL).",
  },
  {
    id: "sys-3",
    timestamp: "14:28 UTC",
    summary: "Verified local OTel binding (schema-2 audit reader ok)",
    detail: "Zero unconfirmed stop fences across hawk, falcon, and ovh.",
  },
] as const;

function SectionShell({
  number,
  title,
  subtitle,
  children,
}: {
  number: string;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <KeyClaimRoot>
      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(10), maxWidth: uiSize(980) }}>
        <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(2) }}>
          <Text role="section" as="h2" sx={{ m: 0 }}>
            {`${number} · ${title}`}
          </Text>
          <Text role="caption" tone="muted">
            {subtitle}
          </Text>
        </Box>
        {children}
      </Box>
    </KeyClaimRoot>
  );
}

function PageShell({
  heading,
  lead,
  children,
}: {
  heading: string;
  lead: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <CockpitThemeStage>
      <Box
        sx={{
          p: uiSize(20),
          minHeight: "100vh",
          boxSizing: "border-box",
          bgcolor: tokens.surface.canvas,
          display: "flex",
          flexDirection: "column",
          gap: uiSize(24),
        }}
      >
        <Box sx={{ maxWidth: uiSize(980), display: "flex", flexDirection: "column", gap: uiSize(4) }}>
          <Text role="title" as="h1" sx={{ m: 0 }}>
            {heading}
          </Text>
          <Text role="body" tone="secondary">
            {lead}
          </Text>
        </Box>
        {children}
      </Box>
    </CockpitThemeStage>
  );
}

function ConnectivitySection(): React.JSX.Element {
  const tokens = useUiTokens();
  const [lastAction, setLastAction] = useState<string>("Ready");
  const phases: readonly {
    phase: ResilienceSyncPhase;
    countdown?: string;
    queuedCount?: number;
    seatPosition?: number;
  }[] = [
    { phase: "offline", queuedCount: 2 },
    { phase: "unreachable", countdown: "Retrying in 6 s", queuedCount: 1 },
    { phase: "reconnecting", countdown: "Retrying in 3 s" },
    { phase: "degraded" },
    { phase: "waiting", seatPosition: 2 },
    { phase: "fenced" },
    { phase: "recovered" },
  ];

  return (
    <SectionShell
      number="1"
      title="Offline, Reconnecting, Stale Authority & HOLD UNCONFIRMED (␣.)"
      subtitle="Prompt-pane header chips stay one line high (never shift the editor caret). Status-line chips keep ␣. inline. HOLD UNCONFIRMED uses calm Notice surfaces with zero edge stripes (L9)."
    >
      <Surface variant="panel" radius="panel" sx={{ p: uiSize(12), display: "flex", flexDirection: "column", gap: uiSize(10) }}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: uiSize(8) }}>
          <Text role="overline" tone="muted">
            Prompt header chips & status-line segments
          </Text>
          <Text role="micro" tone="muted">
            {`Last action: ${lastAction}`}
          </Text>
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(8) }}>
          {phases.map((item) => (
            <Box
              key={item.phase}
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: uiSize(8),
                p: uiSize(8),
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: tokens.surface.subtle,
                border: `1px solid ${tokens.border.subtle}`,
              }}
            >
              <DesktopConnectionChip
                phase={item.phase}
                countdown={item.countdown}
                queuedCount={item.queuedCount}
                seatPosition={item.seatPosition}
                onRetry={() => setLastAction(`retrySyncNow() [${item.phase}]`)}
                onReload={() => setLastAction("reloadPage() [fenced]")}
              />
              <DesktopSyncStatusSegment
                phase={item.phase}
                queuedCount={item.queuedCount}
                countdown={item.countdown}
                onRetry={item.phase === "recovered" ? undefined : () => setLastAction(`statusSegmentRetry [${item.phase}]`)}
              />
            </Box>
          ))}
        </Box>
      </Surface>

      <Box sx={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${uiSize(360)}, 1fr))`, gap: uiSize(10) }}>
        <DesktopHoldUnconfirmedNotice
          reasonKind="timeout"
          messageExcerpt={SAMPLE_HELD_ROWS[0]!.text}
          attachments={1}
          detail="Timed out waiting for Hub confirmation after reconnect. Kept safely on this device; resend or park in Drafts."
          onRetry={() => setLastAction("Retry held timeout send")}
          onReturnToDrafts={() => setLastAction("Returned timeout send to Drafts")}
          onDiscard={() => setLastAction("Open L65 confirm: Discard held send")}
        />
        <DesktopHoldUnconfirmedNotice
          reasonKind="refused"
          messageExcerpt="Force-push the rebased worktree onto origin/main."
          detail="Hub refused delivery: session authority epoch changed on another device. Retry, park in Drafts, or discard."
          onRetry={() => setLastAction("Retry refused send")}
          onReturnToDrafts={() => setLastAction("Returned refused send to Drafts")}
          onDiscard={() => setLastAction("Open L65 confirm: Discard refused send")}
        />
      </Box>
    </SectionShell>
  );
}

function UpdateBannerSection(): React.JSX.Element {
  const tokens = useUiTokens();
  const [paused, setPaused] = useState(false);
  const [requested, setRequested] = useState(false);
  const [status, setStatus] = useState("Idle");

  return (
    <SectionShell
      number="2"
      title="Web & Native Update Countdown Banner (⌘R)"
      subtitle="32 design px full-width rail above the work stage (pushes content down, never covers). Folds detail right-to-left while keeping ⌘R inline (L19/L51/L63)."
    >
      <Surface variant="panel" radius="panel" sx={{ overflow: "hidden" }}>
        <Box sx={{ px: uiSize(12), py: uiSize(8), borderBottom: `1px solid ${tokens.border.subtle}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Text role="overline" tone="muted">
            All production phases
          </Text>
          <Text role="micro" tone="muted">
            {status}
          </Text>
        </Box>
        <DesktopUpdateBanner
          phase="downloading"
          progress={0.68}
          versionLabel="v0.48.3"
          requested={requested}
          onAction={() => {
            setRequested((v) => !v);
            setStatus(requested ? "Cancelled queued reload" : "Queued reload when download finishes");
          }}
        />
        <DesktopUpdateBanner
          phase="countdown"
          secs={3}
          versionLabel="v0.48.3"
          paused={paused}
          onAction={() => setStatus("Reloaded immediately (⌘R)")}
          onTogglePause={() => {
            setPaused((v) => !v);
            setStatus(paused ? "Resumed 3s countdown" : "Paused countdown");
          }}
        />
        <DesktopUpdateBanner
          phase="held"
          versionLabel="v0.48.3"
          onAction={() => setStatus("Reloaded from held state (⌘R)")}
        />
        <DesktopUpdateBanner
          phase="manual"
          versionLabel="v0.48.3"
          onAction={() => setStatus("Reloaded manually (⌘R)")}
        />
        <DesktopUpdateBanner
          phase="failed"
          versionLabel="v0.48.3"
          onAction={() => setStatus("Retried download (⌘R)")}
        />
        <DesktopUpdateBanner
          phase="rejected"
          versionLabel="v0.48.3"
          onAction={() => setStatus("Retried rejected build (⌘R)")}
        />
        <DesktopUpdateBanner
          phase="native"
          versionLabel="v0.49.0"
          onAction={() => setStatus("Restarted Native Desktop shell (⌘R)")}
        />
      </Surface>

      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(8) }}>
        <Text role="overline" tone="muted">
          Narrow folding proof (540 / 400 design px)
        </Text>
        <Box sx={{ width: uiSize(540), maxWidth: "100%", border: `1px solid ${tokens.border.subtle}`, borderRadius: `${String(UI_RADIUS.control)}px`, overflow: "hidden" }}>
          <DesktopUpdateBanner phase="countdown" secs={3} onAction={() => setStatus("Reload (540px)")} onTogglePause={() => setPaused((v) => !v)} paused={paused} />
        </Box>
        <Box sx={{ width: uiSize(400), maxWidth: "100%", border: `1px solid ${tokens.border.subtle}`, borderRadius: `${String(UI_RADIUS.control)}px`, overflow: "hidden" }}>
          <DesktopUpdateBanner phase="countdown" secs={3} onAction={() => setStatus("Reload (400px)")} onTogglePause={() => setPaused((v) => !v)} paused={paused} />
        </Box>
      </Box>
    </SectionShell>
  );
}

function SessionGuardSection(): React.JSX.Element {
  const [locked, setLocked] = useState(true);
  const [purpose, setPurpose] = useState<"passkey" | "primary">("passkey");
  const [error, setError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState("Locked state active");

  return (
    <SectionShell
      number="3"
      title="ProductSessionGuard Reminder & Lock State (␣TA)"
      subtitle="Before deadline: top-bar ChromeAction chip opens a dismissible verification dialog. At deadline: full frosted-scrim lock modal omits CloseAction and blocks backdrop dismissal; running agents continue undisturbed."
    >
      <Surface variant="panel" radius="panel" sx={{ p: uiSize(10), display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: uiSize(8) }}>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(8), flexWrap: "wrap" }}>
          <DesktopSessionGuardChip purpose="passkey" remainingLabel="42m" onOpen={() => { setPurpose("passkey"); setLocked(false); }} />
          <DesktopSessionGuardChip purpose="primary" remainingLabel="14m" urgent onOpen={() => { setPurpose("primary"); setLocked(false); }} />
        </Box>
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6), flexWrap: "wrap" }}>
          <Action variant={locked ? "primary" : "secondary"} onClick={() => setLocked((v) => !v)}>
            {locked ? "Mode: Required Lock" : "Mode: Approaching"}
          </Action>
          <Action variant="secondary" onClick={() => setPurpose((p) => (p === "passkey" ? "primary" : "passkey"))}>
            {purpose === "passkey" ? "Kind: Passkey" : "Kind: Primary"}
          </Action>
          <Action variant="subtle" onClick={() => setError((e) => (e ? undefined : "Passkey prompt was cancelled. Try again to unlock."))}>
            {error ? "Clear error" : "Simulate error"}
          </Action>
        </Box>
      </Surface>

      <ResilienceModalStage height={430}>
        <DesktopSessionGuardModal
          purpose={purpose}
          locked={locked}
          accountLabel="draven@stormbird.xyz"
          remainingLabel="14m"
          error={error}
          onVerify={(m) => {
            setError(undefined);
            setNotice(`Verified via ${m}`);
          }}
          onSignOut={() => setNotice("Sign out requested")}
          onDismiss={() => setNotice("Dismissed approaching verification modal")}
        />
      </ResilienceModalStage>
      <Text role="micro" tone="muted">
        {`State feedback: ${notice}`}
      </Text>
    </SectionShell>
  );
}

function QuotaParkedUncertainSection(): React.JSX.Element {
  const [stale, setStale] = useState(false);
  const [feedback, setFeedback] = useState("Inspect strips and uncertain-effect confirm below");

  return (
    <SectionShell
      number="4"
      title="Quota-Exhausted, Account Parked & Uncertain Effect Recovery"
      subtitle="Calm single-line Prompt register strips carry colour on the warning/error glyph only. Uncertain Effect acknowledgement binds exact (session, method, sequence) inside an L57/L79 confirm modal."
    >
      <Surface variant="panel" radius="panel" sx={{ overflow: "hidden" }}>
        <DesktopQuotaExhaustedStrip
          mark={providerMark("claude-code")}
          displayName="Claude · Lark"
          limitDetails="5h limit resets 14:30"
          activeTurn
          onRefresh={() => setFeedback("Refreshed shared Service usage (␣TU)")}
          onSwitchAccount={() => setFeedback("Opened Run Configuration account switch (␣TR)")}
        />
        <DesktopAccountParkedStrip
          mark={providerMark("antigravity")}
          accountTitle="Antigravity · Husky"
          parkedReason="Queue parked — account admission paused on hawk"
          onOpenAccountSettings={() => setFeedback("Opened Settings → Providers & Accounts (␣,)")}
        />
        <DesktopAccountParkedStrip
          mark={providerMark("codex")}
          accountTitle="Codex · Sol"
          parkedReason="Uncertain target effect · session/prompt #42 reply lost across restart"
          uncertainEffect={{ method: "session/prompt", sequence: 42 }}
          onAcknowledge={() => setFeedback("Focused uncertain-effect confirm modal")}
          onOpenAccountSettings={() => setFeedback("Opened Settings → Providers & Accounts (␣,)")}
        />
      </Surface>

      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: uiSize(8) }}>
        <Text role="micro" tone="muted">
          {feedback}
        </Text>
        <Action variant="secondary" onClick={() => setStale((v) => !v)}>
          {stale ? "State: Stale sequence (blocked)" : "State: Valid target"}
        </Action>
      </Box>

      <ResilienceModalStage height={400}>
        <DesktopUncertainEffectModal
          sessionLabel="cardea-v3-cutover"
          method="session/prompt"
          sequence={42}
          checkGuidance="Inspect the latest transcript turn and target workspace git status before continuing."
          stale={stale}
          onAcknowledge={() => setFeedback("Acknowledged sequence #42; queue released (never resent)")}
          onClose={() => setFeedback("Closed uncertain-effect modal")}
        />
      </ResilienceModalStage>
    </SectionShell>
  );
}

function PriorSendSection(): React.JSX.Element {
  const [multi, setMulti] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("Ready");
  const rows = multi ? SAMPLE_HELD_ROWS : SAMPLE_HELD_ROWS.slice(0, 1);

  return (
    <SectionShell
      number="5"
      title="Prior-Send Decision Modal"
      subtitle="Replaces legacy borderLeft edge stripes with inset hairline Surface cards (L9). Header CloseAction (× Esc) only — zero footer Cancel button (L57/L79). Retry old (R) or Ignore & send (⌘↵)."
    >
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: uiSize(8) }}>
        <Text role="micro" tone="muted">
          {`Action: ${feedback}`}
        </Text>
        <Box sx={{ display: "inline-flex", gap: uiSize(6), flexWrap: "wrap" }}>
          <Action variant="secondary" onClick={() => setMulti((v) => !v)}>
            {multi ? "Rows: 3 unconfirmed" : "Rows: 1 unconfirmed"}
          </Action>
          <Action variant="secondary" onClick={() => setSaving((v) => !v)}>
            {saving ? "State: Saving…" : "State: Idle"}
          </Action>
          <Action
            variant="subtle"
            onClick={() =>
              setError((e) =>
                e ? undefined : "Could not keep the old message. Nothing new was sent; please try again.",
              )
            }
          >
            {error ? "Clear error" : "Simulate save error"}
          </Action>
        </Box>
      </Box>

      <ResilienceModalStage height={430}>
        <DesktopPriorSendModal
          rows={rows}
          saving={saving}
          error={error}
          onRetryOld={() => setFeedback("Retried previous unconfirmed message(s) (R)")}
          onIgnoreAndSend={() => setFeedback("Saved old message(s) to Drafts and sent new message (⌘↵)")}
          onClose={() => setFeedback("Closed Prior-Send modal (Esc)")}
        />
      </ResilienceModalStage>
    </SectionShell>
  );
}

function EmptyAndReadOnlySection(): React.JSX.Element {
  const [feedback, setFeedback] = useState("Ready");
  return (
    <SectionShell
      number="6"
      title="Empty Workspace (0 Sessions) & Read-Only System Session"
      subtitle="Empty workspace pairs a quiet 0-session Sidebar with a centered keyboard-first launch stage. Read-only system sessions take the full stage with no Prompt pane (mirroring L38) and a calm neutral ownership Notice."
    >
      <Text role="micro" tone="muted">
        {`Action: ${feedback}`}
      </Text>
      <DesktopEmptyWorkspaceStage
        machineCount={3}
        workspaceCount={8}
        onNewSession={() => setFeedback("Opened Create Session modal (␣NS)")}
        onOpenPalette={() => setFeedback("Opened Command Palette (␣K)")}
        onOpenSettings={() => setFeedback("Opened Settings Center (␣,)")}
      />
      <DesktopReadOnlySystemSession
        title="hawk-maintenance-runner"
        subtitle="Controller-managed housekeeping · read-only"
        entries={SYSTEM_ENTRIES}
        onForkToEditable={() => setFeedback("Forked system session into editable session (␣TF)")}
        onOpenSettings={() => setFeedback("Opened Settings → Account, Security & Diagnostics (␣,)")}
      />
    </SectionShell>
  );
}

function AllStatesOverviewBoard(): React.JSX.Element {
  return (
    <PageShell
      heading="Desktop Shell Resilience (P-01)"
      lead="Complete Cockpit v4 visual contracts for all 6 production degraded, blocking, and empty states. Semantic tokens only, zero edge stripes, zero corner keycaps, clean across 50%–100% scale."
    >
      <ConnectivitySection />
      <UpdateBannerSection />
      <SessionGuardSection />
      <QuotaParkedUncertainSection />
      <PriorSendSection />
      <EmptyAndReadOnlySection />
    </PageShell>
  );
}

const meta = preview.meta({
  title: "Drafts/Desktop Shell Resilience",
  component: AllStatesOverviewBoard,
  parameters: {
    layout: "fullscreen",
    appleDevice: { defaults: { device: "desktop", appearance: "dark" } },
  },
});

export default meta;

export const AllStatesOverview = meta.story({
  name: "All 6 States Overview",
});

export const ConnectivityAndHold = meta.story({
  name: "1 · Offline, Stale Authority & Hold",
  render: () => (
    <PageShell
      heading="1 · Connectivity & HOLD UNCONFIRMED"
      lead="Prompt-pane header chips, status-line sync segments, stale-authority fencing, and HOLD UNCONFIRMED recovery notices."
    >
      <ConnectivitySection />
    </PageShell>
  ),
});

export const UpdateBanner = meta.story({
  name: "2 · Web & Native Update Banner",
  render: () => (
    <PageShell
      heading="2 · Web & Native Update Countdown Banner (⌘R)"
      lead="Full-width top work-area banner across downloading, automatic countdown, held, manual, failed, rejected, and native shell phases."
    >
      <UpdateBannerSection />
    </PageShell>
  ),
});

export const SessionGuardLock = meta.story({
  name: "3 · ProductSessionGuard Lock (␣TA)",
  render: () => (
    <PageShell
      heading="3 · ProductSessionGuard Reminder & Lock (␣TA)"
      lead="Top-bar approaching deadline chip and full-scrim required verification lock preserving background agent execution."
    >
      <SessionGuardSection />
    </PageShell>
  ),
});

export const QuotaParkedUncertain = meta.story({
  name: "4 · Quota, Parked & Uncertain Effect",
  render: () => (
    <PageShell
      heading="4 · Quota-Exhausted, Account Parked & Uncertain Effect"
      lead="Calm single-line register strips and exact-sequence Uncertain Effect acknowledgement modal."
    >
      <QuotaParkedUncertainSection />
    </PageShell>
  ),
});

export const PriorSendDecision = meta.story({
  name: "5 · Prior-Send Decision Modal",
  render: () => (
    <PageShell
      heading="5 · Prior-Send Decision Modal"
      lead="Unconfirmed prior-send recovery modal using inset hairline cards (zero edge stripes) and L57/L79 confirm geometry."
    >
      <PriorSendSection />
    </PageShell>
  ),
});

export const EmptyAndReadOnly = meta.story({
  name: "6 · Empty Workspace & Read-Only System",
  render: () => (
    <PageShell
      heading="6 · Empty Workspace & Read-Only System Session"
      lead="Zero-session workspace launch canvas and full-stage view-only controller system session."
    >
      <EmptyAndReadOnlySection />
    </PageShell>
  ),
});
