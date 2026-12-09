import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";

const mermaidSource = await readFile(
  new URL("./MermaidDiagram.tsx", import.meta.url), "utf8",
);
const markdownSource = await readFile(
  new URL("./MarkdownImpl.tsx", import.meta.url), "utf8",
);
const richFenceSource = await readFile(
  new URL("./richFence.tsx", import.meta.url), "utf8",
);
const lightboxSource = await readFile(
  new URL("../../components/app-shell/image-lightbox.tsx", import.meta.url), "utf8",
);
const gestureSource = await readFile(
  new URL(
    "../../components/app-shell/image-lightbox-gestures.ts",
    import.meta.url,
  ), "utf8",
);

test("Mermaid lightbox preserves HTML labels as inline SVG", () => {
  assert(mermaidSource.includes('document.createElement("template")'));
  assertEquals(mermaidSource.includes("new DOMParser"), false);
  assertEquals(mermaidSource.includes("data:image/svg+xml"), false);
  assert(mermaidSource.includes('kind: "inline-svg"'));
  assert(lightboxSource.includes('current.kind === "inline-svg"'));
  assert(
    lightboxSource.includes(
      "dangerouslySetInnerHTML={{ __html: current.markup }}",
    ),
  );
  assert(gestureSource.includes("HTMLImageElement | SVGSVGElement"));
});

test("a zoomed diagram survives the lightbox's centring flex row", () => {
  // Zooming bakes the settled scale into the element's own width/height. An
  // inline SVG is not replaced content, so its automatic flex minimum is zero
  // and the centred item shrinks straight back to the viewport — the zoom
  // visibly springing back the moment it settled. Both media keep flexShrink
  // off; fit sizing still comes from max-width / max-height.
  assert(
    gestureSource.includes(
      "img.style.width = `${box.imageWidth * tf.current.scale}px`",
    ),
  );
  const svgBlock = lightboxSource.slice(
    lightboxSource.indexOf('"& > svg": {'),
    lightboxSource.indexOf("dangerouslySetInnerHTML={{ __html: current.markup }}"),
  );
  assert(svgBlock.includes("flexShrink: 0"));
  assert(svgBlock.includes('maxWidth: "100%"'));
  const imgBlock = lightboxSource.slice(
    lightboxSource.indexOf("<img"),
    lightboxSource.indexOf("One bottom dock holds every control"),
  );
  assert(imgBlock.includes("flexShrink: 0"));
});

test("dark diagrams are legible inline and enlarged", () => {
  // Mermaid's stock dark palette is near-black on near-black. The overrides
  // lift node fills, borders, edges, and label text off the surface, and the
  // in-page figure gets the same plate the lightbox gives a self-themed image.
  assert(mermaidSource.includes('theme: "base"'));
  assert(mermaidSource.includes("themeVariables: diagramThemeVariables(theme)"));
  assert(mermaidSource.includes("configuredTheme !== theme.id"));
  assert(mermaidSource.includes("renderTail.then"));
  for (
    const key of [
      "mainBkg",
      "nodeBorder",
      "nodeTextColor",
      "lineColor",
      "clusterBkg",
      "clusterBorder",
      "edgeLabelBackground",
    ]
  ) {
    assert(
      mermaidSource.includes(`${key}:`),
      `dark theme variable ${key} is missing`,
    );
  }
  assert(mermaidSource.includes('bgcolor: "var(--cb-surface-inset)"'));
  // The prepared markup carries its own inline background so the in-page copy
  // sits on the page surface. An inline style beats the lightbox's class rule,
  // so the plate is written onto the element — otherwise a light diagram keeps
  // a transparent background and its dark strokes vanish on the backdrop.
  assert(mermaidSource.includes('root.style.backgroundColor = "transparent"'));
  assert(lightboxSource.includes("svg.style.backgroundColor = plateBg"));
  // A self-themed figure is never inverted — the palette above is already
  // mode-correct, so a second correction would flip it back to light.
  assert(lightboxSource.includes("const invertPlate = plate && !selfThemed && isDarkMode"));
});

test("Mermaid failures return to the ordinary Markdown code renderer", () => {
  assert(mermaidSource.includes("data-mermaid-source-fallback"));
  assert(markdownSource.includes("return richFence(lang, text, pending, block);"));
  assert(
    richFenceSource.includes(
      "<MermaidDiagram source={source} pending={pending} fallback={block} />",
    ),
  );
});

test("a failed Mermaid render does not leak its error art onto the page", () => {
  // Without suppressErrorRendering Mermaid renders its bomb "Syntax error in
  // text" diagram into a temp node under <body> before rejecting, so it shows
  // up below the app next to the Markdown source fallback.
  assert(mermaidSource.includes("suppressErrorRendering: true"));
  assert(mermaidSource.includes("document.getElementById(`d${id}`)?.remove()"));
});

test("[PERF-CI-13] a streaming Mermaid fence is not laid out until it closes", () => {
  // Every chunk of a half-written diagram is a different graph. Rendering it
  // live remounted the figure per chunk: spinner, a new layout, or a parse
  // failure, in a loop. The open fence streams as code instead, in the same
  // component that later draws it, so nothing is remounted when it closes.
  assertEquals(markdownSource.includes("key={`mermaid:"), false);
  assert(mermaidSource.includes("if (pending) return undefined;"));
  assert(mermaidSource.includes("[reactId, source, theme, pending]"));
  // A changed source keeps the drawn figure until the next one is ready, and
  // the source block stands in for the spinner while the first one is drawn.
  assertEquals(mermaidSource.includes("setSvg(undefined)"), false);
  assert(mermaidSource.includes("if (!failed && !fallback)"));
});
