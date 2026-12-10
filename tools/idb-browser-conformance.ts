/** Invoked by the loopback-only just recipe, with a pinned browser executable.
 * No normal browser profile, auth, environment or product endpoint is used.
 */
import { type FixtureServer, serveFixture } from "./lib/http-server.ts";
import { type ChildProcess, Command } from "./lib/command.ts";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
const browser = process.argv.slice(2)[0];
const chromium = browser?.endsWith("/bin/chromium");
// Closed fixture selector; this runner never opens the deployed application.
const suite = process.argv.slice(2)[1] ?? "idb";
const themeMode = process.argv.slice(2)[2] ?? "light";
if (themeMode !== "light" && themeMode !== "dark") {
  throw new Error("unknown theme mode");
}
if (
  suite !== "tool-rows" &&
  suite !== "desktop-palette" &&
  suite !== "sidebar-peek" &&
  suite !== "delegation" &&
  suite !== "idb" &&
  suite !== "idb-outbox" &&
  suite !== "provider-ui" &&
  suite !== "provider-management" &&
  suite !== "plugin-lifecycle" &&
  suite !== "settings-recovery" &&
  suite !== "code-buffers" &&
  suite !== "code-buffer-context" &&
  suite !== "code-buffer-cleanup" &&
  suite !== "code-buffer-sync" &&
  suite !== "review-code" &&
  suite !== "review-document-refresh" &&
  suite !== "review-diff" &&
  suite !== "review-destination" &&
  suite !== "review-recovery" &&
  suite !== "workspace-extensions" &&
  suite !== "sheet-keyboard" &&
  suite !== "workspace-picker" &&
  suite !== "project-placement" &&
  suite !== "sign-in" &&
  suite !== "desktop-composer" &&
  suite !== "option-popups" &&
  suite !== "session-move" &&
  suite !== "session-fold" &&
  suite !== "startup-failed" &&
  suite !== "draft-documents" &&
  suite !== "editor-plugin-sandbox" &&
  suite !== "managed-calls" &&
  suite !== "background-tasks" &&
  suite !== "session-maintenance" &&
  suite !== "dormant-session" &&
  suite !== "outgoing-delivery" &&
  suite !== "about-layout" &&
  suite !== "info-metrics" &&
  suite !== "review-context" &&
  suite !== "review-compare" &&
  suite !== "subscriptions" &&
  suite !== "session-context"
) {
  throw new Error("unknown suite");
}
const legacyEntry =
  suite === "background-tasks"
    ? "runBackgroundTasksBrowserConformance"
    : suite === "session-context"
      ? "runSessionContextBrowserConformance"
      : suite === "subscriptions"
        ? "runSubscriptionsBrowserConformance"
        : suite === "review-context"
          ? "runReviewContextBrowserConformance"
          : suite === "review-compare"
            ? "runReviewCompareBrowserConformance"
            : suite === "info-metrics"
              ? "runInfoMetricsBrowserConformance"
              : suite === "outgoing-delivery"
                ? "runOutgoingDeliveryBrowserConformance"
                : suite === "dormant-session"
                  ? "runDormantSessionBrowserConformance"
                  : suite === "about-layout"
                    ? "runAboutLayoutBrowserConformance"
                    : suite === "session-maintenance"
                      ? "runSessionMaintenanceBrowserConformance"
                      : suite === "managed-calls"
                        ? "runManagedCallsBrowserConformance"
                        : suite === "editor-plugin-sandbox"
                          ? "runEditorPluginSandboxBrowserConformance"
                          : suite === "draft-documents"
                            ? "runDraftDocumentsBrowserConformance"
                            : suite === "session-fold" || suite === "startup-failed"
                              ? suite === "startup-failed"
                                ? "runStartupFailedChildRowsBrowserConformance"
                                : "runSessionFoldBrowserConformance"
                              : suite === "session-move"
                                ? "runSessionMoveBrowserConformance"
                                : suite === "desktop-composer"
                                  ? "runDesktopComposerBrowserConformance"
                                  : suite === "sign-in"
                                    ? "runSignInBrowserConformance"
                                    : suite === "idb"
                                      ? "runIdbBrowserConformance"
                                      : suite === "project-placement"
                                        ? "runProjectPlacementBrowserConformance"
                                        : suite === "workspace-picker"
                                          ? "runWorkspacePickerBrowserConformance"
                                          : suite === "sheet-keyboard"
                                            ? "runCoverKeyboardBrowserConformance"
                                            : suite === "workspace-extensions"
                                              ? "runWorkspaceExtensionsBrowserConformance"
                                              : suite === "idb-outbox"
                                                ? "runIdbOutboxBrowserConformance"
                                                : suite === "provider-ui"
                                                  ? "runProviderUiBrowserConformance"
                                                  : suite === "plugin-lifecycle"
                                                    ? "runPluginLifecycleBrowserConformance"
                                                    : suite === "settings-recovery"
                                                      ? "runSettingsRecoveryBrowserConformance"
                                                      : suite === "code-buffers"
                                                        ? "runCodeBufferBrowserConformance"
                                                        : suite === "code-buffer-context"
                                                          ? "runCodeBufferContextBrowserConformance"
                                                          : suite === "code-buffer-cleanup"
                                                            ? "runCodeBufferCleanupBrowserConformance"
                                                            : suite === "code-buffer-sync"
                                                              ? "runCodeBufferSynchronizationBrowserConformance"
                                                              : suite === "review-code"
                                                                ? "runReviewCodeBrowserConformance"
                                                                : suite ===
                                                                    "review-document-refresh"
                                                                  ? "runReviewDocumentRefreshBrowserConformance"
                                                                  : suite === "review-diff"
                                                                    ? "runReviewDiffBrowserConformance"
                                                                    : suite === "review-destination"
                                                                      ? "runReviewDestinationBrowserConformance"
                                                                      : suite === "review-recovery"
                                                                        ? "runReviewRecoveryBrowserConformance"
                                                                        : "runProviderManagementBrowserConformance";
