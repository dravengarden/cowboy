import { readdir, readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assert, assertEquals } from "../../tools/test-assert.ts";

const repoRoot = new URL("../../", import.meta.url);
const read = (path: string) => readFile(new URL(path, repoRoot), "utf8");
const bytes = (path: string) => readFile(new URL(path, repoRoot));

async function pngSize(path: string): Promise<[number, number]> {
  const data = await bytes(path);
  assertEquals([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return [view.getUint32(16), view.getUint32(20)];
}

test("Matrix Mini-Console exports cover web, native, loader and website", async () => {
  for (const [path, size] of Object.entries({
    "assets/brand/cowboy-logo.png": 1024,
    "web/public/matrix-app-icon-180-v1.png": 180,
    "web/public/matrix-app-icon-192-v1.png": 192,
    "web/public/matrix-app-icon-512-v1.png": 512,
    "web/public/matrix-app-icon-maskable-512-v1.png": 512,
    "apps/native-shell/loader/cowboy-icon.png": 180,
    "apps/native-shell/tauri/icons/icon.png": 512,
    "apps/native-shell/apple/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png": 1024,
    "apps/native-shell/apple/Assets.xcassets/AppIcon.appiconset/icon.png": 1024,
    "site/assets/matrix-brand-icon-512.png": 512,
  }))
    assertEquals(await pngSize(path), [size, size], path);

  assertEquals(
    await bytes("site/assets/matrix-brand-icon-512.png"),
    await bytes("web/public/matrix-app-icon-512-v1.png"),
  );
  // Tauri embeds RGBA bytes; Apple launcher assets use opaque RGB. Equal
  // artwork does not mean these platform encodings have equal file bytes.
  for (const name of ["32x32.png", "128x128.png", "128x128@2x.png", "icon.png"]) {
    assertEquals((await bytes(`apps/native-shell/tauri/icons/${name}`))[25], 6);
  }
  assertEquals(
    await bytes("web/public/apple-touch-icon.png"),
    await bytes("web/public/matrix-app-icon-180-v1.png"),
  );
  assertEquals(
    await bytes("web/public/maskable-512.png"),
    await bytes("web/public/matrix-app-icon-maskable-512-v1.png"),
  );
  assertEquals([...(await bytes("web/public/matrix-favicon-v1.ico")).subarray(0, 4)], [0, 0, 1, 0]);
  assertEquals(
    await bytes("web/public/favicon.ico"),
    await bytes("web/public/matrix-favicon-v1.ico"),
  );
  assertEquals(
    new TextDecoder().decode(
      (await bytes("apps/native-shell/tauri/icons/icon.icns")).subarray(0, 4),
    ),
    "icns",
  );
  assertEquals(
    await bytes("apps/native-shell/tauri/icons/icon.icns"),
    await bytes("apps/macos-installer/Resources/Cowboy.icns"),
  );
});

test("entry points use the Matrix icon and the service worker keeps its frozen generation", async () => {
  for (const path of ["README.md", "README.zh-CN.md"]) {
    assert((await read(path)).includes("site/assets/matrix-readme-mark.svg"));
  }
  for (const path of ["web/index.html", "web/admin.html"]) {
    const text = await read(path);
    assert(text.includes("/matrix-favicon-v1.ico"));
    assert(text.includes("/matrix-favicon-v1.svg"));
  }
  const index = await read("web/index.html");
  assert(index.includes("/matrix-app-icon-180-v1.png"));
  assert(index.includes("/manifest.webmanifest?v=matrix-v1"));
  const manifest = JSON.parse(await read("web/public/manifest.webmanifest"));
  assertEquals(manifest.id, "/");
  assertEquals(manifest.start_url, "/");
  assertEquals(manifest.launch_handler, { client_mode: ["navigate-existing", "auto"] });
  assertEquals(manifest.handle_links, "preferred");
  assert(manifest.icons.every((p: { src: string }) => p.src.startsWith("/matrix-app-icon-")));
  const sw = await read("web/public/sw.js");
  // The source keeps a frozen development generation; the Nix web build sets
  // the deployed one (flake.nix cowboy-web). A hand bump here is a stale habit.
  const version = /const VERSION = "cowboy-v([1-9]\d*)"/.exec(sw);
  assertEquals(
    version?.[1],
    "2108",
    "web/public/sw.js VERSION is frozen; the Nix build sets the deployed value",
  );
  assert(sw.includes('icon: "/matrix-app-icon-192-v1.png"'));
});

test("iOS asset catalog ships only the single canonical AppIcon while preserving the native bridge contract", async () => {
  const bundled: string[] = [];
  for (const entry of await readdir(new URL("apps/native-shell/apple/Assets.xcassets", repoRoot), {
    withFileTypes: true,
  })) {
    const id = /^Cowboy-(.+)\.appiconset$/.exec(entry.name)?.[1];
    if (id !== undefined) bundled.push(id);
  }
  assertEquals(bundled, []);
  const content = JSON.parse(
    await read("apps/native-shell/apple/Assets.xcassets/AppIcon.appiconset/Contents.json"),
  );
  assertEquals(content.images[0].platform, "ios");
  assertEquals(
    await pngSize("apps/native-shell/apple/Assets.xcassets/AppIcon.appiconset/icon.png"),
    [1024, 1024],
  );
  const project = await read("apps/native-shell/apple/project.yml");
  assert(project.includes("ASSETCATALOG_COMPILER_APPICON_NAME: AppIcon"));
  const bridge = await read("apps/native-shell/apple/Sources/cowboy-app/CowboyAppIconBridge.mm");
  assert(bridge.includes('CowboyDefaultIcon = @"matrix-console"'));
  assert(bridge.includes("message.frameInfo.isMainFrame"));
  assert(bridge.includes("cowboy.stormbird.xyz"));
});

test("tab SVGs are pure vectors and ICO has native 16/32/48 browser frames", async () => {
  const svg = await read("web/public/matrix-favicon-v1.svg");
  assert(svg.includes('class="matrix-chassis"') && svg.includes('class="matrix-rain"'));
  assert(!svg.includes("<image"));
  const ico = await bytes("web/public/matrix-favicon-v1.ico");
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  assertEquals(view.getUint16(4, true), 3);
  assertEquals([ico[6], ico[22], ico[38]], [16, 32, 48]);
});
