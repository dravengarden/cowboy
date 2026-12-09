import { test } from "bun:test";
import { assert, assertEquals } from "../../../tools/test-assert.ts";
import { approval, comparison, statusTable } from "../../../contracts/widget-v1.examples.ts";
import { parseWidgetSource, parseWidgetValue } from "./widgetDocument";

test("the contract examples parse", () => {
  for (const document of [statusTable, comparison, approval]) {
    const result = parseWidgetSource(JSON.stringify(document));
    assert(result.ok, result.ok ? "" : result.error);
  }
});

test("an unknown node type becomes an unsupported node with its fallback", () => {
  const result = parseWidgetSource(
    JSON.stringify({
      schema: "cowboy.widget/1",
      title: "Future",
      root: {
        type: "stack",
        children: [{ type: "chart", fallback: "a chart" }, { type: "divider" }],
      },
    }),
  );
  assert(result.ok);
  if (!result.ok || result.document.root.type !== "stack") throw new Error("unexpected");
  assertEquals(result.document.root.children[0], {
    type: "unsupported",
    original: "chart",
    fallback: "a chart",
  });
});

test("shape and bound violations reject the document", () => {
  const base = { schema: "cowboy.widget/1", title: "T" };
  const cases: [string, unknown][] = [
    ["wrong schema", { ...base, schema: "cowboy.widget/2", root: { type: "divider" } }],
    ["ragged table", { ...base, root: { type: "table", columns: ["a", "b"], rows: [["1"]] } }],
    ["multi-line title", { ...base, title: "a\nb", root: { type: "divider" } }],
    [
      "duplicate id",
      {
        ...base,
        root: {
          type: "stack",
          children: [
            { type: "divider", id: "x" },
            { type: "divider", id: "x" },
          ],
        },
      },
    ],
    [
      "prose option value",
      {
        ...base,
        root: { type: "choice", id: "c", label: "Q", options: [{ value: "rm -rf", label: "A" }] },
      },
    ],
    ["progress out of range", { ...base, root: { type: "progress", value: 2 } }],
    [
      "card action not a button",
      { ...base, root: { type: "card", children: [], actions: [{ type: "divider" }] } },
    ],
  ];
  for (const [name, document] of cases) {
    const result = parseWidgetSource(JSON.stringify(document));
    assert(!result.ok, `accepted: ${name}`);
  }
  const duplicateKey = parseWidgetSource(
    '{"schema":"cowboy.widget/1","title":"a","title":"b","root":{"type":"divider"}}',
  );
  assert(!duplicateKey.ok, "duplicate keys accepted");
  assert(!parseWidgetSource("{not json").ok);
});

test("the aggregate cell budget is enforced across tables", () => {
  const table = {
    type: "table",
    columns: Array.from({ length: 12 }, (_, i) => `c${i}`),
    rows: Array.from({ length: 200 }, () => Array.from({ length: 12 }, () => 1)),
  };
  const result = parseWidgetSource(
    JSON.stringify({
      schema: "cowboy.widget/1",
      title: "T",
      root: { type: "stack", children: [table] },
    }),
  );
  assert(!result.ok, "2,400 cells accepted");
});

test("a button's action fields are checked before any renderer reads them", () => {
  for (const action of [
    { kind: "open" },
    { kind: "open", to: { kind: "url" } },
    { kind: "copy" },
  ]) {
    const parsed = parseWidgetValue({
      schema: "cowboy.widget/1",
      title: "x",
      root: { type: "button", id: "b", label: "Go", action },
    });
    assert(!parsed.ok, JSON.stringify(action));
  }
});

test("reader accepts pinned document and workspace file open refs in links, buttons and card actions", () => {
  const base = { schema: "cowboy.widget/1", title: "Review" };
  for (const to of [
    { kind: "pinned_doc", doc_id: "doc-k9m2p4vt" },
    { kind: "file", path: "specs/reader.md" },
    { kind: "file", path: "src/view.ts", line: 17 },
    { kind: "url", url: "https://example.com/reader" },
  ]) {
    const button = { type: "button", id: "open", label: "Review", action: { kind: "open", to } };
    const link = { type: "link", label: "Review", to };
    for (const root of [button, link, { type: "card", children: [link], actions: [button] }]) {
      const parsed = parseWidgetValue({ ...base, root });
      assert(parsed.ok, parsed.ok ? "" : parsed.error);
      assertEquals(parsed.document.root, root);
    }
  }
  for (const to of [
    { kind: "session", session_id: "s" },
    { kind: "document", document_id: "d" },
    { kind: "call", call_id: "c" },
    { kind: "artifact", url: "/api/artifacts/picture.png" },
  ])
    assert(parseWidgetValue({ ...base, root: { type: "link", label: "Existing v1 ref", to } }).ok);
});

test("malformed local refs reject both link and open action before a host can receive them", () => {
  const base = { schema: "cowboy.widget/1", title: "Review" };
  for (const to of [
    null,
    { kind: "pinned_doc" },
    { kind: "pinned_doc", doc_id: "" },
    { kind: "pinned_doc", doc_id: 1 },
    { kind: "pinned_doc", doc_id: "bad/id" },
    { kind: "pinned_doc", doc_id: "x".repeat(65) },
    { kind: "file" },
    { kind: "file", path: "" },
    { kind: "file", path: 17 },
    { kind: "file", path: "/outside.md" },
    { kind: "file", path: "../outside.md" },
    { kind: "file", path: "file:///workspace/plan.md" },
    { kind: "file", path: "bad\npath.md" },
    { kind: "file", path: "x".repeat(1025) },
    { kind: "file", path: "plan.md", line: 0 },
    { kind: "file", path: "plan.md", line: 1.5 },
    { kind: "file", path: "plan.md", line: "2" },
    { kind: "file", path: "plan.md", line: Number.MAX_SAFE_INTEGER + 1 },
    { kind: "url", url: null },
    { kind: "unknown" },
  ]) {
    for (const root of [
      { type: "link", label: "Review", to },
      { type: "button", id: "open", label: "Review", action: { kind: "open", to } },
    ])
      assert(!parseWidgetValue({ ...base, root }).ok, JSON.stringify(root));
  }
});

test("file chips preserve optional positive line numbers", () => {
  const base = { schema: "cowboy.widget/1", title: "Review" };
  for (const root of [
    { type: "file", path: "plan.md" },
    { type: "file", path: "src/code.rs", line: 5 },
  ])
    assert(parseWidgetValue({ ...base, root }).ok);
  for (const line of [-1, 0, "2", 1.5, null])
    assert(!parseWidgetValue({ ...base, root: { type: "file", path: "plan.md", line } }).ok);
});

test("retired executable widgets parse as their inert fallback", () => {
  for (const type of ["app", "dom_app", "mcp_app", "html_app"]) {
    const root = { type, id: "old", fallback: "Last report", code: "legacy" };
    const parsed = parseWidgetValue({ schema: "cowboy.widget/1", title: "History", root });
    assert(parsed.ok);
    assertEquals(parsed.document.root, {
      type: "unsupported",
      original: type,
      id: "old",
      fallback: "Last report",
    });
  }
});
