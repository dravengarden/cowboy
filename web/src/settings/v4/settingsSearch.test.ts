import { test } from "bun:test";
import assert from "node:assert/strict";
import { matchingSettingsSections, nextSettingsMatch } from "./settingsSearch";
import { settingsV4Section, SETTINGS_V4_SECTIONS } from "../../desktop/controlCenterTabs";

test("desktop v4 retains legacy deep links without changing the mobile identifiers", () => {
  assert.equal(SETTINGS_V4_SECTIONS.length, 8);
  assert.equal(settingsV4Section("settings", "agent"), 0);
  assert.equal(settingsV4Section("settings", "code"), 1);
  assert.equal(settingsV4Section("providers", "agent"), 4);
  assert.equal(settingsV4Section("logs", "agent"), 6);
  assert.equal(settingsV4Section("account", "agent"), 7);
});
test("search across sections is case insensitive, supports multiple words and wraps", () => {
  assert.deepEqual(matchingSettingsSections("CODE"), [0, 1]);
  assert.deepEqual(matchingSettingsSections("review routing"), [3]);
  assert.deepEqual(matchingSettingsSections("nonexistent"), []);
  assert.equal(nextSettingsMatch([0, 1], 1, 1), 0);
  assert.equal(nextSettingsMatch([0, 1], 0, -1), 1);
});
