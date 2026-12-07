import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function verifyAppleProject(read: (path: string) => Promise<string>): Promise<void> {
  const project = await read("apple/project.yml");
  requireValue(
    !/DEVELOPMENT_TEAM:/.test(project),
    "default project must not require a personal signing team",
  );
  requireValue(project.includes("path: Sources"), "Xcode must include both owned bridges");
  requireValue(
    project.includes("PRODUCT_NAME: Matrix") &&
      project.includes("PRODUCT_BUNDLE_IDENTIFIER: top.thundersparrow.matrix"),
    "Xcode must build the Matrix product",
  );
  const exportOptions = await read("apple/ExportOptions.plist");
  requireValue(
    exportOptions.includes("<string>app-store-connect</string>") &&
      exportOptions.includes("<string>automatic</string>"),
    "ExportOptions.plist must target standard App Store Connect automatic signing",
  );
  requireValue(
    !/<key>teamID<\/key>/.test(exportOptions),
    "ExportOptions.plist template must not hardcode a signing teamID",
  );
}

function verifyCustomUrlSchemes(iosInfo: string, macInfo: string): void {
  const schemeRe =
    /<key>CFBundleURLTypes<\/key>[\s\S]*?<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>xyz\.stormbird\.matrix<\/string>\s*<\/array>/;
  for (const [label, plist] of [
    ["iOS", iosInfo],
    ["macOS", macInfo],
  ] as const) {
    requireValue(
      schemeRe.test(plist),
      `${label} Info.plist must declare reverse-DNS URL scheme xyz.stormbird.matrix`,
    );
  }
}

// Android: SDK Manager-owned components are pinned exactly, the Tauri config
// agrees with the pin, and the generated activity is replaced by the owned
// Kotlin source rather than Tauri's template.
async function verifyAndroidShell(
  read: (path: string) => Promise<string>,
  android: {
    ndk?: unknown;
    platform: string;
    buildTools: string;
    minSdk: number;
    abis: { name: string; tauriTarget: string; rustTarget: string }[];
  },
  config: { bundle: { android?: { minSdkVersion?: number } } },
): Promise<void> {
  requireValue(
    typeof android?.ndk === "string" &&
      /^\d+\.\d+\.\d+$/.test(android.ndk) &&
      /^android-\d+$/.test(android.platform) &&
      /^\d+\.\d+\.\d+$/.test(android.buildTools),
    "Android SDK components need exact pins",
  );
  requireValue(
    config.bundle.android?.minSdkVersion === android.minSdk,
    "Android minSdk differs from the toolchain pin",
  );
  requireValue(
    JSON.stringify(android.abis.map((abi) => [abi.name, abi.tauriTarget, abi.rustTarget])) ===
      JSON.stringify([
        ["arm64-v8a", "aarch64", "aarch64-linux-android"],
        ["x86_64", "x86_64", "x86_64-linux-android"],
      ]),
    "unexpected Android ABI inventory",
  );
  const androidActivity = await read(
    "android/app/src/main/java/top/thundersparrow/matrix/MainActivity.kt",
  );
  requireValue(
    /^package top\.thundersparrow\.matrix$/m.test(androidActivity),
    "Android activity must use the Matrix package",
  );
  requireValue(
    /class MainActivity : TauriActivity\(\)/.test(androidActivity),
    "Android activity must extend the generated TauriActivity",
  );
  // Without the authentication browser the remote UI navigates the only
  // WebView to the Provider, where repeated taps exhaust OIDC transactions.
  requireValue(
    androidActivity.includes("authenticationBrowser.install(webView)") &&
      androidActivity.includes("authenticationBrowser.onResume()"),
    "Android activity must install the authentication browser",
  );
}

