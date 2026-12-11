import { build } from "vite";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveFixture } from "../../../../tools/lib/http-server";
import { Command } from "../../../../tools/lib/command";

const browser = process.argv[2];
const theme = process.argv[3] ?? "light";
const suite = process.argv[4] ?? "spec-review";
const screenshot = process.argv[5];
if (
  !browser?.startsWith("/nix/store/") ||
  !/\/bin\/(firefox|chromium)$/.test(browser) ||
  !["light", "dark"].includes(theme) ||
  !["spec-review", "pinned-docs"].includes(suite)
)
  throw new Error("Pass a pinned browser, light/dark and optional spec-review/pinned-docs suite");
const chromium = browser.endsWith("/bin/chromium");
if (screenshot && !chromium) throw new Error("Screenshot capture requires pinned Chromium");
const dir = await mkdtemp(join(tmpdir(), "cowboy-spec-review-"));
const out = join(dir, "bundle");
const profile = join(dir, "profile");
await mkdir(profile);
let server: ReturnType<typeof serveFixture> | undefined;
let child: ReturnType<Command["spawn"]> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

// The test pauses after opening the real transcript chip. Capture that frame
// in this disposable browser's loopback-only DevTools session.
async function captureScreenshot(path: string) {
  const [port] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n");
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const target = targets.find((target) => target.type === "page");
  if (!target) throw new Error("Fixture page missing for capture");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  try {
    const image = await new Promise<string>((resolve, reject) => {
      socket.onopen = () =>
        socket.send(
          JSON.stringify({ id: 1, method: "Page.captureScreenshot", params: { format: "png" } }),
        );
      socket.onerror = () => reject(new Error("Fixture screenshot socket failed"));
      socket.onmessage = (event) => {
        const reply = JSON.parse(String(event.data));
        if (reply.id !== 1) return;
        if (reply.result?.data) resolve(reply.result.data);
        else reject(new Error("Fixture screenshot failed"));
      };
    });
    await writeFile(path, Buffer.from(image, "base64"));
  } finally {
    socket.close();
  }
}

try {
  await build({
    root: join(process.cwd(), "web"),
    configFile: false,
    logLevel: "error",
    envDir: false,
    publicDir: false,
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
      alias: {
        "@cowboy/provider-ui": join(process.cwd(), "components/provider-ui/src/index.ts"),
        "@cowboy/provider-authoring": join(process.cwd(), "components/provider-authoring/index.ts"),
        "@cowboy/state-store/scope": join(process.cwd(), "components/state-store/owned-scope.ts"),
      },
    },
    build: {
      outDir: out,
      minify: false,
      lib: {
        entry: join(import.meta.dir, "specReviewBrowserConformance.tsx"),
        formats: ["es"],
        fileName: () => "fixture.js",
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const receipt = Promise.withResolvers<{ ok: boolean; tests?: string[]; error?: string }>();
  server = serveFixture(async ({ request }) => {
    const path = new URL(request.url).pathname;
    if (path === "/report" && request.method === "POST") {
      receipt.resolve(await request.json());
      return new Response("ok");
    }
    if (path === "/capture" && request.method === "POST" && screenshot) {
      await captureScreenshot(screenshot);
      return new Response("ok");
    }
    if (path === "/")
      return new Response(
        `<!doctype html><script>
      localStorage.setItem("cowboy:theme-system-default-v1","1");
      localStorage.setItem("cowboy-theme-mode",${JSON.stringify(theme)});
      globalThis.CowboyDeviceProof={proof:async()=>"fixture",resetChallenge(){},install(){}};
      </script><script type="module">
      let result;
      const transport=globalThis.fetch.bind(globalThis);
      const capture=${screenshot ? "async () => { await document.fonts.ready; if (!(await transport('/capture',{method:'POST'})).ok) throw new Error('Screenshot capture failed'); }" : "undefined"};
      try { const f=await import("/fixture.js"); result={ok:true,tests:await f.runSpecReviewBrowserConformance(${suite === "pinned-docs"}, capture)}; }
      catch(e) { result={ok:false,error:String(e),stack:e.stack}; }
      await fetch("/report",{method:"POST",body:JSON.stringify(result)});
      </script>`,
        {
          headers: {
            "Content-Type": "text/html",
            "Content-Security-Policy":
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:",
          },
        },
      );
    if (/^\/[a-zA-Z0-9_.-]+$/.test(path)) {
      const file = Bun.file(join(out, path.slice(1)));
      if (await file.exists()) return new Response(file);
    }
    return new Response("not found", { status: 404 });
  });
  child = new Command(browser, {
    args: [
      ...(chromium
        ? [
            "--headless",
            "--no-sandbox",
            "--disable-gpu",
            screenshot ? "--window-size=1440,900" : "--window-size=1366,768",
            "--no-first-run",
            "--disable-background-networking",
            ...(screenshot ? ["--remote-debugging-port=0"] : []),
            `--user-data-dir=${profile}`,
          ]
        : ["--headless", "--no-remote", "--new-instance", "--profile", profile]),
      `http://127.0.0.1:${server.port}/`,
    ],
    clearEnv: true,
    env: {
      MOZ_HEADLESS: "1",
      MOZ_NO_REMOTE: "1",
      XDG_CACHE_HOME: join(dir, "cache"),
      XDG_RUNTIME_DIR: dir,
    },
    stdout: "null",
    stderr: "null",
  }).spawn();
  void child.status.then(() => receipt.reject(new Error("Browser exited before receipt")));
  timer = setTimeout(() => receipt.reject(new Error("Spec review fixture timed out")), 90000);
  const result = await receipt.promise;
  console.log(JSON.stringify({ suite, theme, browser, ...result }, null, 2));
  if (!result.ok) throw new Error(result.error);
} finally {
  if (timer) clearTimeout(timer);
  if (child) {
    child.kill("SIGTERM");
    await child.status;
  }
  await server?.shutdown();
  await rm(dir, { recursive: true, force: true });
}
