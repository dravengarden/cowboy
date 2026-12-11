---
description: Read before changing the thin native product shell, platform bridges, native release evidence or macOS Machine Manager.
---

# Native clients

## Product shell

### req-n9s001: Thin shell and offline-first entry

The native product (`xyz.stormbird.matrix`) owns its loader and native
dependencies, not a bundled Controller or Web application. The main WebView
loads the bundled loader and hands off to the remote Matrix UI.
- First launch probes connectivity; a previously successful handoff can use
  the cached Web shell directly when Service Workers are available.
- Keep the iOS App-Bound Domains and the window's navigation restriction
  paired; the loader must survive the first-launch network permission prompt.

Source: `apps/native-shell/tauri/tauri.conf.json`, `apps/native-shell/loader/index.html`,
`apps/native-shell/tauri/Info.ios.plist`.

- Verified-by: `test:tools/native-shell-loader_test.ts::a shell that reached the app before opens it without probing when its WebView has Service Workers`
- Verified-by: `test:tools/native-shell-loader_test.ts::a first launch still probes, and an offline first launch says so instead of blaming permissions`
- Verified-by: `check:native-shell-check`

### req-n9s002: Scoped native IPC and desktop links

Local loader Settings access is distinct from remote UI haptics and link
opening; foreign pages must not inherit those capabilities. Desktop
new-window requests go through the native opener and deny the new window;
ordinary navigation remains available. The native origin/protocol checks
must agree with the intended page capability boundary.

Native bridge handlers are main-frame gated: Apple WebKit script handlers
(including Wry IPC registration, Passkey requests and browser close) refuse
subframe messages; Android listeners require the trusted origin and main
frame. Tauri capability origin scopes remain distinct from frame identity.
No same-origin subframe, opaque sandbox or provider document inherits
Product-native authority. Any sandbox capability marker describes the
installed native gate, not eligibility to run a retired widget app.

Source: `apps/native-shell/tauri/capabilities/`, `apps/native-shell/tauri/src/links.rs`.

- Verified-by: `test:apps/native-shell/tauri/src/links.rs::links_preserve_service_navigation_and_restrict_browser_handoffs`
- Verified-by: `test:tools/native-shell-probe_test.ts::remote settings access cannot inherit the local loader permission`
- Verified-by: `test:tools/native-shell-probe_test.ts::local loader, foreign origin and wrong port cannot pass remote acceptance`
- Verified-by: `test:tools/check-native-shell_test.ts::bundled Settings opener uses the actual URL argument and a closed scope`
- Verified-by: `manual:Native conformance (apps/native-shell/apple/Conformance/main.mm) proves Wry IPC and other bridge main-frame behavior on the actual supported build; component source check alone is not device acceptance.`

### req-n9s003: Native bridge acceptance boundary

The production native bridges must coexist with Tauri IPC in the actual
App. Simulator fixture conformance and the exact-App smoke test are distinct
from physical-device acceptance. A simulator development bridge is available
only on an explicitly enabled Debug Simulator build, never in a device or
release build.

Source: `apps/native-shell/apple/Sources/cowboy-app/CowboyDevBridge.swift`,
`apps/native-shell/apple/Conformance/main.mm`, `tools/native_shell_smoke.py`.

- Verified-by: `test:tools/check-native-shell_test.ts::native build is locked, fresh and build-only`
- Verified-by: `check:native-shell-check`

### req-n9s010: Native authentication browser handoff

Apple and Android expose the version-2 authentication browser page
contract, letting the remote UI retain its pending sign-in state. The
Product uses the `browser-shell` PKCE handoff, not a native custom-scheme
OIDC callback; the Manager has a separate `macos-manager` callback.
On Android the partial Custom Tab preserves the visible WebView's activity
while covered; minimizing is not completion, and a programmatic close
suppresses a stale user-close notification.

Source: `apps/native-shell/apple/Sources/cowboy-app/CowboyNativeTweaks.mm`,
`apps/native-shell/android/app/src/main/java/xyz/stormbird/matrix/AuthenticationBrowser.kt`,
`web/src/auth/nativeOidcFlow.ts`,
`apps/macos-installer/Sources/CowboyInstallerCore/CowboyServiceClient.swift`.

- Verified-by: `test:web/src/auth/nativeOidcFlow.test.ts::native OIDC start exposes only independent PKCE challenges`

### req-n9s011: Android native viewport and feedback

Consume system-bar, display-cutout and IME insets at the WebView container
so the visible viewport resizes without double applying the padding.
The Android main-frame bridge maps closed haptic kinds to OS
`performHapticFeedback`, respecting system touch feedback, rather than
requiring raw vibration for each gesture.

Source: `apps/native-shell/android/app/src/main/java/xyz/stormbird/matrix/MainActivity.kt`,
`apps/native-shell/android/app/src/main/java/xyz/stormbird/matrix/NativeHaptics.kt`.
Device behavior requires platform acceptance.

