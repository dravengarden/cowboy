import { test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { assert, assertEquals } from "../../tools/test-assert.ts";
import { BrowserProductTheme } from "./browserProductTheme";
import { NotificationSettingsContent } from "./NotificationSettings";
import {
  getSystemNotificationPreferences,
  updateSystemNotificationPreferences,
} from "./systemNotifications";

function renderSettings(embedded: boolean): string {
  return renderToStaticMarkup(
    createElement(
      BrowserProductTheme,
      null,
      createElement(NotificationSettingsContent, { embedded }),
    ),
  );
}

test("fresh browser Settings offers in-app alerts without push onboarding", () => {
  const previous = getSystemNotificationPreferences();
  try {
    updateSystemNotificationPreferences({ enabled: false });
    for (const embedded of [false, true]) {
      const html = renderSettings(embedded);
      assertEquals((html.match(/type="checkbox"/g) ?? []).length, 2);
      assert(html.includes('aria-label="In-app sound"'));
      assert(html.includes('aria-label="In-app vibration"'));
      assert(!html.includes("Enable notifications"));
      assert(!html.includes("Legacy browser notifications"));
      assert(!html.includes("Install Cowboy to the Home Screen"));
    }
  } finally {
    updateSystemNotificationPreferences(previous);
  }
});

test("previously enrolled installations keep privacy and category settings and can only remove enrollment", () => {
  const previous = getSystemNotificationPreferences();
  try {
    updateSystemNotificationPreferences({ enabled: true });
    for (const embedded of [false, true]) {
      const html = renderSettings(embedded);
      assert(html.includes("Legacy browser notifications"));
      assert(html.includes("Remove browser subscription"));
      assert(html.includes('aria-label="Show session names"'));
      assert(html.includes('aria-label="Needs your input"'));
      assert(html.includes('aria-label="Failures"'));
      assert(html.includes('aria-label="Tasks finished"'));
      assert(!html.includes("Enable notifications"));
      assert(!html.includes("Turn on"));
    }
  } finally {
    updateSystemNotificationPreferences(previous);
  }
});
