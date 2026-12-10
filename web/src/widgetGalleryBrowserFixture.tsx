// Isolated screenshot gallery of the actual request and report components.
import { Box, CssBaseline, Stack } from "@mui/material";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { applyDocumentFontScale, FONT_SCALE_DEFAULT, LINE_HEIGHT_DEFAULT } from "./readingSettings";
import { BrowserProductTheme } from "./browserProductTheme";
import { PermissionOverlay } from "./PermissionOverlay";
import { CallApprovalOverlay } from "./CallApprovalOverlay";
import type { PendingPermission } from "./derive";
import { elicitationOf } from "./elicitation";
import { type CallApproval } from "./callApproval";
import { SurfaceScope, type SurfaceProfile } from "./surface/SurfaceProfile";
import { DesktopWorkspaceProvider } from "./desktop/DesktopWorkspaceController";
import { DesktopCommandProvider } from "./desktop/commands/DesktopCommandProvider";
import { DesktopAttentionProvider } from "./desktop/attention/DesktopAttentionProvider";
import { DesktopAttentionBannerView } from "./desktop/attention/DesktopAttentionBanner";
import { useDesktopAttention } from "./desktop/attention/attentionContext";
import { DesktopAttentionRequestCard } from "./desktop/attention/DesktopAttentionRequestCard";
import {
  callAttention,
  permissionAttention,
  unavailableAttention,
  type AttentionOwner,
} from "./desktop/attention/attentionRequests";
import { attentionBrowserFixtureState } from "./desktop/attention/attentionBrowserFixtureState";
import { createAttentionAnswers } from "./desktop/attention/attentionAnswers";
import { DelegatedQuestionSheet } from "./delegation/DelegatedQuestionSheet";
import { DelegatedInputsStripView } from "./delegation/DelegatedInputsStrip";
import {
  type DelegatedInput,
  delegatedCallChoices,
  delegatedPermissionChoices,
} from "./delegation/delegatedInputsModel";
import { DelegatedInputRowView, type DelegatedRowChoice } from "./transcript/DelegatedInputRows";
import { PinnedDocCard } from "./pinnedDocs/PinnedDocCard";
import { PinnedDocHostContext } from "./pinnedDocs/hostContext";
import WidgetView from "./widgets/WidgetView";
import WidgetConfirm from "./widgets/WidgetConfirm";
import { managementEntryFixture } from "./providerManagement.fixture";
import { loadProviderCatalog, peekProviderCatalog } from "./providerCatalogRegistry";
import { parseWidgetValue } from "./widgets/widgetDocument";
import type { Node } from "../../contracts/widget-v1";
import codexProvider from "../../plugins/codex/provider.json";

export const states = {
  desktop: [
    "question",
    "two-questions",
    "long-form",
    "url",
    "writes",
    "production",
    "read-only",
    "course",
    "call",
    "unavailable",
    "peek",
    "context",
    "busy",
    "report",
    "inputs",
    "confirm",
    "document",
    "delegated",
  ],
  mobile: ["question", "permission", "call", "delegated-question", "choice", "report"],
} as const;
type Surface = keyof typeof states;

const profiles: Record<Surface, SurfaceProfile> = {
  desktop: {
    kind: "desktop",
    input: "keyboard-pointer",
    finePointer: true,
    hover: true,
    touchCapable: false,
  },
  mobile: { kind: "mobile", input: "touch", finePointer: false, hover: false, touchCapable: true },
};

const owner: AttentionOwner = {
  sessionId: "gallery",
  sessionLabel: "Build notes",
  provider: "codex",
  who: "Build notes · child of Matrix",
  where: "Hawk · matrix",
};
const options = [
  { optionId: "allow", name: "Allow once", kind: "allow_once" },
  { optionId: "always", name: "Allow for this session", kind: "allow_always" },
  { optionId: "reject", name: "Decline", kind: "reject_once" },
  { optionId: "course", name: "Change course", kind: "change_course" },
  { optionId: "never", name: "Never allow", kind: "reject_always" },
];
const formOptions = [
  { optionId: "accept", name: "Submit", kind: "allow_once" },
  { optionId: "decline", name: "Decline", kind: "reject_once" },
];