## Release evidence

### req-n9s004: Fresh locked build inputs

Build only a clean committed revision in a fresh per-invocation directory;
stage the native sources from Git, regenerate platform projects and keep
Cargo outputs local to that build. Use the independent checksummed registry
lock and pinned toolchain. Do not substitute borrowed source, cached libraries
or an old App. A failed build must not issue a success receipt.

Source: `tools/build-native-shell.sh`, `tools/check-native-shell.ts`,
`apps/native-shell/tauri/Cargo.lock`, `apps/native-shell/toolchain.json`.

- Verified-by: `test:tools/check-native-shell_test.ts::complete native shell is owned by this checkout`
- Verified-by: `test:tools/check-native-shell_test.ts::native build is locked, fresh and build-only`
- Verified-by: `test:tools/check-native-shell_test.ts::rejects borrowed native symlinks without modifying the source`

### req-n9s005: Xcode 27 scene and Swift runtime owner

- Retain the static single-scene manifest with `TaoSceneDelegate` and
  Tao >= 0.37.1 for iOS/iPadOS 27 launch; check the built manifest.
- With swift-rs 1.0.8 on Xcode >= 27, the build-local rustc wrapper exports
  exactly `_retain_object`, `_release_object`, `_string_from_bytes` from
  `SwiftRs.o` in `libTauri.a` before embedding the archive in the rlib.
  Revalidate at the Cowboy library build; haptics and opener copies must
  not own global runtime exports.
- Reject missing/ambiguous exports, duplicate owners, foreign archives and
  failed promotion. Record owner, exports, other archives and before/after
  hashes. Never patch registry sources or introduce a crates.io fork to
  work around this issue.

Source: `apps/native-shell/apple/swift-rs-compat.py`,
`apps/native-shell/tauri/Info.ios.plist`, `tools/build-native-shell.sh`,
`tools/native_swift_rs_compat_test.py`.

- Verified-by: `check:native-shell-check`

### req-n9s006: Receipt-bound signing and publication

Building is not publishing. The iOS builder produces an unsigned device
archive with revision, lock/executable digests, Xcode version and bundle
identity/version/build. The separate publisher validates the exact recorded
archive, not a glob, including digest and metadata. Local export records an
IPA digest; upload records the publication destination and uploaded status.
Android likewise builds separately from signing (the signing step validates
the recorded APK digest).

Source: `tools/build-native-shell.sh`, `tools/publish-ios-appstore.sh`,
`tools/sign-android-apk.sh`.

- Verified-by: `test:tools/check-native-shell_test.ts::native build is locked, fresh and build-only`

### req-n9s007: Device release acceptance is not source verification

Do not claim an iOS release shipped from Linux source checks, a simulator
run, an unsigned archive or an export-only IPA. Require a successful
exact-revision build receipt and matching App Store Connect / TestFlight
upload receipt. Physical-device acceptance (including real sign-in, native
keyboard and swipe behavior) remains separate and must be recorded before
claiming device acceptance. The known pasted-image caret issue is still
open; see `web/src/mdlive/PITFALLS.md` #69.

Source boundary: `tools/build-native-shell.sh`, `tools/publish-ios-appstore.sh`,
`tools/native_shell_smoke.py`; release procedure in
`apps/native-shell/README.md`. No automated source anchor proves shipment or
physical-device acceptance.

## macOS Machine Manager

### req-n9s008: Enrollment material is not a process argument

The Manager passes an enrollment token to the Machine installer via an
anonymous input pipe, never as a literal command-line argument.

Source: `apps/macos-installer/Sources/CowboyInstallerCore/InstallerBackend.swift`,
`apps/macos-installer/Tests/CowboyInstallerCoreTests/InstallerBackendTests.swift`.

- Verified-by: `check:macos-installer-test`

### req-n9s009: User-scoped service lifecycle

Manage only the installed, detected Matrix or legacy Cowboy LaunchAgent,
including Service-qualified labels, in the user's LaunchAgents directory.
Start leaves an already running process alone; a loaded stopped service is
kickstarted, an unloaded one bootstrapped. Stop addresses the exact user
service and tolerates it already being unloaded.

Source: `apps/macos-installer/Sources/CowboyInstallerCore/MachineServiceController.swift`,
`apps/macos-installer/Tests/CowboyInstallerCoreTests/MachineServiceControllerTests.swift`.

- Verified-by: `check:macos-installer-test`

### req-n9s012: Manager install lifetime belongs to the app

The menu and window share one model. Only one install may be in flight;
closing the window must not cancel it. Persist a pending marker before
starting and record terminal outcomes. On restart, a leftover marker
becomes interrupted history, not an automatic installation retry.

Source: `apps/macos-installer/Sources/CowboyInstallerCore/AppModel.swift`,
`apps/macos-installer/Tests/CowboyInstallerCoreTests/AppModelTests.swift`.

- Verified-by: `check:macos-installer-test`