async function verifyRustCrates(
  read: (path: string) => Promise<string>,
  toolchain: { rust: string; crates: Record<string, unknown> },
): Promise<void> {
  const manifest = await read("tauri/Cargo.toml");
  const lock = await read("tauri/Cargo.lock");
  // The pinned unused-dependency checker cannot scan build.rs. Keep its one
  // documented build-dependency exception backed by the real closed entrypoint.
  requireValue(
    !/^\s*build\s*=/m.test(manifest) &&
      /^\s*fn\s+main\(\)\s*\{\s*tauri_build::build\(\);?\s*\}\s*$/.test(
        await read("tauri/build.rs"),
      ),
    "native build must invoke tauri_build::build from the default build.rs",
  );
  requireValue(/^\[workspace\]$/m.test(manifest), "native crate needs an independent workspace");
  requireValue(
    !/\b(?:path|git|workspace)\s*=/.test(manifest),
    "native crate may not borrow path/git/workspace dependencies",
  );
  requireValue(
    manifest.includes('rust-version = "' + toolchain.rust + '"'),
    "Rust toolchain pin differs",
  );
  const names = ["tauri", "tauri-build", "tauri-plugin-opener", "tauri-plugin-haptics"];
  requireValue(
    JSON.stringify(Object.keys(toolchain.crates).sort()) === JSON.stringify(names.sort()),
    "unexpected native dependency inventory",
  );
  const packages = lock.split("[[package]]").slice(1);
  // Older Tao returns a dangling scene configuration and gates scene startup
  // on multiple-window support. Both break the required single-scene lifecycle.
  const tao = packages.find((block) => block.includes('name = "tao"\n'));
  const taoVersion = tao?.match(/^version = "(\d+)\.(\d+)\.(\d+)"$/m);
  requireValue(
    taoVersion &&
      Number(taoVersion[1]) === 0 &&
      (Number(taoVersion[2]) > 37 || (Number(taoVersion[2]) === 37 && Number(taoVersion[3]) >= 1)),
    "iOS scene lifecycle requires Tao 0.37.1 or newer",
  );
  for (const [name, version] of Object.entries(toolchain.crates)) {
    requireValue(
      typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version),
      "native dependencies need exact versions",
    );
    const declaration = manifest.split("\n").find((line) => line.startsWith(name + " = "));
    requireValue(
      declaration?.includes('"=' + version + '"'),
      "unlocked native manifest dependency: " + name,
    );
    requireValue(
      packages.some(
        (block) =>
          block.includes('name = "' + name + '"\n') &&
          block.includes('version = "' + version + '"\n'),
      ),
      "native lock missing pinned crate: " + name,
    );
  }
  const app = packages.find((block) => block.includes('name = "cowboy-app"\n'));
  requireValue(app, "native lock is missing cowboy-app");
  for (const name of names) {
    requireValue(app.includes(' "' + name + '"'), "native lock root omits dependency: " + name);
  }
  for (const block of packages) {
    if (block === app) continue;
    requireValue(
      block.includes('source = "registry+https://github.com/rust-lang/crates.io-index"') &&
        /^checksum = "[a-f0-9]{64}"$/m.test(block),
      "native lock must use checksummed registry dependencies",
    );
  }
}

async function verifyAppleLifecycle(read: (path: string) => Promise<string>): Promise<void> {
  const iosInfo = await read("tauri/Info.ios.plist");
  verifyCustomUrlSchemes(iosInfo, await read("tauri/Info.plist"));
  requireValue(
    /<key>CFBundleDisplayName<\/key>\s*<string>Matrix<\/string>/.test(iosInfo),
    "iOS display name must be Matrix",
  );
  const conformanceInfo = await read("apple/Conformance/Info.plist");
  const conformanceMain = await read("apple/Conformance/main.mm");
  requireValue(
    conformanceInfo.includes("<key>UIApplicationSceneManifest</key>") &&
      conformanceInfo.includes("<string>CowboyPluginConformance</string>") &&
      conformanceInfo.includes("<key>UIWindowSceneSessionRoleApplication</key>") &&
      conformanceMain.includes("initWithWindowScene:") &&
      conformanceMain.includes("UIWindowSceneDelegate,"),
    "native conformance fixture needs its own window-scene lifecycle",
  );
  requireValue(
    /<key>UIApplicationSceneManifest<\/key>\s*<dict>\s*<key>UIApplicationSupportsMultipleScenes<\/key>\s*<false\/>\s*<key>UISceneConfigurations<\/key>\s*<dict>\s*<key>UIWindowSceneSessionRoleApplication<\/key>\s*<array>\s*<dict>\s*<key>UISceneConfigurationName<\/key>\s*<string>TaoScene<\/string>\s*<key>UISceneDelegateClassName<\/key>\s*<string>TaoSceneDelegate<\/string>/.test(
      iosInfo,
    ),
    "iOS needs a static single-scene Tao delegate configuration",
  );
}