const simpleQuestion = {
  mode: "form",
  sessionId: owner.sessionId,
  message: "Codex needs your input before continuing the implementation.",
  _meta: { codex: { autoResolutionMs: 75_000 } },
  requestedSchema: {
    type: "object",
    properties: {
      layout: {
        type: "string",
        title: "Which layout should we use?",
        default: "compact",
        oneOf: [
          {
            const: "compact",
            title: "Compact (recommended)",
            description: "Keep common controls in a single row.",
          },
          {
            const: "split",
            title: "Split",
            description: "Reserve a side pane for related details.",
          },
          {
            const: "full",
            title: "Full width",
            description: "Give the report all available space.",
          },
        ],
      },
      note: {
        type: "string",
        title: "Other",
        description: "Add a note",
        _meta: { codex: { role: "user_note", questionId: "layout" } },
      },
    },
    required: ["layout"],
  },
};

const twoQuestions = {
  ...simpleQuestion,
  message: "Choose the layout and the checks to include.",
  requestedSchema: {
    type: "object",
    properties: {
      layout: {
        ...simpleQuestion.requestedSchema.properties.layout,
        oneOf: [
          {
            const: "compact",
            title: "Compact",
            _meta: {
              "_claude/askUserQuestionOption": {
                preview: "Report\n  Summary         Status\n  Checks          3/4",
              },
            },
          },
          { const: "split", title: "Split" },
        ],
      },
      checks: {
        type: "array",
        title: "Checks to include",
        items: {
          anyOf: [
            { const: "types", title: "Type checking" },
            { const: "tests", title: "Unit tests" },
          ],
        },
        default: ["types"],
      },
    },
    required: ["layout", "checks"],
  },
};

const describedOptions = (prefix: string) =>
  ["Keep", "Split", "Move", "Drop"].map((title, index) => ({
    const: `${prefix}-${index}`,
    title: `${title} the ${prefix} step`,
    description: `What happens to the ${prefix} step when you choose ${title.toLowerCase()}.`,
  }));

/** Four described questions: taller than the card's bound, so the body must
 *  scroll while the action bar stays in view. */
const longForm = {
  ...simpleQuestion,
  message: "Plan the remaining release steps before continuing.",
  requestedSchema: {
    type: "object",
    properties: Object.fromEntries(
      ["build", "tests", "docs", "deploy"].map((step) => [
        step,
        { type: "string", title: `What about ${step}?`, oneOf: describedOptions(step) },
      ]),
    ),
    required: ["build", "tests", "docs", "deploy"],
  },
};

function question(state: string): PendingPermission {
  const payload =
    state === "url"
      ? {
          mode: "url",
          elicitationId: "gallery-link",
          url: "https://example.invalid/connect",
          message: "Open the workspace connection page.",
        }
      : state === "two-questions"
        ? twoQuestions
        : state === "long-form"
          ? longForm
          : simpleQuestion;
  const elicitation = elicitationOf({ _cowboy: { elicitation: payload } });
  if (!elicitation) throw new Error("invalid gallery question");
  return {
    seq: 1,
    requestId: state,
    requestKind: "question",
    title: elicitation.message,
    options: formOptions,
    elicitation,
  };
}

function permission(state: string): PendingPermission {
  const title =
    state === "read-only"
      ? "git status --short"
      : state === "production"
        ? "deploy prod"
        : "cd /workspace/matrix\nmkdir -p reports\ncp summary.txt reports/check.txt";
  return {
    seq: 1,
    requestId: state,
    requestKind: "permission",
    title,
    elicitation: null,
    options:
      state === "read-only"
        ? [
            { optionId: "allow", name: "Yes", kind: "allow_once" },
            { optionId: "always", name: "Always", kind: "allow_always" },
            { optionId: "reject", name: "No", kind: "reject_once" },
          ]
        : options,
  };
}

