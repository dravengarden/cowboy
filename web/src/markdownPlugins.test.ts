import { test } from "bun:test";
import { assert, assertEquals, assertStringIncludes } from "../../tools/test-assert.ts";
import { createElement } from "react";
import ReactMarkdown from "react-markdown";
import { renderToStaticMarkup } from "react-dom/server";
import { markdownRemarkPlugins } from "./markdownPlugins.ts";

function render(text: string, frontmatter: boolean, previewLinks = false): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, {
      remarkPlugins: markdownRemarkPlugins(frontmatter, previewLinks),
    }, text),
  );
}

test("chat prose keeps a reply wrapped in --- rules", () => {
  const html = render(
    "---\n\nHi Zee, Chengjun needs to approve #8168 first.\n\n---",
    false,
  );
  assertStringIncludes(html, "Chengjun needs to approve");
  assertStringIncludes(html, "<hr/>");
});

test("streamed HTTP destinations stay hidden until the actual link closes", () => {
  for (const target of [
    "https://example.test/wiki/Rust_(language)",
    'https://example.test/path "Link title"',
    "https://example.test/a 'Link title'",
  ]) {
    for (let length = 4; length <= target.length; length++) {
      const draft = `Earlier **unchanged**.\n\nRead [the \`file.ts\`](${target.slice(0, length)}`;
      assertEquals(render(draft, false, true), "<p>Earlier <strong>unchanged</strong>.</p>\n<p>Read the <code>file.ts</code></p>");
    }
    const finished = `Read [the \`file.ts\`](${target})`;
    assertEquals(render(finished, false, true), render(finished, false));
    assertStringIncludes(render(finished, false, true), "<a href=");
  }
});

test("other Markdown and settled unfinished source preserve their ordinary rendering", () => {
  for (const source of [
    "Plain [label](history",
    "An unmatched [bracket",
    "Escaped \\[label](https://example.test/unfinished",
    "![alt](https://example.test/unfinished",
    "`[label](https://example.test/unfinished`",
    "$[label](https://example.test/unfinished$",
    "```mermaid\ngraph TD\n  A[\"[label](https://example.test/unfinished",
    "[label](https://example.test/unfinished then ordinary prose",
    "[label](https://example.test/unfinished) and more",
  ]) {
    assertEquals(render(source, false, true), render(source, false));
  }
  const interrupted = "[label](https://example.test/unfinished";
  assertStringIncludes(render(interrupted, false), "https://example.test/unfinished");
  assertEquals(render(interrupted, false, true), "<p>label</p>");
  assertEquals(render(interrupted, true, true), render(interrupted, true));
});

test("a provisional link can follow preserved inline formatting in a container", () => {
  assertEquals(render("> [**Label**](https://example.test/", false, true),
    "<blockquote>\n<p><strong>Label</strong></p>\n</blockquote>");
  assertEquals(render("- [Label](https://example.test/", false, true), "<ul>\n<li>Label</li>\n</ul>");
});

test("a Markdown document hides its leading front matter", () => {
  const html = render("---\nname: skill\n---\n\n# Title", true);
  assertStringIncludes(html, "Title");
  assert(!html.includes("name: skill"));
});
