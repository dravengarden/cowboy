import { test } from "bun:test";
import { assert, assertEquals } from "../../../tools/test-assert.ts";
import vectors from "../../../contracts/widget-html-vectors.json" with { type: "json" };
import { parseWidgetValue } from "./widgetDocument";

type Vector = { name: string; document: unknown; rust: string; web: "valid" | "invalid" };

test("the shared html_app vectors hold on the Web validator", () => {
  for (const vector of vectors.documents as Vector[]) {
    const result = parseWidgetValue(vector.document);
    if (vector.web === "valid") {
      assert(result.ok, `${vector.name}: ${result.ok ? "" : result.error}`);
      continue;
    }
    assert(!result.ok, `${vector.name} should be refused`);
    if (!result.ok) {
      // Both validators address the same field.
      assert(
        result.error.startsWith(`${vector.rust}: `),
        `${vector.name}: ${result.error} (Controller: ${vector.rust})`,
      );
    }
  }
});

test("an html_app parses as its own node, not an unsupported one", () => {
  const stored = (vectors.documents as Vector[]).find((vector) => vector.name === "stored form");
  const result = parseWidgetValue(stored?.document);
  assert(result.ok);
  if (result.ok) assertEquals(result.document.root.type, "html_app");
});