const call: CallApproval = {
  schema: 1,
  caller: "codex",
  reason: "calls_disabled",
  requests: 3,
  agents: ["claude-code", "codex"],
  items: [
    { agent: "claude-code", purpose: "review", summary: "Check the rendered report layout" },
    { agent: "codex", purpose: "analysis", summary: "Summarize the verification results" },
  ],
  request_ids: ["c1", "c2", "c3"],
  prompt_revision: 1,
  ttl_ms: 75_000,
};

const answers = createAttentionAnswers({
  now: Date.now,
  isCurrent: () => true,
  timeline: () => [],
  sendPermission: () => false,
  answerCall: async () => false,
  sendCourse: async () => {},
  confirmed: () => {},
  failedCourse: () => {},
});

function Peek() {
  const controller = useDesktopAttention();
  return controller ? <DesktopAttentionBannerView controller={controller} /> : null;
}

function DesktopRequest({ state }: { state: string }) {
  if (state === "peek") {
    return (
      <DesktopAttentionProvider
        visiblePanes={[{ sessionId: "main", paneId: 1 }]}
        navigation={{
          location: null,
          captureLocation: () => null,
          openSession: () => {},
          restoreLocation: () => {},
          focusRequest: () => {},
        }}
      >
        <Peek />
      </DesktopAttentionProvider>
    );
  }
  const item = ["question", "two-questions", "long-form", "url", "context"].includes(state)
    ? question(state)
    : permission(state);
  const request =
    state === "call"
      ? callAttention(owner, call)
      : state === "unavailable"
        ? unavailableAttention(owner, 1)
        : permissionAttention(owner, item);
  return (
    <DesktopAttentionRequestCard
      request={request}
      answers={answers}
      waiting={state === "writes" ? 3 : 1}
      commandsActive
      framing={state === "context" ? "context" : undefined}
      localLetters={state === "context"}
    />
  );
}

const report: Node = {
  type: "stack",
  gap: "md",
  children: [
    {
      type: "card",
      title: "Verification",
      subtitle: "Checks on this worktree",
      status: { label: "Running", tone: "running" },
      children: [
        {
          type: "kv",
          items: [
            { k: "Files", v: 12 },
            { k: "Passed", v: "8/9", tone: "success" },
          ],
        },
        { type: "status", label: "One check remains", tone: "warning" },
        {
          type: "progress",
          label: "Tests",
          value: 0.85,
          detail: "85 of 100 completed",
          tone: "success",
        },
        {
          type: "steps",
          steps: [
            { label: "Install", state: "done" },
            { label: "Typecheck", state: "active", detail: "Running now" },
            { label: "Lint", state: "pending" },
            { label: "Optional check", state: "skipped" },
          ],
        },
      ],
    },
    {
      type: "table",
      sort: true,
      columns: [
        "Check",
        { label: "Time", format: "duration", align: "end" },
        { label: "State", format: "status" },
      ],
      rows: [
        ["Install", 7, { v: "Passed", tone: "success" }],
        ["Typecheck", 13, { v: "Running", tone: "running" }],
      ],
    },
    { type: "divider" },
    {
      type: "alert",
      severity: "info",
      title: "Next",
      text: "Wait for **type checking** before reporting.",
    },
    {
      type: "section",
      title: "Remaining work",
      children: [
        { type: "list", items: [{ text: "Review results" }, { text: "Capture screenshots" }] },
      ],
    },
  ],
};
const inputs: Node = {
  type: "stack",
  children: [
    {
      type: "choice",
      id: "layout",
      label: "Which layout should we use?",
      value: "compact",
      options: [
        { value: "compact", label: "Compact", detail: "Recommended for the workbench" },
        { value: "full", label: "Full width", detail: "More room for details" },
      ],
    },
    {
      type: "stack",
      direction: "row",
      children: [
        {
          type: "button",
          id: "refresh",
          label: "Run checks again",
          variant: "secondary",
          action: { kind: "prompt" },
        },
        {
          type: "button",
          id: "copy",
          label: "Copy reference",
          variant: "text",
          action: { kind: "copy", text: "gallery" },
        },
        {
          type: "button",
          id: "open",
          label: "Open report",
          action: { kind: "open", to: { kind: "url", url: "https://example.invalid/report" } },
        },
      ],
    },
    {
      type: "button",
      id: "approved",
      label: "Approve layout",
      variant: "primary",
      action: { kind: "prompt" },
    },
  ],
};

