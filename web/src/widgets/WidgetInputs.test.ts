import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ButtonNode,
  FileNode,
  LinkNode,
  WidgetOpenRefContext,
  widgetOpenAction,
} from "./WidgetInputs";
import type { ParsedNode, Ref, WorkspaceOpenRef } from "./widgetDocument";

const doc: WorkspaceOpenRef = { kind: "pinned_doc", doc_id: "doc-k9m2p4vt" };
const file: WorkspaceOpenRef = { kind: "file", path: "src/reader.ts", line: 17 };
const button = (to: Ref, disabled = false): Extract<ParsedNode, { type: "button" }> => ({
  type: "button",
  id: "open",
  label: "Open review",
  action: { kind: "open", to },
  disabled,
});
const link = (to: Ref): Extract<ParsedNode, { type: "link" }> => ({
  type: "link",
  label: "Review target",
  to,
});
const fileNode: Extract<ParsedNode, { type: "file" }> = {
  type: "file",
  path: "src/reader.ts",
  line: 17,
  summary: "Reader",
};
const noop = () => {};

function enabled(html: string): boolean {
  const control = /<button[^>]*data-widget-button="open"[^>]*>/.exec(html)?.[0];
  assert(control, "missing open button");
  return !/\bdisabled(?:=|\s|>)/.test(control);
}

test("workspace ref controls are locally actionable only when the host supplied a reader opener", () => {
  for (const to of [doc, file]) {
    assert.equal(
      enabled(renderToStaticMarkup(createElement(ButtonNode, { node: button(to) }))),
      false,
    );
    assert.equal(
      enabled(
        renderToStaticMarkup(createElement(ButtonNode, { node: button(to), onOpenRef: noop })),
      ),
      true,
    );
    const withContext = renderToStaticMarkup(
      createElement(
        WidgetOpenRefContext.Provider,
        { value: noop },
        createElement(ButtonNode, { node: button(to) }),
      ),
    );
    assert.equal(enabled(withContext), true);
    assert.equal(
      enabled(
        renderToStaticMarkup(
          createElement(ButtonNode, { node: button(to, true), onOpenRef: noop }),
        ),
      ),
      false,
    );
  }
});

test("the same local open action passes through the original file/line or pinned doc ref, never a prompt", () => {
  const opened: WorkspaceOpenRef[] = [];
  for (const to of [doc, file, { kind: "file", path: "plan.md" } as const]) {
    assert.equal(widgetOpenAction(to), undefined);
    const action = widgetOpenAction(to, (ref) => opened.push(ref));
    assert(action);
    assert.equal(opened.includes(to), false, "render-time resolution must not open");
    action();
    assert.equal(opened.at(-1), to);
  }
  assert.deepEqual(opened, [doc, file, { kind: "file", path: "plan.md" }]);
  for (const rejected of [
    { kind: "file", path: "../outside.md" },
    { kind: "file", path: "file:///tmp/plan.md" },
    { kind: "file", path: "plan.md", line: -1 },
    { kind: "pinned_doc", doc_id: "" },
    { kind: "session", session_id: "s" },
  ] as Ref[])
    assert.equal(
      widgetOpenAction(rejected, (ref) => opened.push(ref)),
      undefined,
    );
  assert.equal(opened.length, 3);
});

test("file/link leaf controls retain readable fallback and share the local opener", () => {
  for (const to of [doc, file]) {
    const inert = renderToStaticMarkup(createElement(LinkNode, { node: link(to) }));
    assert.match(inert, /Review target/);
    assert.doesNotMatch(inert, /<button|<a href=/);
    const live = renderToStaticMarkup(
      createElement(
        WidgetOpenRefContext.Provider,
        { value: noop },
        createElement(LinkNode, { node: link(to) }),
      ),
    );
    assert.match(live, /<button/);
  }
  for (const onOpenRef of [undefined, noop]) {
    const html = renderToStaticMarkup(
      createElement(FileNode, { node: fileNode, ...(onOpenRef ? { onOpenRef } : {}) }),
    );
    assert.match(html, /src\/reader.ts/);
    assert.match(html, /:17/);
    assert.match(html, /Reader/);
    assert.equal(html.includes("<button"), Boolean(onOpenRef));
  }
  const outOfWorkspace = renderToStaticMarkup(
    createElement(FileNode, { node: { ...fileNode, path: "/outside.md" }, onOpenRef: noop }),
  );
  assert.match(outOfWorkspace, /outside.md/);
  assert.doesNotMatch(outOfWorkspace, /<button/);
});

test("URL behavior is unchanged: only valid HTTPS links open, never via the workspace handler", () => {
  const handler = () => {
    throw new Error("URL went to workspace handler");
  };
  const https: Ref = { kind: "url", url: "https://example.com/review" };
  assert(widgetOpenAction(https, handler));
  assert.equal(
    enabled(renderToStaticMarkup(createElement(ButtonNode, { node: button(https) }))),
    true,
  );
  assert.match(
    renderToStaticMarkup(createElement(LinkNode, { node: link(https), onOpenRef: handler })),
    /href="https:\/\/example.com\/review"/,
  );
  for (const url of ["http://example.com", "javascript:alert(1)", "file:///tmp/x", "https:"]) {
    const to: Ref = { kind: "url", url };
    assert.equal(widgetOpenAction(to, handler), undefined);
    assert.equal(
      enabled(
        renderToStaticMarkup(createElement(ButtonNode, { node: button(to), onOpenRef: handler })),
      ),
      false,
    );
    assert.doesNotMatch(
      renderToStaticMarkup(createElement(LinkNode, { node: link(to), onOpenRef: handler })),
      /<button|<a href=/,
    );
  }
});
