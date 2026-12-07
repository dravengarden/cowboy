import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserProductTheme } from "../../browserProductTheme";
import { FollowBar } from "./DesktopConversationReader";
import { resolveDockDensity } from "./DockOverflowPopover";

test("all dock shortcuts remain rendered at every density", () => {
  for (const width of [640, 480, 200]) {
    const html = renderToStaticMarkup(
      createElement(
        BrowserProductTheme,
        null,
        createElement(FollowBar, {
          densityOverride: resolveDockDensity(width, 10.4),
          following: true,
          newCount: 0,
          onClick: () => {},
          cursor: null,
          messages: [],
          onMessageAction: () => {},
          onClearCursor: () => {},
          onJump: () => {},
          projection: "history",
          onToggleProjection: () => {},
        }),
      ),
    );
    assert.equal((html.match(/<button\b/g) ?? []).length, 12);
    assert.equal((html.match(/<kbd\b/g) ?? []).length, 12);
    assert.match(html, /Branches &amp; lineage \(T\)/);
    assert.doesNotMatch(html, /data-dock-overflow-trigger/);
  }
});