function GalleryWidget({ state, closed = false }: { state: string; closed?: boolean }) {
  const isReport = state === "report";
  const parsed = parseWidgetValue({
    schema: "cowboy.widget/1",
    title: isReport ? "Build report" : closed ? "Closed decision" : "Layout decision",
    summary: isReport
      ? "Verification in progress"
      : "Choose how the workbench should present this report",
    presentation: { inline: false },
    root: isReport ? report : inputs,
  });
  if (!parsed.ok) throw new Error("invalid gallery widget");
  return (
    <WidgetView
      document={parsed.document}
      verified
      handle={closed ? "w19" : "w18"}
      closed={closed}
      updatedAtMs={Date.now() - 60_000}
      interaction={{
        sessionId: owner.sessionId,
        widgetId: "gallery",
        revision: 1,
        closed,
        decided: { approved: { labels: ["Approve layout"], chosen: true, atMs: 1 } },
      }}
    />
  );
}

function DocumentCard() {
  return (
    <PinnedDocHostContext.Provider value={{ open: () => {}, pinMessage: async () => {} }}>
      <PinnedDocCard
        card={{
          kind: "_cowboy.doc_card",
          doc_id: "gallery-doc",
          session_id: owner.sessionId,
          source_kind: "vasco_spec",
          title: "Widget design system",
          title_source: "agent",
          summary: "The agreed workbench widget geometry and keyboard contract.",
          revision_label: "Revision 4",
          spec_digest: "sha256:" + "a".repeat(64),
          spec_state: "Approved",
          workspace_path: "docs/design/widget-design-system.md",
          change_id: null,
          message_id: null,
          request_feedback: true,
          presented_by: "agent",
        }}
      />
    </PinnedDocHostContext.Provider>
  );
}

const delegatedInputs: DelegatedInput[] = [
  {
    key: "store-tests:perm-2",
    task: "T7 store tests",
    relation: "delegation",
    input: {
      kind: "permission",
      child: "store-tests",
      request_id: "perm-2",
      title: "Shell",
      summary: "Shell\ncommand: cargo test -p cowboy-store",
      options: [
        { id: "once", label: "Yes", kind: "allow_once" },
        { id: "always", label: "Yes, and don't ask again", kind: "allow_always" },
        { id: "no", label: "No", kind: "reject_once" },
      ],
    },
  },
  {
    key: "review:apr-1",
    task: "T8 review",
    relation: "spawned",
    input: {
      kind: "call_approval",
      child: "review",
      request_id: "apr-1",
      title: "Agent call approval",
      summary: "Review the pending agent calls.",
      request_ids: ["apr-1", "apr-2", "apr-3"],
      prompt_revision: 2,
      reason: "policy_denied",
      items: [
        {
          approval_request_id: "apr-1",
          agent: "codex",
          purpose: "review",
          summary: "Review the diff",
        },
        {
          approval_request_id: "apr-2",
          agent: "codex",
          purpose: "analysis",
          summary: "Summarize the tests",
        },
      ],
    },
  },
  {
    key: "database:q-1",
    task: "T9 database",
    relation: "forked",
    input: {
      kind: "question",
      child: "database",
      request_id: "q-1",
      title: "Which database should the migration target?",
      summary: "Which database should the migration target?",
      options: [],
    },
  },
];

