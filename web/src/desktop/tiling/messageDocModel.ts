import type { SyntaxNode } from "@lezer/common";
import { GFM, parser } from "@lezer/markdown";
import { derive, type RenderItem } from "../../derive";
import type { Envelope, SessionMeta } from "../../protocol";
import type { WorkPaneTab } from "../stage/tilingStore";

const markdownParser = parser.configure(GFM);
const MARKDOWN_SYNTAX = new Set([
  "HeaderMark",
  "ListMark",
  "QuoteMark",
  "TaskMarker",
  "EmphasisMark",
  "StrikethroughMark",
  "CodeMark",
  "CodeInfo",
  "LinkMark",
  "LinkLabel",
  "LinkTitle",
  "LinkReference",
  "HorizontalRule",
  "TableDelimiter",
  "HTMLTag",
  "HTMLBlock",
  "Comment",
  "CommentBlock",
]);

/** Keep literal text, not the Markdown delimiters or a link's destination.
 * Using the parser's ranges preserves punctuation inside prose/code (such
 * as snake_case) and distinguishes headings from fenced examples. */
function plainMarkdown(source: string, node: SyntaxNode): string {
  const parts: string[] = [];
  let from = node.from;
  node.cursor().iterate((child) => {
    const linkDestination =
      child.name === "URL" && ["Link", "Image"].includes(child.node.parent?.name ?? "");
    if (!MARKDOWN_SYNTAX.has(child.name) && !linkDestination && child.name !== "Escape") return;
    parts.push(source.slice(from, child.from));
    from = child.name === "Escape" ? child.from + 1 : child.to;
    return false;
  });
  parts.push(source.slice(from, node.to));
  return parts.join("");
}

const collapseWhitespace = (text: string) => text.replace(/\s+/g, " ").trim();

/** Full, untruncated label: the tab strip owns visual ellipsis and the hint.
 * Prefer the first meaningful Markdown heading, even after introductory prose. */
export function titleFromMessageMarkdown(source: string): string | undefined {
  if (!source.trim()) return undefined;
  const tree = markdownParser.parse(source);
  const cursor = tree.cursor();
  do {
    if (!/^(ATX|Setext)Heading[1-6]$/.test(cursor.name)) continue;
    const heading = collapseWhitespace(plainMarkdown(source, cursor.node));
    if (heading) return heading;
  } while (cursor.next());
  for (const line of plainMarkdown(source, tree.topNode).split(/\r?\n/)) {
    const text = collapseWhitespace(line);
    if (text) return text;
  }
  return undefined;
}

type Message = Extract<RenderItem, { kind: "message" }>;
interface StageMessageDoc {
  text: string;
  messageId: string | undefined;
  title: string | undefined;
}

const byMessage = new WeakMap<Message, StageMessageDoc>();
const byTimeline = new WeakMap<Envelope[], Map<string, StageMessageDoc | null>>();

/** The body and label resolve the same originating message in an already
 * retained timeline. Cache only looked-up messages; unchanged rows retain
 * their projections across streaming updates without reparsing Markdown. */
export function stageMessageDoc(
  timeline: Envelope[] | undefined,
  sessionId: string,
  messageId: string,
): StageMessageDoc | null {
  const prefix = `${sessionId}:`;
  if (!timeline || !messageId.startsWith(prefix)) return null;
  const key = messageId.slice(prefix.length);
  let docs = byTimeline.get(timeline);
  if (!docs) {
    docs = new Map();
    byTimeline.set(timeline, docs);
  }
  const cached = docs.get(key);
  if (cached !== undefined) return cached;
  const item = derive(timeline).find((row) => row.kind === "message" && row.key === key);
  let doc: StageMessageDoc | null = null;
  if (item?.kind === "message") {
    doc = byMessage.get(item) ?? null;
    if (!doc) {
      const text = item.chunks
        .flatMap((chunk) => (chunk.type === "text" ? [chunk.text] : []))
        .join("");
      doc = { text, messageId: item.messageId, title: titleFromMessageMarkdown(text) };
      byMessage.set(item, doc);
    }
  }
  docs.set(key, doc);
  return doc;
}

export function messageDocLabel(title: string | undefined, sessionTitle?: string): string {
  if (title) return title;
  const session = sessionTitle?.trim();
  return session ? `${session} · message` : "Message";
}

export function isMessageDocTab({ surface }: WorkPaneTab): boolean {
  return surface.kind === "doc" && surface.itemId.startsWith("message:");
}

const EMPTY_TITLES: ReadonlyMap<string, string> = new Map();

export function messageDocTitles(
  tabs: readonly WorkPaneTab[],
  timelines: ReadonlyMap<string, Envelope[]>,
  sessions: ReadonlyMap<string, SessionMeta>,
): ReadonlyMap<string, string> {
  if (!tabs.length) return EMPTY_TITLES;
  const titles = new Map<string, string>();
  for (const { id, surface } of tabs) {
    if (surface.kind !== "doc" || !surface.itemId.startsWith("message:")) continue;
    const sessionId = surface.sessionId;
    const doc = sessionId
      ? stageMessageDoc(
          timelines.get(sessionId),
          sessionId,
          surface.itemId.slice("message:".length),
        )
      : null;
    titles.set(
      id,
      messageDocLabel(doc?.title, sessionId ? sessions.get(sessionId)?.title : undefined),
    );
  }
  return titles;
}

export function sameMessageDocTitles(
  a: ReadonlyMap<string, string>,
  b: ReadonlyMap<string, string>,
): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [id, title] of a) if (b.get(id) !== title) return false;
  return true;
}
