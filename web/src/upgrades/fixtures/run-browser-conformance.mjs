/** Run from the repository root inside nix develop, using the pinned Chromium:
 * unshare --user --map-current-user --keep-caps --net bash -euc
 *   'ip link set lo up; bun web/src/upgrades/fixtures/run-browser-conformance.mjs "$1" "$2"' \
 *   conformance /nix/store/.../bin/chromium /tmp/upgrades-acceptance
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { build } from "../../../node_modules/vite/dist/node/index.js";
import { Command } from "../../../../tools/lib/command.ts";
import { serveFixture } from "../../../../tools/lib/http-server.ts";
import { CdpSession } from "../../../../tools/cdp-v4-keyboard-client.ts";

const browser = process.argv[2];
assert.ok(
  browser?.startsWith("/nix/store/") && browser.endsWith("/bin/chromium"),
  "Pass pinned Chromium",
);
const output = resolve(process.argv[3] ?? "/tmp/upgrades-acceptance");
await mkdir(output, { recursive: true });
const temporary = await mkdtemp(join(tmpdir(), "cowboy-upgrades-browser-"));
let child;
let server;
const reports = [];

const preload = `
  globalThis.__errors = [];
  const originalError = console.error;
  console.error = (...args) => {
    globalThis.__errors.push(args.map(String).join(" "));
    originalError(...args);
  };
  addEventListener("error", event => globalThis.__errors.push(String(event.error ?? event.message ?? "Resource error")), true);
  addEventListener("unhandledrejection", event => globalThis.__errors.push(String(event.reason)));
`;

async function browserPort() {
  for (let i = 0; i < 200; i++) {
    const port = await readFile(join(temporary, "profile", "DevToolsActivePort"), "utf8").catch(
      () => "",
    );
    if (port) return Number(port.split("\n")[0]);
    await Bun.sleep(50);
  }
  throw new Error("Headless Chromium did not publish a DevTools endpoint");
}

async function screenshot(session, name) {
  await writeFile(join(output, `${name}.png`), await session.screenshot());
}

async function verifyDesktopSectionKeys(session) {
  await session.evaluate(`document.querySelector('[data-settings-section="9"]').focus()`);
  for (const [key, expected] of [
    ["0", "10"],
    ["]", "1"],
    ["[", "10"],
    ["8", "8"],
    ["]", "9"],
    ["[", "8"],
    ["9", "9"],
  ]) {
    await session.key(key);
    assert.deepEqual(
      await session.evaluate(`({
      selected: document.querySelector('[data-settings-section][aria-current="page"]')?.dataset.settingsSection,
      focused: document.activeElement?.closest('[data-settings-section]')?.dataset.settingsSection
    })`),
      { selected: expected, focused: expected },
      `Settings navigation: ${key}`,
    );
  }
  await session.key("l");
  for (const [key, value] of [
    ["p", "plugins"],
    ["r", "runtime"],
    ["t", "timeline"],
    ["f", "fleet"],
  ]) {
    await session.key(key);
    assert.equal(
      await session.evaluate(
        "document.activeElement?.closest('[data-upgrades-tab-button]')?.dataset.upgradesTabButton",
      ),
      value,
      `Tab focus: ${key}`,
    );
    await session.key("Enter");
    assert.equal(
      await session.evaluate(
        "document.querySelector('[data-upgrades-dashboard]')?.dataset.upgradesTab",
      ),
      value,
      `Tab selection: ${key}`,
    );
  }
  await session.evaluate(
    'globalThis.__fixture.results.push("Trusted Desktop 8/9/0 digits, wrap edges and F/P/R/T + Enter")',
  );
}

async function runScenario(endpoint, origin, mode, compact, family) {
  const session = await CdpSession.connect(endpoint);
  const name = `${compact ? "mobile" : "desktop"}-${family}-${mode}`;
  try {
    const width = compact ? 390 : 1280;
    const height = compact ? 844 : 900;
    await session.open(
      origin,
      {
        width,
        height,
        mac: false,
        localStorage: {
          "cowboy:theme-system-default-v1": "1",
          "cowboy-theme-mode": mode,
          "cowboy:theme-settings": JSON.stringify({
            mode,
            darkThemeId: `${family}-dark`,
            lightThemeId: `${family}-light`,
          }),
        },
        initScript: preload,
      },
      "globalThis.__ready",
    );
    await session.page("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: compact,
    });
    await session.page("Emulation.setTouchEmulationEnabled", {
      enabled: compact,
      maxTouchPoints: compact ? 5 : 1,
    });
    await session.page("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: mode }],
    });
    // One disposable context per scenario, never a signed-in profile.
    const { browserContextIds } = await session.send("Target.getBrowserContexts");
    assert.equal(browserContextIds.length, 1);
    await session.send("Browser.grantPermissions", {
      origin,
      browserContextId: browserContextIds[0],
      permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"],
    });
    await session.evaluate(`import("/fixture.js").then(async m => {
      globalThis.__module = m; globalThis.__fixture = await m.mountUpgradesFixture(${compact}); return true;
    })`);
    assert.equal(
      await session.evaluate("document.documentElement.style.colorScheme"),
      mode,
      "Theme is applied",
    );
    if (!compact) await verifyDesktopSectionKeys(session);
    for (const step of ["desktopSearch", "fleet", "plugins", "runtime", "timeline"]) {
      await session.evaluate(`globalThis.__fixture.${step}()`);
      await session.settle();
      if (step !== "desktopSearch") await screenshot(session, `${name}-${step}`);
    }
    for (const [mode, state] of [
      ["forbidden", "forbidden"],
      ["missing", "controller_unavailable"],
      ["not_implemented", "controller_unavailable"],
      ["html", "controller_unavailable"],
      ["error", "error"],
    ]) {
      await session.evaluate(
        `globalThis.__fixture.unavailable(${JSON.stringify(mode)}, ${JSON.stringify(state)})`,
      );
      await session.settle();
      if (mode === "forbidden" || mode === "html") await screenshot(session, `${name}-${mode}`);
    }
    const result = await session.evaluate("globalThis.__fixture.lifecycle()");
    await session.evaluate("globalThis.__fixture.dispose()");
    result.checks.push(
      await session.evaluate("globalThis.__module.verifyManualProviderControls()"),
    );
    const errors = await session.evaluate("globalThis.__errors");
    assert.deepEqual(errors, [], `${name} console/page errors`);
    const report = { scenario: name, width, height, ...result, errors };
    reports.push(report);
    console.log(JSON.stringify(report));
  } catch (error) {
    await screenshot(session, `${name}-failure`).catch(() => {});
    console.error(await session.evaluate("globalThis.__errors").catch(() => []));
    console.error(await session.evaluate("document.body.innerText.slice(0,2000)").catch(() => ""));
    throw error;
  } finally {
    await session.close();
  }
}

try {
  await build({
    root: new URL("../../../", import.meta.url).pathname,
    configFile: false,
    envDir: false,
    publicDir: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify("development") },
    resolve: {
      dedupe: [
        "@cowboy/state-store",
        "react",
        "react-dom",
        "@mui/material",
        "@mui/icons-material",
        "@emotion/react",
        "@emotion/styled",
      ],
    },
    build: {
      outDir: temporary,
      emptyOutDir: false,
      minify: false,
      rolldownOptions: { output: { codeSplitting: false } },
      lib: {
        entry: new URL("./UpgradesDashboardBrowserConformance.tsx", import.meta.url).pathname,
        formats: ["es"],
        fileName: () => "fixture.js",
      },
    },
  });
  const script = await readFile(join(temporary, "fixture.js"));
  server = serveFixture(({ request }) => {
    const path = new URL(request.url).pathname;
    if (path === "/fixture.js")
      return new Response(script, { headers: { "Content-Type": "text/javascript" } });
    if (path === "/favicon.ico") return new Response(null, { status: 204 });
    if (path === "/")
      return new Response(
        '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body><script>globalThis.__ready=true</script></body>',
        {
          headers: {
            "Content-Type": "text/html",
            "Content-Security-Policy":
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:",
          },
        },
      );
    return new Response("Missing fixture resource", { status: 404 });
  });
  const origin = `http://127.0.0.1:${server.port}`;
  const version = await new Command(browser, {
    args: ["--version"],
    stdout: "piped",
    stderr: "null",
  }).output();
  console.log(new TextDecoder().decode(version.stdout).trim());
  child = new Command(browser, {
    args: [
      "--headless",
      "--no-sandbox",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--remote-debugging-port=0",
      `--user-data-dir=${temporary}/profile`,
      "about:blank",
    ],
    clearEnv: true,
    env: {
      XDG_CACHE_HOME: `${temporary}/cache`,
      XDG_CONFIG_HOME: `${temporary}/config`,
      XDG_DATA_HOME: `${temporary}/data`,
      XDG_RUNTIME_DIR: temporary,
    },
    stdout: "null",
    stderr: "null",
  }).spawn();
  const endpoint = `http://127.0.0.1:${await browserPort()}`;
  for (const compact of [false, true])
    for (const family of ["matrix", "lilac-garden"])
      for (const theme of ["light", "dark"])
        await runScenario(endpoint, origin, theme, compact, family);
  await writeFile(
    join(output, "receipt.json"),
    JSON.stringify({ ok: true, reports }, null, 2) + "\n",
  );
} finally {
  if (child) {
    child.kill();
    await child.status;
  }
  await server?.shutdown();
  await rm(temporary, { recursive: true, force: true });
}
