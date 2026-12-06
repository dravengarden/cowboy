import React, { useState } from "react";
import { Box } from "@mui/material";
import preview from "../../../.storybook/preview";
import { ProviderMark } from "@cowboy/web/components";
import { Text, UI_RADIUS, UI_WEIGHT, uiSize, useUiTokens } from "@cowboy/web/ui";
import { DEMO_NOW } from "../../runtime/mockCowboyFixtures";
import { COCKPIT_IDS } from "../../runtime/cockpitWireFixtures";
import { DEMO_PROVIDERS, isDemoProvider } from "../../fixtures/providerFacts";
import { providerPermissionChoices } from "./DesktopApprovalDockDraft";
import { AttentionKeyHint, DesktopAttentionBanner } from "./DesktopAttentionBanner";
import { OTHER_SESSION_REQUESTS, type AttentionRequest } from "./desktopAttention";

/**
 * Attention banner (L78, `docs/design/attention-banner.md`). Three requests
 * wait outside the session on screen (Main · cardea-v3-cutover): a Grok
 * child's delegation, a test run in apns-retry-jitter and a production deploy
 * in the garden typography session. Live behaviour (`␣A` Peek, `␣AG` go and
 * return, `⌃-`/`⌃⇧-`) is in Drafts/Desktop Cockpit v4 → Interactive Cockpit.
 */

const mark = (provider: string): React.ReactNode =>
  isDemoProvider(provider) ? <ProviderMark manifest={DEMO_PROVIDERS[provider].manifest} size={14} scaleWithFont="ui" /> : undefined;

const REQUESTS: readonly AttentionRequest[] = [
  {
    key: "call:agent-delegation-logs",
    kind: "call",
    title: "Delegate: Inspect outbox-runner logs on ovh",
    summary: "Delegate: Inspect outbox-runner logs on ovh",
    agent: "Grok · Build",
    where: "child of cardea-v3-cutover",
    mark: mark("grok"),
    subject:
      "delegate --provider grok --machine ovh --tools read-only \\\n  'journalctl -u outbox-runner --since -2h | summarise 410 replays'",
    choices: [
      { id: "once", label: "Allow once", kind: "allow_once", primary: true },
      { id: "session", label: "Allow for this session", kind: "allow_always" },
      { id: "decline", label: "Decline", kind: "reject_once", reject: true },
    ],
    owner: { kind: "child", childId: "agent-delegation-logs", parentId: COCKPIT_IDS.main },
    source: { type: "child", childId: "agent-delegation-logs" },
    who: "Grok Build · child of cardea-v3-cutover",
    sessionLabel: "Grok log scan",
    sinceMs: DEMO_NOW - 3 * 60_000,
  },
  ...OTHER_SESSION_REQUESTS.map(
    ({ provider, ...r }): AttentionRequest => ({
      ...r,
      mark: mark(provider),
      choices: providerPermissionChoices(provider),
    }),
  ),
];

function PaneFrame({
  width,
  children,
}: {
  width: number | string;
  children: React.ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        width,
        maxWidth: "100%",
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        overflow: "hidden",
        bgcolor: tokens.surface.panel,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        sx={{
          height: uiSize(34),
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          px: uiSize(10),
          borderBottom: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
        }}
      >
        {mark("claude-code")}
        <Text role="caption" weight={UI_WEIGHT.strong}>
          Main · cardea-v3-cutover
        </Text>
        <Text role="caption" tone="muted">
          │ Agents 4 │ Plan
        </Text>
      </Box>
      {children}
      <Box sx={{ p: uiSize(14), display: "flex", flexDirection: "column", gap: uiSize(8) }}>
        <Text role="reading" tone="secondary">
          The outbox now stops retrying terminal 410s; the regression test is green. Next: the staging
          dry-run.
        </Text>
        <Text role="caption" tone="muted">
          Transcript continues below the banner — it is pushed down, never covered.
        </Text>
      </Box>
    </Box>
  );
}

function LiveBanner({ initialPeek, width }: { initialPeek: boolean; width: number | string }): React.JSX.Element {
  const [index, setIndex] = useState(0);
  const [peek, setPeek] = useState(initialPeek);
  const [more, setMore] = useState(false);
  const [course, setCourse] = useState(false);
  const request = REQUESTS[index % REQUESTS.length] ?? REQUESTS[0];
  if (!request) return <></>;
  return (
    <PaneFrame width={width}>
      <DesktopAttentionBanner
        request={request}
        position={(index % REQUESTS.length) + 1}
        total={REQUESTS.length}
        peek={peek}
        takenId={null}
        courseOpen={course}
        moreOpen={more}
        onMoreOpenChange={setMore}
        onTogglePeek={() => setPeek((v) => !v)}
        onGo={() => setIndex((i) => i + 1)}
        onSnooze={() => setIndex((i) => i + 1)}
        onOpenInPane={request.owner.kind === "child" ? () => setPeek(false) : undefined}
        onAnswer={(id) => {
          const choice = request.choices.find((c) => c.id === id);
          if (choice?.kind === "change_course") setCourse(true);
          else setIndex((i) => i + 1);
        }}
        onSendCourse={() => {
          setCourse(false);
          setIndex((i) => i + 1);
        }}
        onCancelCourse={() => setCourse(false)}
      />
    </PaneFrame>
  );
}

function Board({ peek }: { peek: boolean }): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        p: uiSize(20),
        display: "flex",
        flexDirection: "column",
        gap: uiSize(20),
        bgcolor: tokens.surface.canvas,
        minHeight: "100vh",
        boxSizing: "border-box",
      }}
    >
      <Box sx={{ maxWidth: uiSize(980) }}>
        <Text role="section" as="div">
          {peek ? "Peek — the banner expands in place into the dock's card" : "Attention banner — 3 waiting elsewhere"}
        </Text>
        <Text role="caption" tone="muted" as="div">
          A request is drawn once: in the dock when its session is on screen, otherwise here. Oldest first;
          the risk glyph carries the only tone colour. Click Go to step to the next request in this board.
        </Text>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(14), mt: uiSize(8) }}>
          <AttentionKeyHint keys="␣A" label="Peek (letters answer in place)" />
          <AttentionKeyHint keys="␣AG" label="Go · return after the answer" />
          <AttentionKeyHint keys="␣AJ" label="Next" />
          <AttentionKeyHint keys="␣AK" label="Previous" />
          <AttentionKeyHint keys="␣AZ" label="Snooze 10 min" />
          <AttentionKeyHint keys="⌃-" label="Back" />
          <AttentionKeyHint keys="⌃⇧-" label="Forward" />
        </Box>
      </Box>
      <LiveBanner initialPeek={peek} width={uiSize(980)} />
      {peek ? null : (
        <>
          <Text role="section" as="div">
            Folding right to left when short (§6)
          </Text>
          <Text role="caption" tone="muted" as="div">
            ⋯ goes first (Snooze keeps its own chord), then Peek's label, then Go's label. Keycaps stay.
          </Text>
          <LiveBanner initialPeek={false} width={uiSize(600)} />
          <LiveBanner initialPeek={false} width={uiSize(520)} />
          <LiveBanner initialPeek={false} width={uiSize(440)} />
        </>
      )}
    </Box>
  );
}

const meta = preview.meta({
  title: "Drafts/Desktop Attention Banner",
  component: Board,
  parameters: {
    layout: "fullscreen",
    appleDevice: { defaults: { device: "desktop", appearance: "dark" } },
  },
});

export default meta;

export const Overview = meta.story({ name: "Overview", args: { peek: false } });

export const Peek = meta.story({ name: "Peek", args: { peek: true } });
