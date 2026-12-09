import { parser, GFM } from "@lezer/markdown";
import type { DocumentDefinition } from "./blockSegmenter";

/** Link definitions are injected into each renderer. Footnote refs point to
 * the one canonical full-width definition row, rather than generating an
 * independent footnote list (and duplicate DOM IDs) per Markdown block. */
export function markdownWithDefinitions(
  markdown: string,
  definitions: readonly DocumentDefinition[],
): string {
  if (!definitions.length) return markdown;
  const notes = new Map(
    definitions.filter((d) => d.footnote).map((d) => [d.footnote!.toLowerCase(), d.index]),
  );
  const protectedRanges: [number, number][] = [];
  if (notes.size) {
    const cursor = parser.configure(GFM).parse(markdown).cursor();
    do {
      if (
        ["InlineCode", "FencedCode", "CodeBlock", "LinkReference", "HTMLBlock"].includes(
          cursor.name,
        )
      )
        protectedRanges.push([cursor.from, cursor.to]);
    } while (cursor.next());
  }
  const source = notes.size
    ? markdown.replace(
        /(?<!\\)\[\^([^\]\n]+)\]/g,
        (match: string, label: string, offset: number) => {
          const index = notes.get(label.toLowerCase());
          if (index === undefined || protectedRanges.some(([a, b]) => a <= offset && offset < b))
            return match;
          // Escape the label rather than introducing author-controlled link syntax.
          return `[^${label.replace(/[\\[\]]/g, "\\$&")}](#doc-footnote-${index})`;
        },
      )
    : markdown;
  const links = definitions.filter((d) => !d.footnote).map((d) => d.markdown);
  // Prepend hidden link definitions so an unclosed fence in the block
  // cannot absorb them as new visible code at its end.
  return links.length ? `${links.join("\n\n")}\n\n${source}` : source;
}

export interface VerificationAnchor {
  kind: "test" | "story" | "check" | "manual";
  identity: string;
  path?: string;
}

export function verificationAnchors(markdown: string): VerificationAnchor[] {
  return [
    ...markdown.matchAll(
      /(?:^|\n)\s*(?:[-*+]\s+)?Verified-by:\s*`?(test|story|check|manual):([^`\r\n]+)`?/g,
    ),
  ].map((match) => {
    const kind = match[1] as VerificationAnchor["kind"];
    const identity = match[2]!.trim();
    const hint = identity.split("::")[0]!;
    const path =
      kind === "check"
        ? "justfile"
        : kind === "story" || (kind === "test" && /[/.]/.test(hint))
          ? hint
          : undefined;
    return { kind, identity, ...(path ? { path } : {}) };
  });
}
