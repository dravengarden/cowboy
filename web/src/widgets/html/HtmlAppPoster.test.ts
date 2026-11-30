import { test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import { assert, assertEquals } from "../../../../tools/test-assert.ts";
import { parseWidgetValue } from "../widgetDocument";
import WidgetView from "../WidgetView";
import { posterFor, sizeLabel } from "./HtmlAppPoster";

const sha = "a".repeat(64);
const stored = {
  schema: "cowboy.widget/1",
  title: "Checkout",
  root: {
    type: "html_app",
    id: "proto",
    title: "Checkout flow",
    fallback: "A three-step checkout prototype.",
    html: { sha256: sha, bytes: 12_800, version: 4 },
    design: {
      provider: "meta-ux-design@1.0.0",
      pack: "cowboy-app",
      version: "0.3.2",
      digest: `sha256:${"d".repeat(64)}`,
    },
  },
};

function render(document: unknown, verified: boolean, mode: "light" | "dark" = "light"): string {
  const parsed = parseWidgetValue(document);
  if (!parsed.ok) throw new Error(parsed.error);
  return renderToStaticMarkup(
    createElement(
      ThemeProvider,
      { theme: createTheme({ palette: { mode } }) },
      createElement(WidgetView, { document: parsed.document, verified }),
    ),
  );
}

test("a published version shows its poster card and fallback, never the document", () => {
  const html = render(stored, true);
  assert(html.includes('data-widget-html=""'));
  assert(html.includes("Checkout flow"));
  assert(html.includes("v4 · 12.5 KB"));
  assert(html.includes("cowboy-app 0.3.2"), "the pack badge");
  assert(html.includes("A three-step checkout prototype."));
  assert(html.includes('data-widget-html-poster="glyph"'), "no poster: the neutral glyph");
  assert(!html.includes("<iframe"), "nothing runs in step 2");
});

test("an unpublished html_app shows only its fallback", () => {
  const html = render(stored, false);
  assert(!html.includes("data-widget-html="));
  assert(html.includes("data-widget-app-fallback"));
  assert(html.includes("A three-step checkout prototype."));
  const written = {
    ...stored,
    root: {
      ...stored.root,
      html: undefined,
      source: { staged: `stg-${"0".repeat(32)}`, sha256: "a".repeat(64) },
    },
  };
  assert(render(written, true).includes("data-widget-app-fallback"), "a write form never posters");
});

test("posters follow the scheme; a single one is dimmed in dark mode", () => {
  const light = { kind: "artifact", url: `/api/artifacts/${"b".repeat(64)}.png` } as const;
  const dark = { kind: "artifact", url: `/api/artifacts/${"c".repeat(64)}.png` } as const;
  assertEquals(posterFor(light, "light"), { src: light, dimmed: false });
  assertEquals(posterFor(light, "dark"), { src: light, dimmed: true });
  assertEquals(posterFor({ light, dark }, "dark"), { src: dark, dimmed: false });
  assertEquals(posterFor(undefined, "dark"), null);
  const pictured = { ...stored, root: { ...stored.root, poster: { light, dark } } };
  assert(render(pictured, true, "dark").includes('data-widget-html-poster="image"'));
  assertEquals(sizeLabel(900), "900 B");
});