function delegatedChoices(entry: DelegatedInput): DelegatedRowChoice[] {
  const { input } = entry;
  const run = () => {};
  if (input.kind === "question") return [{ id: "answer", label: "Answer", reject: false, run }];
  const choices =
    input.kind === "call_approval"
      ? delegatedCallChoices(input)
      : delegatedPermissionChoices(input.options);
  return choices.map((choice) => ({ ...choice, run }));
}

/** W4 on Desktop: the composer strip (flat rows) above one transcript card. */
function DelegatedInputsGallery() {
  const row = (entry: DelegatedInput, variant: "card" | "flat") => (
    <DelegatedInputRowView
      key={entry.key}
      entry={entry}
      choices={delegatedChoices(entry)}
      busy={false}
      busyChoice={null}
      notice={null}
      variant={variant}
      desktop
      onOpenTask={() => {}}
    />
  );
  return (
    <Box sx={{ display: "grid", gap: 1, width: 760, maxWidth: "100%" }}>
      <DelegatedInputsStripView
        inputs={delegatedInputs}
        desktop
        expanded
        onToggle={() => {}}
        rows={
          <Stack sx={{ "& > * + *": { borderTop: 1, borderColor: "divider" } }}>
            {delegatedInputs.map((entry) => row(entry, "flat"))}
          </Stack>
        }
      />
      {row(delegatedInputs[0]!, "card")}
    </Box>
  );
}

function DesktopState({ state }: { state: string }) {
  switch (state) {
    case "delegated":
      return <DelegatedInputsGallery />;
    case "report":
      return <GalleryWidget state={state} />;
    case "inputs":
      return (
        <>
          <GalleryWidget state={state} />
          <GalleryWidget state={state} closed />
        </>
      );
    case "document":
      return <DocumentCard />;
    case "confirm":
      return (
        <WidgetConfirm
          target={{
            sessionId: owner.sessionId,
            widgetId: "gallery",
            request: { revision: 1, node_id: "layout", values: ["compact"] },
            message:
              'Widget #w18 "Layout decision" (revision 1), Which layout should we use?: Compact',
            messageSha256: "fixture",
            agentNote: "This choice determines the next revision.",
            destructive: false,
          }}
          onClose={() => {}}
        />
      );
    case "context":
      return (
        <Box sx={{ width: 620, maxWidth: "100%" }}>
          <DesktopRequest state={state} />
        </Box>
      );
    default:
      return <DesktopRequest state={state} />;
  }
}

function MobileState({ state }: { state: string }) {
  if (state === "report" || state === "choice") return <GalleryWidget state={state} />;
  if (state === "call") return <CallApprovalOverlay approval={call} sessionId={owner.sessionId} />;
  if (state === "delegated-question")
    return (
      <DelegatedQuestionSheet
        input={{
          kind: "question",
          child: owner.sessionId,
          request_id: "delegated",
          title: "Answer needed",
          summary: "",
          options: [],
          elicitation: simpleQuestion,
        }}
        task="Build notes"
        onOpenTask={() => {}}
        onClose={() => {}}
      />
    );
  return (
    <PermissionOverlay
      item={state === "question" ? question(state) : permission("writes")}
      sessionId={owner.sessionId}
    />
  );
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 100));
let root: Root | undefined;
let backing: ReturnType<typeof attentionBrowserFixtureState> | undefined;