const entry =
  suite === "tool-rows"
    ? "runToolRowBrowserConformance"
    : suite === "sidebar-peek"
    ? "runDesktopSidebarPeekBrowserConformance"
    : suite === "desktop-palette"
    ? "runDesktopPaletteBrowserConformance"
    : suite === "delegation"
      ? "runDelegationBrowserConformance"
      : suite === "option-popups"
        ? "runOptionPopupBrowserConformance"
        : legacyEntry;
if (!browser?.startsWith("/nix/store/") || (!browser.endsWith("/bin/firefox") && !chromium)) {
  throw new Error("pass an absolute pinned /nix/store browser /bin/firefox or /bin/chromium path");
}
const temporary = await mkdtemp(join(tmpdir(), "cowboy-idb-browser-"));
let child: ChildProcess | undefined;
let server: FixtureServer | undefined;
let deadline: ReturnType<typeof setTimeout> | undefined;
try {
  const bundle = `${temporary}/fixture.js`;
  const built = await new Command("node", {
    args: ["tools/idb-browser-bundle.mjs", temporary, suite === "sidebar-peek" ? "session-fold" : suite === "tool-rows" ? "tool-inspector" : suite],
    stdout: "null",
    stderr: "inherit",
  }).output();
  if (!built.success) throw new Error("browser fixture bundle failed");
  const script = await readFile(bundle, "utf8");
  // The Draft suite installs the example editor plugin from a file packed by
  // the same tool authors use, so packaging is part of the acceptance.
  let editorPlugin: string | null = null;
  if (suite === "draft-documents") {
    const packed = `${temporary}/text-tools.cowboy-plugin`;
    const pack = await new Command(process.execPath, {
      args: [
        "run",
        "--allow-read",
        `--allow-write=${packed}`,
        "tools/editor-plugin-pack.ts",
        "examples/editor-plugins/text-tools",
        packed,
      ],
      stdout: "null",
      stderr: "inherit",
    }).output();
    if (!pack.success) throw new Error("editor plugin pack failed");
    editorPlugin = await readFile(packed, "utf8");
  }
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script))),
  )
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const profile = `${temporary}/profile`;
  await mkdir(profile);
  const token = crypto.randomUUID();
  const report = Promise.withResolvers<unknown>();
  server = serveFixture(async ({ request }) => {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/fixture.js") {
      return new Response(script, {
        headers: { "Content-Type": "text/javascript" },
      });
    }
    if (
      editorPlugin !== null &&
      request.method === "GET" &&
      url.pathname === "/editor-plugin.cowboy-plugin"
    ) {
      return new Response(editorPlugin, {
        headers: { "Content-Type": "application/json" },
      });
    }
    if (suite === "idb-outbox" && request.method === "GET" && url.pathname === "/outbox-peer.js") {
      return new Response('import { runIdbOutboxPeer } from "/fixture.js"; runIdbOutboxPeer();', {
        headers: { "Content-Type": "text/javascript" },
      });
    }
    if (request.method === "POST" && url.pathname === `/report/${token}`) {
      report.resolve(await request.json());
      return new Response("ok");
    }
    if (request.method === "GET" && url.pathname === `/${token}`) {
      return new Response(
        `<!doctype html><script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", ${JSON.stringify(themeMode)});
// This HTTP fixture owns transport/authentication; real proofs run separately
// in device-browser-conformance against HTTPS and the Rust verifier.
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
</script><script type="module">
let result;
try { const { ${entry} } = await import("/fixture.js"); result = { ok: true, tests: await ${entry}() }; }
catch (error) { result = { ok: false, error: String(error) }; }
await fetch("/report/${token}", { method: "POST", body: JSON.stringify(result) });
</script>`,
        {
          headers: {
            "Content-Type": "text/html",
            "Content-Security-Policy":
              // Same-origin workers exercise peer IndexedDB owners; blob:
              // lets the editor plugin sandbox (a srcdoc
              // frame inheriting this policy) start its Worker. The production
              // policy is web_security.rs. Attachment previews use
              // data/blob URLs and must exercise actual browser decoding.
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob:",
          },
        },
      );
    }
    return new Response("not found", { status: 404 });
  });
  const environment = {
    MOZ_HEADLESS: "1",
    ...(suite === "desktop-palette"
      ? { MOZ_HEADLESS_WIDTH: "1200", MOZ_HEADLESS_HEIGHT: "1050" }
      : {}),
    MOZ_CRASHREPORTER_DISABLE: "1",
    MOZ_NO_REMOTE: "1",
    XDG_CACHE_HOME: `${temporary}/cache`,
    XDG_CONFIG_HOME: `${temporary}/config`,
    XDG_DATA_HOME: `${temporary}/data`,
    XDG_RUNTIME_DIR: temporary,
  };
  const version = await new Command(browser, {
    args: ["--version"],
    clearEnv: true,
    env: environment,
    stdout: "piped",
    stderr: "null",
  }).output();
  if (!version.success) throw new Error("browser version probe failed");
  child = new Command(browser, {
    args: chromium
      ? [
          "--headless",
          "--no-sandbox",
          "--disable-gpu",
          // Match headless Firefox's 1366x768 Desktop viewport so both engines
          // exercise the same layout branch.
          suite === "desktop-palette" ? "--window-size=1200,1050" : "--window-size=1366,768",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-background-networking",
          "--disable-component-update",
          "--remote-debugging-port=0",
          `--user-data-dir=${profile}`,
          `http://127.0.0.1:${server.port}/${token}`,
        ]
      : [
          "--headless",
          "--no-remote",
          "--new-instance",
          "--profile",
          profile,
          `http://127.0.0.1:${server.port}/${token}`,
        ],
    clearEnv: true,
    env: environment,
    stdout: "null",
    stderr: "null",
  }).spawn();
  deadline = setTimeout(
    () => report.reject(new Error("browser conformance timed out")),
    // The integrated-App suite is long; a loaded build host must not turn
    // scheduling latency into a spurious failure.
    suite === "draft-documents" ? 150_000 : 90_000,
  );
  void child.status.then(() => report.reject(new Error("browser exited before report")));
  const result = await report.promise;
  if (
    typeof result !== "object" ||
    result === null ||
    !("ok" in result) ||
    result.ok !== true ||
    !("tests" in result) ||
    !Array.isArray(result.tests) ||
    result.tests.length !==
      (suite === "tool-rows"
        ? 3
        : suite === "option-popups"
        ? 9
        : suite === "background-tasks"
          ? 16
          : suite === "review-diff"
            ? 8
            : suite === "session-context"
              ? 146
              : suite === "sign-in"
                ? 5
                : suite === "session-move" || suite === "editor-plugin-sandbox" || suite === "sidebar-peek"
                  ? 4
                  : suite === "outgoing-delivery"
                    ? 9
                    : suite === "dormant-session"
                      ? 32
                      : suite === "session-fold" || suite === "startup-failed"
                        ? suite === "startup-failed"
                          ? 2
                          : 9
                        : suite === "managed-calls"
                          ? 16
                          : suite === "info-metrics"
                            ? 38
                            : suite === "subscriptions"
                              ? 155
                              : suite === "about-layout"
                                ? 15
                                : suite === "session-maintenance"
                                  ? 8
                                  : suite === "project-placement"
                                    ? 15
                                    : suite === "workspace-picker"
                                      ? 11
                                      : suite === "sheet-keyboard"
                                        ? 4
                                        : suite === "workspace-extensions"
                                          ? 25
                                          : suite === "review-destination"
                                            ? 10
                                            : suite === "settings-recovery"
                                              ? 9
                                              : suite === "draft-documents"
                                                ? 12
                                                : suite === "desktop-composer"
                                                  ? 33
                                                  : suite === "code-buffer-cleanup"
                                                    ? 7
                                                    : suite === "code-buffers"
                                                      ? 24
                                                      : suite === "code-buffer-sync"
                                                        ? 9
                                                        : suite === "idb"
                                                          ? 8
                                                          : suite === "idb-outbox"
                                                            ? 16
                                                            : suite === "review-document-refresh"
                                                              ? 5
                                                              : suite === "review-context"
                                                                ? 8
                                                                : suite === "review-compare"
                                                                  ? 4
                                                                  : suite === "review-recovery"
                                                                    ? 17
                                                                    : suite === "delegation"
                                                                      ? 17
                                                                      : suite === "desktop-palette"
                                                                        ? 8
                                                                        : 6) ||
    !result.tests.every((test) => typeof test === "string")
  ) {
    throw new Error(`browser conformance failed: ${JSON.stringify(result)}`);
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        suite,
        theme_mode: themeMode,
        browser: new TextDecoder().decode(version.stdout).trim(),
        executable: browser,
        fixture_sha256: digest,
        isolation: "fresh profile / private loopback namespace / no credentials",
        tests: result.tests,
        physical_device: "not_checked",
      },
      null,
      2,
    ),
  );
} finally {
  clearTimeout(deadline);
  if (chromium && child) {
    try {
      const [port, path] = (await readFile(`${temporary}/profile/DevToolsActivePort`, "utf8"))
        .trim()
        .split("\n");
      const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          socket.close();
          resolve();
        }, 2000);
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
        socket.onclose = socket.onerror = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    } catch {
      /* An already-exited browser needs no graceful close. */
    }
  }
  if (child) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already exited */
    }
    await child.status;
  }
  await server?.shutdown();
  // Only the exact directory exclusively created by this runner.
  await rm(temporary, { recursive: true, force: true });
}
