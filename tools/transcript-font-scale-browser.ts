/** Real production SPA font-scale conformance, served only in a private
 * loopback namespace with a fresh browser profile and fictitious backend.
 * Run after just build-web. Browser's minimum font size is real, not CSS.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ChildProcess, Command } from "./lib/command.ts";
import { type FixtureSocket, serveFixture } from "./lib/http-server.ts";
import { providerUiManifestFixture } from "../web/src/providerUiContract.fixture.ts";
import type { ProviderCatalogEntry } from "../components/provider-ui/src/index.ts";

const [browser, theme = "light", minimum = "0", surface = "desktop", mode = "native"] =
  process.argv.slice(2);
const chromium = browser?.endsWith("/bin/chromium");
if (!browser?.startsWith("/nix/store/") || (!chromium && !browser.endsWith("/bin/firefox"))) {
  throw new Error("pass a pinned /nix/store/.../bin/chromium or /bin/firefox");
}
if (
  (theme !== "light" && theme !== "dark") ||
  !["0", "12", "14"].includes(minimum) ||
  (surface !== "desktop" && surface !== "mobile") ||
  !["native", "force-transform"].includes(mode)
) {
  throw new Error(
    "expected theme, minimum font size (0/12/14), surface (desktop/mobile), mode (native/force-transform)",
  );
}

const session = {
  id: "font-scale",
  title: "Font scale fixture",
  provider: "example",
  cwd: "/fixture/project-0",
  machine_id: "hawk",
  status: "busy",
  origin: "web",
};
const manifest = providerUiManifestFixture();
const entry: ProviderCatalogEntry = {
  provider_id: manifest.id,
  provider_version: manifest.version,
  package_digest: `sha256:${"1".repeat(64)}`,
  artifact_digest: `sha256:${"2".repeat(64)}`,
  authentication_scope: "example-auth-v1",
  release_state: "ready",
  publisher: manifest.publisher,
  contract_fingerprint: `sha256:${"3".repeat(64)}`,
  supported_platforms: [],
  manifest,
};
const machine = {
  id: "hawk",
  display_name: "Hawk",
  platform: "linux",
  architecture: "x86_64",
  status: "online",
  components: [],
  capacity: { max_sessions: 20, draining: false },
  active_sessions: 1,
  local: true,
  connected: true,
  schedulable: true,
  workspaces: [{ id: "project-0", display_name: "Fixture", canonical_path: "/fixture/project-0" }],
  plugins: [
    {
      plugin_id: entry.provider_id,
      plugin_kind: "agent_provider",
      plugin_version: entry.provider_version,
      generation_digest: entry.artifact_digest,
      contract_fingerprint: entry.contract_fingerprint,
      state: "active",
      materialization_state: "current",
      replica_state: "current",
      active_session_leases: 1,
    },
  ],
};
const prose = [
  "# Heading",
  "Reading prose with **bold** and `inlineCode` and a long line that ought to wrap regardless of the chosen font scale.",
  "7. List item\n8. Second item",
  "| Key | Value | Notes |\n| --- | --- | --- |\n| Table cell | " +
    "Long table content ".repeat(8) +
    " | " +
    "More content ".repeat(8) +
    " |",
  "```text\nfencedCode\n" + "0123456789".repeat(14) + "\n```",
  "long".repeat(100),
].join("\n\n");
const update = (
  seq: number,
  sessionUpdate: "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk",
  text: string,
  messageId?: string,
) => ({
  seq,
  kind: "update",
  session_id: session.id,
  update: { sessionUpdate, ...(messageId ? { messageId } : {}), content: { type: "text", text } },
});
const timeline = [
  update(1, "user_message_chunk", "Earlier long prompt " + "wrap".repeat(200)),
  update(2, "agent_message_chunk", "Earlier response", "earlier"),
  update(3, "user_message_chunk", "User prompt"),
  update(4, "agent_thought_chunk", "Thinking sample"),
  update(5, "agent_message_chunk", prose, "settled"),
  update(6, "agent_message_chunk", "Streaming prose\n\n```text\npendingCode", "streaming"),
];

function api(path: string): Response {
  if (path === "/api/auth/status")
    return Response.json({
      setup_required: false,
      registration: { enabled: false, mode: "disabled", accepts_registration: false },
      providers: [],
      host_plugins: [],
      me: {
        account: "Font scale fixture",
        user_id: "font-scale-fixture",
        role: "owner",
        auth_enabled: false,
      },
    });
  if (path === "/api/sync/dataset")
    return Response.json({
      schema: "dravengarden.cowboy.product-sync-dataset/v1",
      dataset_id: `dataset-${"a".repeat(64)}`,
      user_id: "font-scale-fixture",
      database_version: 2,
      outbox_contract: "atomic-delta-v1",
    });
  if (path === "/api/plugins")
    return Response.json({ providers: [entry], authentications: [], authentication_executors: [] });
  if (path.endsWith("/bootstrap"))
    return Response.json({
      messages: [
        { type: "snapshot", session_id: session.id, events: timeline, reached_start: true },
      ],
    });
  if (path.endsWith("/question-pages"))
    return Response.json({
      total: 2,
      exact: true,
      pages: [
        { id: 1, title: "Earlier long prompt", ordinal: 1 },
        { id: 3, title: "User prompt", ordinal: 2 },
      ],
      next_before_seq: null,
    });
  if (path === "/api/usage") return Response.json({ providers: [], observed_at_ms: Date.now() });
  return new Response("Isolated fixture", { status: 404 });
}

const dist = resolve("web/dist");
const index = await readFile(join(dist, "index.html"), "utf8");
const built = await Bun.build({
  entrypoints: ["web/src/transcriptFontScaleBrowserConformance.ts"],
  target: "browser",
});
if (!built.success) throw new Error("font scale browser check could not be bundled");
const script = await built.outputs[0]!.text();
const token = crypto.randomUUID();
const report = Promise.withResolvers<unknown>();
const boot = `<script>
localStorage.setItem("cowboy:active", "font-scale");
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", ${JSON.stringify(theme)});
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
globalThis.__fontScaleObserverErrors = [];
globalThis.addEventListener("error", event => {
  if (event.message?.includes("ResizeObserver")) globalThis.__fontScaleObserverErrors.push(event.message);
});

</script>${mode === "force-transform" ? "<style>[data-cowboy-transcript-scale-probe] { zoom: 1 !important; font-size: 16px !important; }</style>" : ""}`;
const check = `<script type="module">
import { runTranscriptFontScaleBrowserConformance } from "/font-scale-fixture.js";
let result;
try {
  const measured = await runTranscriptFontScaleBrowserConformance(${JSON.stringify(surface)}, ${Number(minimum)}, ${mode === "force-transform"});
  result = { ok: measured.errors.length === 0 && globalThis.__fontScaleObserverErrors.length === 0, observerErrors: globalThis.__fontScaleObserverErrors, result: measured };
} catch (error) { result = { ok: false, error: String(error), stack: error?.stack }; }
await fetch("/report/${token}", { method: "POST", body: JSON.stringify(result) });
</script>`;
const sockets = new Set<FixtureSocket>();
const server = serveFixture(async ({ request, accept }) => {
  const url = new URL(request.url);
  const path = url.pathname;
  if (path === "/ws") {
    const { socket, response } = accept({ protocol: "cowboy-sync-v1" });
    sockets.add(socket);
    socket.onclose = () => {
      sockets.delete(socket);
    };
    socket.onopen = () => {
      for (const message of [
        { type: "sessions", sessions: [session] },
        { type: "machines", machines: [machine] },
        { type: "bootstrap_complete" },
      ])
        socket.send(JSON.stringify(message));
    };
    // Bun can deliver open synchronously during accept().
    if (socket.readyState === WebSocket.OPEN) socket.onopen();
    return response;
  }
  if (path === "/fixture/stream" && request.method === "POST") {
    const envelope = update(
      timeline.length + 1,
      "agent_message_chunk",
      "\n" + (url.searchParams.get("marker") ?? "growth"),
      "streaming",
    );
    timeline.push(envelope);
    for (const socket of sockets) socket.send(JSON.stringify({ type: "event", envelope }));
    return new Response("ok");
  }
  if (path === "/fixture/thought" && request.method === "POST") {
    const envelope = update(timeline.length + 1, "agent_thought_chunk", "Live thought paint");
    timeline.push(envelope);
    for (const socket of sockets) socket.send(JSON.stringify({ type: "event", envelope }));
    return new Response("ok");
  }
  if (path.startsWith("/api/")) return api(path);
  if (path === `/report/${token}` && request.method === "POST") {
    report.resolve(await request.json());
    return new Response("ok");
  }
  if (path === "/")
    return new Response(
      index.replace("<head>", "<head>" + boot).replace("</body>", check + "</body>"),
      { headers: { "content-type": "text/html" } },
    );
  if (path === "/font-scale-fixture.js")
    return new Response(script, { headers: { "content-type": "text/javascript" } });
  // Do not register a service worker in this one-build fixture (no update).
  if (path === "/sw.js") return new Response("not found", { status: 404 });
  const file = resolve(dist, "." + path);
  if (file.startsWith(dist + "/") && (await Bun.file(file).exists()))
    return new Response(Bun.file(file));
  return new Response("not found", { status: 404 });
});

const temporary = await mkdtemp(join(tmpdir(), "cowboy-font-scale-"));
const profile = join(temporary, "profile");
const mobile = surface === "mobile";
let child: ChildProcess | undefined;
let deadline: ReturnType<typeof setTimeout> | undefined;
try {
  await mkdir(profile);
  if (chromium) {
    await mkdir(join(profile, "Default"));
    await writeFile(
      join(profile, "Default", "Preferences"),
      JSON.stringify({
        webkit: {
          webprefs: {
            minimum_font_size: Number(minimum),
            minimum_logical_font_size: Number(minimum),
          },
        },
      }),
    );
  } else {
    // Headless Gecko otherwise has no pointer/hover and chooses tablet mode.
    await writeFile(
      join(profile, "user.js"),
      `user_pref("font.minimum-size.x-western", ${minimum});
user_pref("ui.primaryPointerCapabilities", ${mobile ? 1 : 6});
user_pref("ui.allPointerCapabilities", ${mobile ? 1 : 6});
`,
    );
  }
  const env = {
    HOME: temporary,
    MOZ_HEADLESS: "1",
    MOZ_CRASHREPORTER_DISABLE: "1",
    MOZ_NO_REMOTE: "1",
    XDG_CACHE_HOME: join(temporary, "cache"),
    XDG_CONFIG_HOME: join(temporary, "config"),
    XDG_DATA_HOME: join(temporary, "data"),
    XDG_RUNTIME_DIR: temporary,
  };
  const url = `http://127.0.0.1:${server.port}/`;
  child = new Command(browser, {
    args: chromium
      ? [
          "--headless",
          "--no-sandbox",
          "--disable-gpu",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-background-networking",
          "--disable-component-update",
          "--remote-debugging-port=0",
          `--window-size=${mobile ? "390,900" : "1366,900"}`,
          `--blink-settings=primaryPointerType=${mobile ? 2 : 4},availablePointerTypes=${mobile ? 2 : 4},primaryHoverType=${mobile ? 1 : 2},availableHoverTypes=${mobile ? 1 : 2}`,
          `--user-data-dir=${profile}`,
          url,
        ]
      : [
          "--headless",
          "--no-remote",
          "--new-instance",
          "--profile",
          profile,
          "--width",
          mobile ? "390" : "1366",
          "--height",
          "900",
          url,
        ],
    clearEnv: true,
    env,
    stdout: "null",
    stderr: "null",
  }).spawn();
  deadline = setTimeout(
    () => report.reject(new Error("font scale browser conformance timed out")),
    90_000,
  );
  void child.status.then(() => report.reject(new Error("browser exited before report")));
  const result = (await report.promise) as { ok: boolean };
  console.log(
    JSON.stringify(
      {
        browser,
        theme,
        minimum,
        surface,
        mode,
        build_sha256: new Bun.CryptoHasher("sha256").update(index).digest("hex"),
        fixture_sha256: new Bun.CryptoHasher("sha256").update(script).digest("hex"),
        ...result,
      },
      null,
      2,
    ),
  );
  if (!result.ok) process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  if (child) {
    try {
      child.kill();
    } catch {
      /* already exited */
    }
    await child.status;
  }
  await server.shutdown();
  await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
