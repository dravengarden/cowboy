import type { Json, RuntimeSchema } from "@columbus/storybook-addon-apple-device/review";
import {
  DEMO_PROVIDER_IDS,
  DEMO_PROVIDERS,
  isDemoProvider,
  demoPreset,
  type DemoProviderId,
} from "../fixtures/providerFacts";
import {
  APPROVAL_COMMAND,
  COCKPIT_CASES,
  COCKPIT_SCENARIOS,
  createCockpitScenario,
  FINAL_REPLY,
  OUTBOX_COMMAND,
  STREAM_CONTINUATION,
  TEST_FAILURE,
  TEST_OUTPUT,
  type CockpitSeed,
  type CockpitTranscriptCase,
} from "./cockpitWireFixtures";
import { MockCowboyServer } from "./mockCowboyServer";
import type { LiveScenarioId } from "./mockCowboyFixtures";

export const DESKTOP_LAYOUTS = ["1", "1x2", "2x1", "1+2", "2x2"] as const;
export const DESKTOP_STAGES = [
  "none",
  "picker",
  "palette",
  "workspace",
  "usage",
  "providers",
  "runconfig",
  "confirm",
] as const;
export type DesktopReviewLayout = (typeof DESKTOP_LAYOUTS)[number];
export type DesktopReviewStage = (typeof DESKTOP_STAGES)[number];
export type DesktopReviewAction =
  | "step"
  | "play"
  | "pause"
  | "approval"
  | "toolError"
  | "turnError"
  | "reset";

export interface DesktopReviewSettings {
  scenario: LiveScenarioId;
  provider: DemoProviderId;
  preset: string;
  transcript: CockpitTranscriptCase;
  layout: DesktopReviewLayout;
  stage: DesktopReviewStage;
}

const PRESETS = DEMO_PROVIDER_IDS.flatMap((provider) =>
  DEMO_PROVIDERS[provider].manifest.configuration.presets.map((preset) => preset.id),
);
export const DESKTOP_RUNTIME_SCHEMA: RuntimeSchema = {
  settings: [
    { key: "scenario", label: "Scenario", type: "select", options: [...COCKPIT_SCENARIOS] },
    { key: "provider", label: "Provider", type: "select", options: [...DEMO_PROVIDER_IDS] },
    { key: "preset", label: "Preset", type: "select", options: PRESETS },
    { key: "transcript", label: "Transcript", type: "select", options: [...COCKPIT_CASES] },
    { key: "layout", label: "Layout", type: "select", options: [...DESKTOP_LAYOUTS] },
    { key: "stage", label: "Stage / modal", type: "select", options: [...DESKTOP_STAGES] },
  ],
  actions: [
    { key: "step", label: "Stream one event", group: "Stream" },
    { key: "play", label: "Play stream", group: "Stream" },
    { key: "pause", label: "Pause stream", group: "Stream" },
    { key: "approval", label: "Inject approval", group: "Inject" },
    { key: "toolError", label: "Inject tool error", group: "Inject" },
    { key: "turnError", label: "Inject turn failure", group: "Inject" },
    { key: "reset", label: "Reset mock data", group: "Scenario" },
  ],
};

/** Static declaration: validated/extracted independently of the React tree. */
export const DESKTOP_REVIEW_BAR = [
  {
    id: "bar",
    type: "Bar",
    children: [
      "scenario",
      "provider",
      "transcript",
      "layout",
      "stage",
      "step",
      "preset",
      "play",
      "pause",
      "inject",
      "reset",
    ],
  },
  { id: "scenario", type: "Select", label: "Scenario", bind: "settings.scenario", priority: 1 },
  { id: "provider", type: "Select", label: "Provider", bind: "settings.provider", priority: 1 },
  {
    id: "transcript",
    type: "Select",
    label: "Transcript",
    bind: "settings.transcript",
    priority: 1,
  },
  { id: "layout", type: "Select", label: "Layout", bind: "settings.layout", priority: 2 },
  { id: "stage", type: "Select", label: "Stage / modal", bind: "settings.stage", priority: 3 },
  { id: "step", type: "Action", label: "Next event", action: "step", icon: "step", priority: 2 },
  { id: "preset", type: "Select", label: "Provider preset", bind: "settings.preset", pin: "menu" },
  { id: "play", type: "Action", label: "Play stream", action: "play", icon: "play", pin: "menu" },
  {
    id: "pause",
    type: "Action",
    label: "Pause stream",
    action: "pause",
    icon: "pause",
    pin: "menu",
  },
  {
    id: "inject",
    type: "ActionMenu",
    label: "Inject",
    pin: "menu",
    children: ["approval", "toolError", "turnError"],
  },
  { id: "approval", type: "Action", label: "Approval request", action: "approval" },
  { id: "toolError", type: "Action", label: "Tool error", action: "toolError" },
  { id: "turnError", type: "Action", label: "Turn failure", action: "turnError" },
  {
    id: "reset",
    type: "Action",
    label: "Reset mock data",
    action: "reset",
    icon: "refresh",
    pin: "menu",
    tone: "danger",
    confirm: "Discard simulated messages, queue edits and approvals? Restore the selected fixture.",
  },
];

