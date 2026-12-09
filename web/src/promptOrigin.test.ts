import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import {
  HUMAN_COMPOSER_ORIGIN,
  isAgentReviewTaskPrompt,
  isHumanPrompt,
  isInternalRuntimePrompt,
  resolvePromptOrigin,
  runtimePromptPresentation,
  stripLinkedSessionContext,
} from "./promptOrigin";

const AGENT_REVIEW_FOLLOW_UP =
  `The reviewer found issues. The review_file is at: /tmp/agent-1000/design-review-d58766af.md

Read the review_file. Address ALL issues with Status: open -- including nits.

For each issue, revise /tmp/agent-1000/design-doc-d58766af.md
Then update the review_file:
- Status: open -> addressed
- Add a Response field

You may set wontfix with a technical explanation, or needs-user-input if the user must decide.`;

test("internal runtime prompts are not human text", () => {
  assertEquals(
    isInternalRuntimePrompt(
      "<system-reminder>Background task completed.</system-reminder>",
    ),
    true,
  );
  assertEquals(
    isInternalRuntimePrompt("<system-reminder>Background task still running"),
    true,
  );
  assertEquals(
    isInternalRuntimePrompt("Please do not leak <system-reminder> tags"),
    false,
  );
});

test("resolvePromptOrigin prefers the persisted source object", () => {
  assertEquals(
    resolvePromptOrigin(
      {
        autoResumed: true,
        promptOrigin: { actor: "agent", source: "runtime", provider: "grok" },
      },
      "hello",
    ),
    { actor: "agent", source: "runtime", provider: "grok" },
  );
  assertEquals(
    resolvePromptOrigin({ autoResumed: true }, "resume this"),
    { actor: "cowboy", source: "auto-resume" },
  );
  assertEquals(
    resolvePromptOrigin({}, "<system-reminder>done</system-reminder>"),
    { actor: "agent", source: "runtime" },
  );
  assertEquals(resolvePromptOrigin({}, "Ship it"), HUMAN_COMPOSER_ORIGIN);
  assertEquals(isHumanPrompt(HUMAN_COMPOSER_ORIGIN), true);
  assertEquals(isHumanPrompt({ actor: "agent", source: "runtime" }), false);
  assertEquals(isAgentReviewTaskPrompt(AGENT_REVIEW_FOLLOW_UP), true);
  assertEquals(isInternalRuntimePrompt(AGENT_REVIEW_FOLLOW_UP), true);
  assertEquals(
    resolvePromptOrigin({}, AGENT_REVIEW_FOLLOW_UP),
    { actor: "agent", source: "review" },
  );
  assertEquals(isAgentReviewTaskPrompt("Read the review_file please"), false);
  assertEquals(
    isAgentReviewTaskPrompt("The reviewer found issues in my PR"),
    false,
  );
});

test("runtime presentation hides reminder markup from the title", () => {
  const presented = runtimePromptPresentation(
    '<system-reminder>Background task "find" completed (exit code: 0).\nCommand: find /tmp</system-reminder>',
    { actor: "agent", source: "runtime", provider: "grok" },
  );
  assertEquals(presented.title, "Background task completed");
  assertEquals(presented.raw?.includes("Command: find /tmp"), true);
  assertEquals(presented.raw?.includes("<system-reminder>"), false);
});

test("agent review follow-ups collapse to a note instead of a human bubble", () => {
  const presented = runtimePromptPresentation(
    AGENT_REVIEW_FOLLOW_UP,
    { actor: "agent", source: "review", provider: "future-agent" },
  );
  assertEquals(presented.title, "Addressing review findings");
  assertEquals(presented.raw?.includes("/tmp/agent-1000/"), true);
});

test("current and historical context and delegation reminders are hidden", () => {
  for (const brand of ["Matrix", "Cowboy"]) {
    const linked = `<system-reminder>\nLinked ${brand} sessions: []\n</system-reminder>\n\nShip it`;
    const reminder = `\n<system-reminder>\n${brand} delegation: guidance\n</system-reminder>`;
    assertEquals(stripLinkedSessionContext(linked + reminder, "q-1"), "Ship it");
    assertEquals(stripLinkedSessionContext("Ship it" + reminder, undefined), "Ship it");
  }
});

test("a Matrix notice follows the global font size", async () => {
  const source = await Bun.file(new URL("./PromptOriginNote.tsx", import.meta.url)).text();
  assertEquals(source.includes("fontSize: desktopSize(13)"), false);
});
