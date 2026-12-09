import { test } from "bun:test";
import { nativeReleaseChannelsFor } from "./native-release-channels.ts";
import { openNativeReleaseUrl } from "./native-release-update.tsx";

function assertEqual(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
  }
}

const testflight = {
  kind: "testflight" as const,
  url: "https://testflight.apple.com/v1/app/6844318823",
};
const appStore = { kind: "app_store" as const, url: "https://apps.apple.com/app/id0" };

test("store channels serve the iOS shell only, unless declared otherwise", () => {
  assertEqual(nativeReleaseChannelsFor([testflight, appStore], "ios"), [testflight, appStore]);
  assertEqual(nativeReleaseChannelsFor([testflight, appStore], "macos"), []);
  assertEqual(nativeReleaseChannelsFor([testflight, appStore], "other"), []);
  const mac = { kind: "app_store" as const, url: "itms-apps://x", platforms: ["macos" as const] };
  assertEqual(nativeReleaseChannelsFor([testflight, mac], "macos"), [mac]);
});

test("openNativeReleaseUrl dispatches TestFlight Universal Links and store schemes through the native opener", async () => {
  const opened: string[] = [];
  const root = globalThis as {
    __TAURI__?: { opener?: { openUrl?: (url: string) => Promise<void> } };
  };
  const previous = root.__TAURI__;
  root.__TAURI__ = {
    opener: {
      openUrl: async (url: string) => {
        opened.push(url);
      },
    },
  };
  try {
    await openNativeReleaseUrl("https://testflight.apple.com/v1/app/6844318823");
    await openNativeReleaseUrl("itms-beta://testflight.apple.com/v1/app/6844318823");
    await openNativeReleaseUrl("itms-apps://apps.apple.com/app/id6844318823");
    assertEqual(opened, [
      "https://testflight.apple.com/v1/app/6844318823",
      "itms-beta://testflight.apple.com/v1/app/6844318823",
      "itms-apps://apps.apple.com/app/id6844318823",
    ]);
    let rejected = false;
    try {
      await openNativeReleaseUrl("javascript:alert(1)");
    } catch {
      rejected = true;
    }
    assertEqual(rejected, true);
  } finally {
    if (previous === undefined) delete root.__TAURI__;
    else root.__TAURI__ = previous;
  }
});