function oneOf<T extends string>(values: readonly T[], input: Json | undefined): T | undefined {
  return typeof input === "string" && (values as readonly string[]).includes(input)
    ? (input as T)
    : undefined;
}

/** Settings are replayable. Selecting a preset also selects its owning
 * Provider, while changing Provider picks its real default fixture preset. */
export function reduceDesktopSettings(
  current: DesktopReviewSettings,
  patch: Record<string, Json>,
): DesktopReviewSettings {
  let provider = isDemoProvider(patch.provider) ? patch.provider : current.provider;
  let preset = provider === current.provider ? current.preset : demoPreset(provider).id;
  if (typeof patch.preset === "string") {
    const owner = DEMO_PROVIDER_IDS.find((id) =>
      DEMO_PROVIDERS[id].manifest.configuration.presets.some((p) => p.id === patch.preset),
    );
    if (owner && (patch.provider === undefined || owner === provider)) {
      provider = owner;
      preset = patch.preset;
    }
  }
  let scenario = oneOf(COCKPIT_SCENARIOS, patch.scenario) ?? current.scenario;
  let transcript = oneOf(COCKPIT_CASES, patch.transcript) ?? current.transcript;
  const requestedScenario = oneOf(COCKPIT_SCENARIOS, patch.scenario);
  if (requestedScenario && scenario !== current.scenario && patch.transcript === undefined) {
    transcript = scenario === "empty" ? "empty" : "full";
  }
  // Do not report an approval scenario with a fresh/interrupted transcript.
  // An explicit scenario choice wins; otherwise the selected case wins.
  if (scenario === "empty" && transcript !== "empty" && transcript !== "loading") {
    if (requestedScenario === "empty") transcript = "empty";
    else scenario = "workspace";
  }
  if (scenario === "approval" && ["empty", "loading", "recovery"].includes(transcript)) {
    if (requestedScenario === "approval") transcript = "full";
    else scenario = "workspace";
  }
  return {
    scenario,
    provider,
    preset,
    transcript,
    layout: oneOf(DESKTOP_LAYOUTS, patch.layout) ?? current.layout,
    stage: oneOf(DESKTOP_STAGES, patch.stage) ?? current.stage,
  };
}

export function seedFromDesktopSettings(settings: DesktopReviewSettings): CockpitSeed {
  return {
    scenario: settings.scenario,
    provider: settings.provider,
    preset: settings.preset,
    transcriptCase: settings.transcript,
  };
}

const PROFILE = {
  verifyCommand: OUTBOX_COMMAND,
  verifyOutput: TEST_OUTPUT,
  failureOutput: TEST_FAILURE,
  approvalCommand: APPROVAL_COMMAND,
  followUpPrompt: "Rerun the outbox regression and summarize the outstanding review finding.",
  reply: FINAL_REPLY,
};

export function createDesktopMock(seed: CockpitSeed): MockCowboyServer {
  const server = new MockCowboyServer(createCockpitScenario(seed), PROFILE);
  server.stream.pause();
  primeDesktopStream(server, seed);
  return server;
}

function primeDesktopStream(server: MockCowboyServer, seed: CockpitSeed): void {
  if (
    seed.scenario === "workspace" &&
    !["empty", "loading", "recovery"].includes(seed.transcriptCase)
  ) {
    server.holdPreviewTurn(server.getInitialSessionId(), STREAM_CONTINUATION);
  }
}

export function resetDesktopMock(server: MockCowboyServer, seed: CockpitSeed): void {
  server.resetPreview(createCockpitScenario(seed));
  primeDesktopStream(server, seed);
}

export function runDesktopAction(server: MockCowboyServer, action: DesktopReviewAction): void {
  // The review bar deliberately operates on the main fixture, even when a
  // worker pane has keyboard focus. The host reveals that conversation.
  server.focusPreviewSession(server.getInitialSessionId());
  const session = server
    .snapshotPreview()
    .sessions.find((s) => s.id === server.getInitialSessionId());
  switch (action) {
    case "step":
      server.streamStep();
      break;
    case "play":
      server.streamPlay();
      break;
    case "pause":
      server.streamPause();
      break;
    case "approval":
      if (session?.attention?.approvals) break;
      if (session?.status === "busy") server.cancelPreviewTurn(session.id);
      server.injectApproval();
      break;
    case "toolError":
      if (!session?.attention?.approvals) server.injectToolCall(true, true);
      break;
    case "turnError":
      if (session?.attention?.approvals) server.cancelPreviewTurn(session.id);
      server.injectTurnError();
      break;
    case "reset":
      throw new Error("Reset requires the current seed");
  }
}
