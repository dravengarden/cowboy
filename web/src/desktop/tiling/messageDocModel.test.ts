import { test } from "bun:test";
import assert from "node:assert/strict";
import { linkTimeline } from "../../derive";
import type { Envelope, SessionMeta } from "../../protocol";
import type { WorkPaneTab } from "../stage/tilingStore";
import {
  messageDocLabel,
  messageDocTitles,
  sameMessageDocTitles,
  stageMessageDoc,
  titleFromMessageMarkdown,
} from "./messageDocModel";

test("message document titles prefer the first Markdown heading over introductory prose", () => {
  assert.equal(
    titleFromMessageMarkdown(
      "An introduction.\n\n## **Build results** [guide](https://example.com) ###\n\n# Later heading",
    ),
    "Build results guide",
  );
  assert.equal(
    titleFromMessageMarkdown("A **Setext** heading\nwith continuation\n===\nMore"),
    "A Setext heading with continuation",
  );
  assert.equal(titleFromMessageMarkdown("###\n\n# Actual title"), "Actual title");
  assert.equal(
    titleFromMessageMarkdown("```md\n# Example, not a heading\n```\n\n# Actual heading"),
    "Actual heading",
  );
});

test("without a heading use the first readable line, strip Markdown and preserve literal punctuation", () => {
  assert.equal(
    titleFromMessageMarkdown(
      "\r\n---\r\n\r\n> - [x] **All**  tests\tpass for `snake_case` and [the API](docs/api.md).\r\nNext line.",
    ),
    "All tests pass for snake_case and the API.",
  );
  assert.equal(titleFromMessageMarkdown("First line\n\nSecond paragraph"), "First line");
  assert.equal(
    titleFromMessageMarkdown("Keep 2 * 3 and \\*literal\\* intact"),
    "Keep 2 * 3 and *literal* intact",
  );
  assert.equal(
    titleFromMessageMarkdown("[Reference][id]\n\n[id]: https://example.com"),
    "Reference",
  );
});

test("message document titles keep CJK, emoji and the full title for width-driven ellipsis", () => {
  assert.equal(titleFromMessageMarkdown("## **验证结果**\t🚀\n更多内容"), "验证结果 🚀");
  assert.equal(titleFromMessageMarkdown("中文首行。\n下一行。"), "中文首行。");
  const longTitle = "The full title stays available on hover ".repeat(12).trim();
  assert.equal(titleFromMessageMarkdown(`# ${longTitle}\nMore`), longTitle);
});

test("empty or unavailable message text falls back to its session title, then Message", () => {
  for (const source of ["", "  \n\t", "#\n\n---", "![ ](image.png)"]) {
    const title = titleFromMessageMarkdown(source);
    assert.equal(title, undefined);
    assert.equal(messageDocLabel(title, "Planning session"), "Planning session · message");
    assert.equal(messageDocLabel(title), "Message");
    assert.equal(messageDocLabel(title, " "), "Message");
  }
});

const session = (id: string, title: string): SessionMeta => ({
  id,
  title,
  cwd: "/",
  provider: "codex",
  status: "running",
});
const event = (
  sessionId: string,
  seq: number,
  text: string,
  messageId = `native-${seq}`,
): Envelope => ({
  session_id: sessionId,
  seq,
  kind: "update",
  update: { sessionUpdate: "agent_message_chunk", messageId, content: { type: "text", text } },
});
const tab = (sessionId: string | undefined, key: string): WorkPaneTab => {
  const id = `${sessionId}:${key}`;
  return {
    id: `reply:${id}`,
    surface: { kind: "doc", ...(sessionId ? { sessionId } : {}), itemId: `message:${id}` },
  };
};

test("message document labels resolve their exact originating messages, not the active session or raw ids", () => {
  const main = session("main", "Main session");
  const child = session("child:legacy", "Child session");
  const sessions = new Map([
    [main.id, main],
    [child.id, child],
  ]);
  const timeline = [event(main.id, 1, "## First"), event(main.id, 2, "Second line\nMore")];
  const childTimeline = [event(child.id, 1, "## Child result")];
  const timelines = new Map([
    [main.id, timeline],
    [child.id, childTimeline],
  ]);
  const tabs = [
    tab(main.id, "1"),
    tab(main.id, "2"),
    tab(child.id, "1"),
    tab(child.id, "lost"),
    tab(undefined, "lost"),
  ];
  const labels = messageDocTitles(
    [...tabs, { id: "file", surface: { kind: "doc", sessionId: main.id, itemId: "README.md" } }],
    timelines,
    sessions,
  );
  assert.deepEqual(
    [...labels.values()],
    ["First", "Second line", "Child result", "Child session · message", "Message"],
  );
  const doc = stageMessageDoc(childTimeline, child.id, `${child.id}:1`);
  assert.equal(doc?.title, "Child result");
  assert.equal(doc?.text, "## Child result");
  assert.equal(doc?.messageId, "native-1");
  assert.equal(stageMessageDoc(childTimeline, child.id, "main:1"), null);
  assert.equal(
    messageDocTitles([tabs[0]!], new Map(), sessions).get(tabs[0]!.id),
    "Main session · message",
  );
});

test("message document projections reuse unchanged rows and only changed labels invalidate the strip", () => {
  const id = "session";
  const tabs = [tab(id, "1"), tab(id, "2")];
  const sessions = new Map([[id, session(id, "Session")]]);
  const before = [event(id, 1, "## Heading"), event(id, 2, "First line")];
  const beforeTitles = messageDocTitles(tabs, new Map([[id, before]]), sessions);
  const firstDoc = stageMessageDoc(before, id, `${id}:1`);
  // A continuation of message 2 changes its body, but not the first line.
  const continued = [...before, event(id, 3, "\nBody grows", "native-2")];
  linkTimeline(continued, before);
  const continuedTitles = messageDocTitles(tabs, new Map([[id, continued]]), sessions);
  assert.equal(stageMessageDoc(continued, id, `${id}:1`), firstDoc);
  assert(sameMessageDocTitles(beforeTitles, continuedTitles));
  const withHeading = [...continued, event(id, 4, "\n\n## More specific title", "native-2")];
  linkTimeline(withHeading, continued);
  assert(
    !sameMessageDocTitles(
      continuedTitles,
      messageDocTitles(tabs, new Map([[id, withHeading]]), sessions),
    ),
  );
});
