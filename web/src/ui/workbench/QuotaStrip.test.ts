import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { statusImeBadge } from "../../desktop/DesktopStatusLine";
import { QuotaStrip } from "./QuotaStrip";

test("compact quota renders short windows but retains the full identity and reset in its tooltip", () => {
  const html = renderToStaticMarkup(
    createElement(QuotaStrip, {
      density: "compact",
      accounts: [
        {
          id: "pika",
          accountName: "Pika",
          tooltipName: "OpenAI · Pika",
          groups: [
            {
              label: "",
              windows: [
                { windowLabel: "Weekly", remaining: 94, resetIn: "1h" },
                { windowLabel: "5h", remaining: 80 },
              ],
            },
          ],
        },
      ],
    }),
  );
  assert.match(html, />W<\/span>/);
  assert.match(html, />5h<\/span>/);
  assert.match(html, /title="OpenAI · Pika\s+weekly: 94% left · resets in 1h\s+5h: 80% left"/);
  assert.doesNotMatch(html, />Weekly<\/span>/);
});

test("ordinary IME phases never provide a leading status badge", () => {
  assert.equal(statusImeBadge({ phase: "idle", autoInserted: false }), null);
  assert.equal(statusImeBadge({ phase: "composing", autoInserted: false }), null);
  assert.equal(statusImeBadge({ phase: "committed", autoInserted: false }), null);
  assert.equal(statusImeBadge({ phase: "composing", autoInserted: true })?.label, "IME → INSERT");
});
