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

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function functionBody(source: string, signature: RegExp): string | undefined {
  const match = signature.exec(source);
  if (!match) return undefined;
  let depth = 0;
  const start = source.indexOf("{", match.index + match[0].length - 1);
  for (let index = start; index < source.length; index++) {
    if (source[index] === "{") depth++;
    else if (source[index] === "}" && --depth === 0) return source.slice(start + 1, index);
  }
  return undefined;
}

// docs/widget-html.md §3.2.1: agent-authored HTML runs in a CowboyHtmlWebView
// that must receive none of the shell's init-time bridges and can never become
// the main web view. Holds for every swizzle a later change adds as well.
export function verifyHtmlSurfaceExclusion(sources: Record<string, string>): void {
  const header = sources["CowboyHtmlSurface.h"];
  requireValue(header, "HTML surface exclusion header is missing");
  requireValue(
    /^#define COWBOY_HTML_SURFACE_EXCLUSION 1$/m.test(header) &&
      /@interface CowboyHtmlWebView : WKWebView\b/.test(header) &&
      /static inline BOOL CowboyIsHtmlSurfaceWebView\(id view\)/.test(header) &&
      header.includes('NSClassFromString(@"CowboyHtmlWebView")') &&
      /\[view isKindOfClass:\w+\]/.test(header),
    "HTML surface header must define the class marker and its isKindOfClass guard",
  );
  requireValue(
    Object.values(sources).some((text) =>
      /@implementation CowboyHtmlWebView\b|@objc\(CowboyHtmlWebView\)/.test(text),
    ),
    "CowboyHtmlWebView must be defined in the shell sources",
  );
  const initSwizzleFiles: string[] = [];
  for (const [name, raw] of Object.entries(sources)) {
    const text = withoutComments(raw);
    if (name.endsWith(".swift")) {
      requireValue(
        !/method_setImplementation|method_exchangeImplementations|class_replaceMethod/.test(text),
        "Swift sources must not swizzle; add native swizzles to the guarded .mm bridges: " + name,
      );
      continue;
    }
    if (!/initWithFrame:configuration:/.test(text)) continue;
    if (!/method_setImplementation|method_exchangeImplementations|class_replaceMethod/.test(text))
      continue;
    requireValue(
      !/method_exchangeImplementations|class_replaceMethod/.test(text),
      "WKWebView init swizzles must chain a captured IMP through method_setImplementation: " + name,
    );
    const blocks = [
      ...text.matchAll(
        /imp_implementationWithBlock\(\s*\^\s*WKWebView\s*\*\s*\(\s*(?:id|WKWebView\s*\*)\s*(\w+)\s*,\s*CGRect\s+(\w+)\s*,\s*WKWebViewConfiguration\s*\*\s*(\w+)\s*\)\s*\{/g,
      ),
    ];
    requireValue(blocks.length > 0, "unrecognized WKWebView init swizzle: " + name);
    // A replacement written in any other shape would escape the guard check.
    requireValue(
      blocks.length ===
        [...text.matchAll(/imp_implementationWithBlock\(\s*\^[^{]*WKWebViewConfiguration/g)].length,
      "unrecognized WKWebView init swizzle: " + name,
    );
    for (const block of blocks) {
      const [, receiver, frame, configuration] = block;
      const rest = text.slice((block.index ?? 0) + block[0].length);
      const guard = new RegExp(
        String.raw`^\s*if \(CowboyIsHtmlSurfaceWebView\(${receiver}\)\) \{\s*return \(\(WKWebView \* ?\(\*\)\(id, SEL, CGRect, WKWebViewConfiguration \*\)\) ?(\w+)\)\(\s*${receiver},\s*[^,]+,\s*${frame},\s*${configuration}\s*\);\s*\}`,
      ).exec(rest);
      requireValue(
        guard && new RegExp(String.raw`IMP ${guard[1]} = method_getImplementation\(`).test(text),
        "every WKWebView init swizzle must first return its predecessor untouched for an HTML surface view: " +
          name,
      );
    }
    requireValue(
      raw.includes('#import "CowboyHtmlSurface.h"') ||
        raw.includes('#include "CowboyHtmlSurface.h"'),
      "WKWebView init swizzles must include CowboyHtmlSurface.h: " + name,
    );
    requireValue(
      /#if !COWBOY_HTML_SURFACE_EXCLUSION\n#error /.test(raw),
      "WKWebView init swizzles must require COWBOY_HTML_SURFACE_EXCLUSION: " + name,
    );
    initSwizzleFiles.push(name);
  }
  requireValue(
    ["CowboyAppIconBridge.mm", "CowboyNativeTweaks.mm", "CowboyPasskeyBridge.mm"].every((name) =>
      initSwizzleFiles.includes(name),
    ),
    "a known WKWebView init swizzle is no longer recognized",
  );
  // The main web view slot: only the guarded setter writes it and only the
  // guarded accessor reads it, so no consumer can address an HTML view.
  for (const [name, raw] of Object.entries(sources)) {
    const text = withoutComments(raw);
    if (name !== "CowboyNativeTweaks.mm") {
      requireValue(!text.includes("gCowboyWebView"), "gCowboyWebView escapes its owner: " + name);
      continue;
    }
    const getter = functionBody(text, /static WKWebView \*cowboyMainWebView\(void\) \{/);
    const setter = functionBody(text, /static void cowboySetMainWebView\(WKWebView \*(\w+)\) \{/);
    requireValue(
      getter !== undefined &&
        /return CowboyIsHtmlSurfaceWebView\((\w+)\) \? nil : \1;/.test(getter) &&
        setter !== undefined &&
        /^\s*if \(CowboyIsHtmlSurfaceWebView\(\w+\)\) \{[^}]*return;\s*\}\s*gCowboyWebView = \w+;\s*$/.test(
          setter,
        ),
      "gCowboyWebView needs a guarded accessor and a guarded setter",
    );
    const outside = text.replace(getter, "").replace(setter, "");
    requireValue(
      [...outside.matchAll(/gCowboyWebView/g)].length === 1 &&
        /static __weak WKWebView \*gCowboyWebView = nil;/.test(outside),
      "gCowboyWebView may be used only through cowboyMainWebView/cowboySetMainWebView",
    );
    for (const consumer of [
      "cowboyConfigureDocumentScrollView",
      "cowboyScheduleDocumentScrollView",
      "cowboyRepairAuthenticationBrowserBridge",
    ]) {
      const body = functionBody(
        text,
        new RegExp(String.raw`static void ${consumer}\(WKWebView \*(\w+)\) \{`),
      );
      requireValue(
        body && /^\s*if \(\w+ == nil \|\| CowboyIsHtmlSurfaceWebView\(\w+\)\) return;/.test(body),
        consumer + " must return early for an HTML surface view",
      );
    }
  }
  // Advertise the capability only once the surface itself exists (§3.2.1 5).
  const all = Object.values(sources).map(withoutComments).join("\n");
  requireValue(
    !/\bhtmlSurface\b/.test(all) ||
      /\bclass CowboyHtmlSurfaceController\b|@implementation CowboyHtmlSurfaceController\b/.test(
        all,
      ),
    "htmlSurface capability must not be advertised before the surface controller exists",
  );
}

async function readSourceTree(directory: string): Promise<Record<string, string>> {
  const sources: Record<string, string> = {};
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isFile() && /\.(?:h|m|mm|swift)$/.test(entry.name))
      sources[entry.name] = await readFile(resolve(directory, entry.name), "utf8");
  }
  return sources;
}

// Read-only: never repair, unlink or copy a borrowed native project.
function verifyCustomUrlSchemes(iosInfo: string, macInfo: string): void {
  const schemeRe =
    /<key>CFBundleURLTypes<\/key>[\s\S]*?<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>xyz\.stormbird\.cowboy<\/string>\s*<\/array>/;
  for (const [label, plist] of [
    ["iOS", iosInfo],
    ["macOS", macInfo],
  ] as const) {
    requireValue(
      schemeRe.test(plist),
      `${label} Info.plist must declare reverse-DNS URL scheme xyz.stormbird.cowboy`,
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
    "android/app/src/main/java/top/thundersparrow/cowboy/MainActivity.kt",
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
  const iosInfo = await read("tauri/Info.ios.plist");
  verifyCustomUrlSchemes(iosInfo, await read("tauri/Info.plist"));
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
  requireValue(config.identifier === "top.thundersparrow.cowboy", "native identity changed");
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
    "apple/Sources/cowboy-app/CowboyHtmlSurface.h",
    "apple/Sources/cowboy-app/CowboyHtmlSurface.mm",
    "apple/Sources/cowboy-app/CowboyDevBridge.swift",
    "apple/Assets.xcassets/AppIcon.appiconset/Contents.json",
    "android/app/src/main/java/top/thundersparrow/cowboy/MainActivity.kt",
    "android/app/src/main/java/top/thundersparrow/cowboy/AuthenticationBrowser.kt",
    "android/app/src/main/java/top/thundersparrow/cowboy/NativeHaptics.kt",
  ])
    await read(path);
  await verifyAndroidShell(read, toolchain.android, config);
  await verifyAppleProject(read);
  verifyHtmlSurfaceExclusion(await readSourceTree(resolve(native, "apple/Sources/cowboy-app")));
  requireValue(
    conformanceMain.includes("[[CowboyHtmlWebView alloc] initWithFrame:"),
    "native conformance must exercise a real CowboyHtmlWebView",
  );
  const capabilities = JSON.parse(await read("tauri/capabilities/remote-haptics.json"));
  requireValue(
    JSON.stringify(capabilities.remote.urls) ===
      JSON.stringify(["https://cowboy.stormbird.xyz", "https://cowboy.stormbird.xyz/*"]),
    "remote native IPC must stay scoped to Cowboy",
  );
}

if (import.meta.main) {
  await verifyNativeShell(dirname(dirname(fileURLToPath(import.meta.url))));
  console.log("Native shell source and lock boundary verified");
}