async function prepareState(surface: Surface, state: string) {
  if (surface !== "desktop") return;
  if (state === "peek")
    document.querySelector<HTMLElement>('[data-desktop-attention-action="peek"]')?.click();
  if (state === "course")
    document.querySelector<HTMLElement>('[data-desktop-approval-kind="change_course"]')?.click();
  if (state === "two-questions")
    document.querySelector<HTMLElement>("[data-elicitation-preview] button")?.click();
  if (state === "busy")
    document.querySelector<HTMLElement>('[data-desktop-approval-kind="allow_once"]')?.click();
  if (state === "question") {
    document.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input')[1]?.focus();
  }
  await settle();
  if (state === "read-only" && !document.querySelector('[data-desktop-approval-layout="row"]')) {
    throw new Error("read-only gallery state did not compact");
  }
  if (
    state === "two-questions" &&
    !document.querySelector('[data-elicitation-preview="open"] pre')
  ) {
    throw new Error("two-question gallery state did not open its preview");
  }
  if (state === "peek" && !document.querySelector("[data-desktop-attention-peek]")) {
    throw new Error("Peek gallery state did not open");
  }
  if (state === "long-form") {
    const card = document.querySelector<HTMLElement>("[data-desktop-approval-dock]");
    const body = card?.querySelector<HTMLElement>("[data-widget-scroll-body]");
    const decline = card?.querySelector<HTMLElement>('[data-desktop-approval-kind="reject_once"]');
    if (!card || !body || !decline) throw new Error("long-form gallery state did not render");
    if (body.scrollHeight <= body.clientHeight) throw new Error("long form did not overflow");
    if (decline.getBoundingClientRect().bottom > card.getBoundingClientRect().bottom)
      throw new Error("long form pushed the action bar out of the card");
  }
}

export async function mount(surface: Surface, state: string): Promise<void> {
  if (!(states[surface] as readonly string[]).includes(state))
    throw new Error("unknown gallery state");
  applyDocumentFontScale(document.documentElement, FONT_SCALE_DEFAULT, LINE_HEIGHT_DEFAULT);
  root?.unmount();
  backing?.dispose();
  backing = attentionBrowserFixtureState();
  if (!peekProviderCatalog()) {
    const entry = managementEntryFixture("codex");
    entry.publisher = entry.manifest.publisher;
    const mark = entry.manifest.ui.assets.find(
      (asset) => asset.id === entry.manifest.display.icon_asset,
    );
    if (mark?.content.kind === "vector_path") {
      mark.content.path = codexProvider.display.mark_path;
      mark.content.view_box = codexProvider.display.mark_view_box;
      mark.accessible_label = "Codex";
    }
    const fixtureFetch = globalThis.fetch;
    globalThis.fetch = ((input, init) =>
      String(input) === "/api/plugins"
        ? Promise.resolve(
            Response.json({
              providers: [entry],
              authentications: [],
              authentication_executors: [],
            }),
          )
        : fixtureFetch(input, init)) as typeof fetch;
    await loadProviderCatalog();
  }
  if (state === "peek") backing.addForeign();
  const element =
    document.getElementById("gallery") ??
    document.body.appendChild(Object.assign(document.createElement("div"), { id: "gallery" }));
  root = createRoot(element);
  const portal = ["confirm", "delegated-question"].includes(state);
  const desktop = surface === "desktop";
  flushSync(() =>
    root!.render(
      <SurfaceScope profile={profiles[surface]}>
        <BrowserProductTheme>
          <CssBaseline />
          <Box
            data-widget-gallery-root=""
            sx={{ p: 1, width: "100%", minHeight: portal ? "100dvh" : undefined }}
          >
            {desktop ? (
              <DesktopWorkspaceProvider>
                <DesktopCommandProvider>
                  <DesktopState state={state} />
                </DesktopCommandProvider>
              </DesktopWorkspaceProvider>
            ) : (
              <MobileState state={state} />
            )}
          </Box>
        </BrowserProductTheme>
      </SurfaceScope>,
    ),
  );
  await settle();
  await prepareState(surface, state);
  if (state === "report") {
    for (let i = 0; i < 40 && document.querySelector("[data-markdown-fallback]"); i++)
      await settle();
  }
}