export async function verifyNativeShell(repository: string): Promise<void> {
  const root = await realpath(repository);
  const native = resolve(root, "apps/native-shell");
  requireValue(
    (await realpath(native)) === native,
    "native shell must be owned by this checkout, not a source symlink",
  );
  async function walk(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      requireValue(!entry.isSymbolicLink(), "native source symlink: " + entry.name);
      if (entry.isDirectory()) {
        // Cargo/Tauri outputs are never release inputs (Git archive stages only
        // tracked sources); refuse even output symlinks before skipping them.
        if (path === resolve(native, "tauri") && ["target", "gen"].includes(entry.name)) continue;
        await walk(resolve(path, entry.name));
      }
    }
  }
  await walk(native);
  const read = (path: string) => readFile(resolve(native, path), "utf8");
  const toolchain = JSON.parse(await read("toolchain.json"));
  await verifyRustCrates(read, toolchain);
  await verifyAppleLifecycle(read);
  const config = JSON.parse(await read("tauri/tauri.conf.json"));
  const [cliMajor, cliMinor] = String(toolchain.tauriCli).split(".").map(Number);
  requireValue(
    !config.app.windows.some(
      (window: { limitNavigationsToAppBoundDomains?: boolean }) =>
        window.limitNavigationsToAppBoundDomains === true,
    ) ||
      cliMajor > 2 ||
      (cliMajor === 2 && cliMinor >= 12),
    "App-Bound Domains configuration requires the Tauri CLI 2.12 schema",
  );
  const frontend = resolve(native, "tauri", config.build.frontendDist);
  const local = relative(native, frontend);
  requireValue(
    !isAbsolute(local) && local !== ".." && !local.startsWith(".." + sep),
    "native frontend escapes checkout",
  );
  requireValue(frontend === resolve(native, "loader"), "native shell must embed its owned loader");
  requireValue(
    config.identifier === "top.thundersparrow.matrix" &&
      config.productName === "Matrix" &&
      config.build.devUrl === "https://matrix.stormbird.xyz",
    "native identity must be Matrix",
  );
  // Tauri's own drag-drop handler swallows OS file drops before the WebView
  // sees them, which would disable the Composer's HTML5 file drop.
  requireValue(
    config.app.windows.every(
      (window: { dragDropEnabled?: boolean }) => window.dragDropEnabled === false,
    ),
    "native windows must leave file drops to the WebView",
  );
  requireValue(
    !config.build.beforeBuildCommand && !config.build.beforeDevCommand,
    "native build may not invoke an ambient frontend",
  );
  for (const path of config.bundle.icon) {
    requireValue(
      !isAbsolute(path) && !path.split(/[\\/]/).includes(".."),
      "external native icon path",
    );
    await stat(resolve(native, "tauri", path));
  }
  for (const path of [
    "loader/index.html",
    "tauri/build.rs",
    "tauri/src/lib.rs",
    "tauri/src/main.rs",
    "tauri/Info.ios.plist",
    "tauri/Info.plist",
    "apple/project.yml",
    "apple/ExportOptions.plist",
    "apple/LaunchScreen.storyboard",
    "apple/Sources/cowboy-app/main.mm",
    "apple/Sources/cowboy-app/bindings/bindings.h",
    "apple/Sources/cowboy-app/CowboyNativeTweaks.mm",
    "apple/Sources/cowboy-app/CowboyPasskeyBridge.mm",
    "apple/Sources/cowboy-app/CowboyAppIconBridge.mm",
    "apple/Sources/cowboy-app/CowboyKeyboardGeometry.h",
    "apple/Sources/cowboy-app/CowboyDevBridge.swift",
    "apple/Assets.xcassets/AppIcon.appiconset/Contents.json",
    "android/app/src/main/java/top/thundersparrow/matrix/MainActivity.kt",
    "android/app/src/main/java/top/thundersparrow/matrix/AuthenticationBrowser.kt",
    "android/app/src/main/java/top/thundersparrow/matrix/NativeHaptics.kt",
  ])
    await read(path);
  await verifyAndroidShell(read, toolchain.android, config);
  await verifyAppleProject(read);
  const capabilities = JSON.parse(await read("tauri/capabilities/remote-haptics.json"));
  requireValue(
    JSON.stringify(capabilities.remote.urls) ===
      JSON.stringify([
        "https://matrix.stormbird.xyz",
        "https://matrix.stormbird.xyz/*",
        "https://cowboy.stormbird.xyz",
        "https://cowboy.stormbird.xyz/*",
      ]),
    "remote native IPC must stay scoped to Matrix and its Cowboy transition alias",
  );
}

if (import.meta.main) {
  await verifyNativeShell(dirname(dirname(fileURLToPath(import.meta.url))));
  console.log("Native shell source and lock boundary verified");
}
