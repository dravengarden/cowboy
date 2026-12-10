// Run only against a local, disposable WebKitWebDriver / MiniBrowser.
// The microbenchmark checks detector cost and real trusted-input upload;
// it does not substitute for the full product Chrome A/B or Apple-device lab.
import { readFile, writeFile } from "node:fs/promises";

const [endpoint, output] = process.argv.slice(2);
if (!endpoint?.startsWith("http://127.0.0.1:") || !output)
  throw new Error("Pass a loopback WebKitWebDriver endpoint and a receipt path");
const built = await Bun.build({
  entrypoints: ["web/src/webkitStallBrowserFixture.ts"],
  target: "browser",
  format: "iife",
});
if (!built.success || !built.outputs[0]) throw new Error("WebKit fixture build failed");
const bundle = await built.outputs[0].arrayBuffer();
const hash = new Bun.CryptoHasher("sha256").update(bundle).digest("hex");
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    if (new URL(request.url).pathname === "/fixture.js")
      return new Response(bundle, { headers: { "Content-Type": "text/javascript" } });
    return new Response(
      '<!doctype html><meta name="cowboy-web-build" content="cowboy-v123"><input id="trigger"><div id="result"></div><div id="host"></div><script src="/fixture.js"></script>',
      { headers: { "Content-Type": "text/html" } },
    );
  },
});
async function request<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const response = await fetch(endpoint + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    ...(body !== undefined && {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok)
    throw new Error(`WebDriver ${path}: ${response.status} ${await response.text()}`);
  return ((await response.json()) as { value: T }).value;
}
interface Trial {
  enabled: boolean;
  observed: number;
  uploads: number;
  uiUploads: number;
  uiBegun: number;
  frameP95: number;
  timerP95: number;
  gaps50: number;
  idle: string;
  visible: string;
}
async function noise() {
  const loadavg = (await readFile("/proc/loadavg", "utf8")).trim();
  const cpu = (await readFile("/proc/pressure/cpu", "utf8")).trim();
  return {
    loadavg,
    cpu,
    valid: Number(loadavg.split(" ")[0]) < 4 && Number(/some avg10=([\d.]+)/.exec(cpu)?.[1]) <= 5,
  };
}
let session: string | undefined;
try {
  const caps = await request<{ sessionId: string; capabilities: Record<string, unknown> }>(
    "/session",
    { capabilities: { alwaysMatch: { browserName: "MiniBrowser" } } },
  );
  session = `/session/${caps.sessionId}`;
  await request(`${session}/url`, { url: server.url.href });
  const element = await request<Record<string, string>>(`${session}/element`, {
    using: "css selector",
    value: "#trigger",
  });
  const id = element["element-6066-11e4-a52e-4f735466cecf"];
  if (!id) throw new Error("No WebDriver input element");
  const start = await noise();
  const trials: Trial[] = [];
  for (const enabled of [false, true, true, false, false, true, true, false, false, true]) {
    await request(`${session}/execute/sync`, {
      script: "window.currentTrial=webkitStallTrial(arguments[0]); return true;",
      args: [enabled],
    });
    await Bun.sleep(250);
    await request(`${session}/element/${id}/value`, { text: "x", value: ["x"] });
    const trial = await request<Trial>(`${session}/execute/async`, {
      script:
        "const done=arguments[arguments.length-1];currentTrial.then(done,e=>done({error:String(e)}));",
      args: [],
    });
    if (
      trial.enabled !== enabled ||
      trial.visible !== "visible" ||
      (enabled
        ? trial.observed < 1 || trial.uploads < 1 || trial.uiUploads < 1 || trial.uiBegun !== 1
        : trial.uploads !== 0 || trial.uiUploads !== 0)
    ) {
      throw new Error(`Incomplete fixture: ${JSON.stringify(trial)}`);
    }
    trials.push(trial);
    console.log(JSON.stringify(trial));
  }
  const end = await noise();
  const medianDelta = (key: "frameP95" | "timerP95" | "gaps50") => {
    const deltas: number[] = [];
    for (let i = 0; i < trials.length; i += 2) {
      const a = trials[i]!,
        b = trials[i + 1]!;
      deltas.push(a.enabled ? a[key] - b[key] : b[key] - a[key]);
    }
    return deltas.sort((a, b) => a - b)[2]!;
  };
  const pairedMedianDelta = {
    frameP95: medianDelta("frameP95"),
    timerP95: medianDelta("timerP95"),
    gaps50: medianDelta("gaps50"),
  };
  const verdict =
    !start.valid || !end.valid
      ? "invalid"
      : pairedMedianDelta.frameP95 <= 17 &&
          pairedMedianDelta.timerP95 <= 4 &&
          pairedMedianDelta.gaps50 <= 0
        ? "microbench_pass"
        : "microbench_fail";
  await writeFile(
    output,
    JSON.stringify(
      {
        schema: "cowboy.webkit-stall-ab/v1",
        verdict,
        fixture_sha256: hash,
        browser: caps.capabilities.browserVersion,
        start,
        end,
        trials,
        pairedMedianDelta,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(JSON.stringify({ verdict, pairedMedianDelta, output }));
  if (verdict !== "microbench_pass") process.exitCode = 1;
} finally {
  if (session) await request(session, undefined, "DELETE").catch(() => {});
  server.stop();
}
