/** Same-build measurement in a disposable Hawk Chrome context, with the
 * production collector and an intercepted same-origin OTLP endpoint. */
import { writeFile } from "node:fs/promises";
import { openFixturePage, type FixturePage } from "./cdp-fixture.ts";

const [endpoint, output, mode] = process.argv.slice(2);
if (!endpoint || !output) throw new Error("Pass the loopback CDP endpoint and an output JSON path");

const metrics = {
  switch_median_ms: 12,
  frame_gap_p95_ms: 17,
  long_tasks: 1,
  input_delay_median_ms: 4,
  stream_frame_gap_p95_ms: 17,
  stream_long_tasks: 1,
};
type Metric = keyof typeof metrics;
type Values = Record<Metric, number>;
type Trial = Values & { enabled: boolean; uploads: number; switch_uploads: number };

const METRICS = Object.keys(metrics) as Metric[];
const CONTROL_PAIRS = 16;
const PAIRED_TRIALS = 24;

function quantile(values: number[], fraction: number): number {
  if (values.length === 0) throw new Error("No measurements");
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  return sorted[lower]! + (sorted[Math.ceil(position)]! - sorted[lower]!) * (position - lower);
}

function interval(values: number[]): [number, number] {
  // Repeatable bootstrap of paired median differences.
  let seed = 1717;
  const medians = Array.from({ length: 4000 }, () =>
    quantile(
      values.map(() => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return values[Math.floor((seed / 2 ** 32) * values.length)]!;
      }),
      0.5,
    ),
  );
  return [quantile(medians, 0.025), quantile(medians, 0.975)];
}

const PROMPT_FIELD =
  "[data-desktop-region='prompt.composer'] [contenteditable='true'], [data-desktop-region='prompt.composer'] textarea";

async function focusPromptForTyping(page: FixturePage): Promise<void> {
  const normal = await page.evaluate<boolean>(`(() => {
    const field = document.querySelector(${JSON.stringify(PROMPT_FIELD)});
    if (!field) throw new Error("Prompt did not mount");
    field.focus({ preventScroll: true });
    return document.activeElement?.matches("[data-vim-command-sink][data-vim-mode='normal']") === true;
  })()`);
  // Focusing a Vim Normal editor now lands on its command sink, not the
  // editing DOM. Enter Insert with the same trusted i a user would press,
  // outside the sampled typing keys. Do not disable Vim to pass the fixture.
  if (normal) {
    const key = { key: "i", code: "KeyI", windowsVirtualKeyCode: 73, nativeVirtualKeyCode: 73 };
    await page.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      ...key,
      text: "i",
      unmodifiedText: "i",
    });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    if (
      await page.evaluate<boolean>(
        `document.activeElement?.matches(${JSON.stringify(PROMPT_FIELD)}) === true`,
      )
    )
      return;
    await Bun.sleep(25);
  }
  throw new Error("Prompt did not enter its editable typing surface");
}

async function keyboard(page: FixturePage): Promise<number> {
  await focusPromptForTyping(page);
  await page.evaluate(`(() => {
    const field = document.activeElement;
    if (!field?.matches(${JSON.stringify(PROMPT_FIELD)})) throw new Error("Prompt lost focus before typing");
    globalThis.fixtureInputAbort?.abort();
    globalThis.fixtureInputAbort = new AbortController();
    globalThis.fixtureInputDelays = [];
    field.addEventListener("keydown", event => {
      if (event.isTrusted) fixtureInputDelays.push(performance.now() - event.timeStamp);
    }, { signal: fixtureInputAbort.signal });
    cowboyPerf.checkCapture();
    return true;
  })()`);
  for (const key of "synthetic prompt edit text") {
    await page.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      text: key,
      unmodifiedText: key,
    });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key });
    await Bun.sleep(25);
  }
  const samples = await page.evaluate<number[]>("(fixtureInputAbort.abort(), fixtureInputDelays)");
  if (samples.length < 20) throw new Error(`Prompt accepted only ${samples.length} trusted events`);
  return quantile(samples, 0.5);
}

async function uiResponse(page: FixturePage): Promise<void> {
  await page.evaluate(`(() => {
    const row = document.querySelector("[data-desktop-item]");
    if (!(row instanceof HTMLElement)) throw new Error("No session row for UI response");
    row.focus();
    return true;
  })()`);
  await page.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: " ",
    code: "Space",
    text: " ",
  });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space" });
  await Bun.sleep(650);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
}

async function checkAdditionalOperations(page: FixturePage): Promise<string[]> {
  await page.evaluate(`(cowboyPerf.setPilot(true), cowboyPerf.observeUploadInstruments(), true)`);
  await page.evaluate("cowboyPerf.switchSessions(1)");
  await uiResponse(page);
  await keyboard(page);
  await page.evaluate(`(document.addEventListener("keydown", () => {
    const end = performance.now() + 65;
    while (performance.now() < end) {}
  }, { capture: true, once: true }), true)`);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "x", text: "x" });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "x" });
  for (let event = 0; event < 24; event++) {
    await page.send("Input.insertText", { text: "x" });
    await Bun.sleep(45);
  }
  await page.evaluate("cowboyPerf.stream(4500)");
  let instruments: string[] = [];
  for (let attempt = 0; attempt < 32; attempt++) {
    await page.evaluate("cowboyPerf.checkCapture()");
    await Bun.sleep(125);
    instruments = await page.evaluate<string[]>("cowboyPerf.uploadInstruments()");
    if (
      ["prompt_input", "prompt_long_input", "transcript_stream", "ui_response"].every((name) =>
        instruments.includes(`cowboy.client.performance.${name}.duration`),
      )
    )
      return instruments;
  }
  throw new Error(`Prompt/stream fixture omitted instruments: ${instruments.join(", ")}`);
}

async function trial(page: FixturePage, enabled: boolean): Promise<Trial> {
  await page.evaluate(`cowboyPerf.setPilot(${enabled})`);
  const before = await page.evaluate<number>("cowboyPerf.uploads()");
  const switchRun = await page.evaluate<{
    result: number[];
    p95FrameMs: number;
    longTasks: number;
  }>(
    `cowboyPerf.measure(async () => {
      const first = await cowboyPerf.switchSessions(4);
      cowboyPerf.checkCapture();
      const second = await cowboyPerf.switchSessions(4);
      cowboyPerf.checkCapture();
      return [...first, ...second];
    })`,
  );
  const switchUploads = (await page.evaluate<number>("cowboyPerf.uploads()")) - before;
  await page.evaluate("cowboyPerf.switchSessions(1)");
  await page.evaluate(
    `globalThis.trialStream = cowboyPerf.measure(() => cowboyPerf.stream(4400)); true`,
  );
  await uiResponse(page);
  const input = await keyboard(page);
  const streamRun = await page.evaluate<{ p95FrameMs: number; longTasks: number }>("trialStream");
  // A real idle deadline is intentionally opportunistic. Give the same short,
  // untimed settling window to both arms without forcing an idle timeout.
  for (let check = 0; check < 3; check++) {
    await page.evaluate("cowboyPerf.checkCapture()");
    await Bun.sleep(125);
  }
  const uploads = (await page.evaluate<number>("cowboyPerf.uploads()")) - before;
  if (enabled ? uploads === 0 : uploads !== 0) {
    throw new Error(`Expected ${enabled ? "at least one" : "zero"} pilot requests, got ${uploads}`);
  }
  await page.evaluate("cowboyPerf.setPilot(false)");
  return {
    enabled,
    uploads,
    switch_uploads: switchUploads,
    switch_median_ms: quantile(switchRun.result, 0.5),
    frame_gap_p95_ms: switchRun.p95FrameMs,
    long_tasks: switchRun.longTasks,
    input_delay_median_ms: input,
    stream_frame_gap_p95_ms: streamRun.p95FrameMs,
    stream_long_tasks: streamRun.longTasks,
  };
}

const page = await openFixturePage(
  endpoint,
  "desktop-perf",
  (token) => `<!doctype html>
<meta name="cowboy-web-build" content="cowboy-v1796290000000">
<script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", "light");
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
</script><script type="module">
let result;
try { const { runDesktopPerfFixture } = await import("/fixture.js"); await runDesktopPerfFixture(); result = {ok:true}; }
catch(error) { result = {ok:false, error:String(error)}; }
await fetch("/report/${token}", {method:"POST", body:JSON.stringify(result)});
</script>`,
  {
    "/api/telemetry/v1/metrics": { type: "application/x-protobuf", body: new Uint8Array() },
  },
);

try {
  const mounted = await Promise.race([
    page.report,
    Bun.sleep(30_000).then(() => {
      throw new Error("Performance fixture failed to mount");
    }),
  ]);
  if (mounted?.ok !== true) throw new Error(JSON.stringify(mounted));
  await page.send("Page.bringToFront");
  const initial = await page.evaluate<{ online: boolean; visible: boolean; idle: boolean }>(
    `({online: navigator.onLine, visible: document.visibilityState === "visible", idle: typeof requestIdleCallback === "function"})`,
  );
  if (!initial.online) {
    // The disposable browser may only have loopback. Every app request is
    // still intercepted, but the collector needs the browser's online state.
    await page.send("Network.overrideNetworkState", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }
  if (
    !(await page.evaluate(
      "navigator.onLine && document.visibilityState === 'visible' && typeof requestIdleCallback === 'function'",
    ))
  ) {
    throw new Error(`Chrome cannot run the pilot's idle scheduler: ${JSON.stringify(initial)}`);
  }
  if (mode === "--operations-only") {
    const instruments = await checkAdditionalOperations(page);
    const receipt = { fixture_sha256: page.digest, browser: page.browser, instruments };
    await writeFile(output, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(JSON.stringify(receipt));
  } else {
    const testedInstruments = await checkAdditionalOperations(page);
    await page.evaluate("cowboyPerf.setPilot(false)");
    await page.evaluate("cowboyPerf.switchSessions(8)");
    const warmup = await trial(page, true);
    console.error(`Validated ${warmup.uploads} pilot uploads before timing`);
    const control: [Trial, Trial][] = [];
    const comparison: [Trial, Trial][] = [];
    for (let i = 0; i < CONTROL_PAIRS; i++) {
      control.push([await trial(page, false), await trial(page, false)]);
      if ((i + 1) % 4 === 0) console.error(`Completed ${i + 1}/${CONTROL_PAIRS} off/off pairs`);
    }
    for (let i = 0; i < PAIRED_TRIALS; i++) {
      const first = await trial(page, i % 2 !== 0);
      const second = await trial(page, !first.enabled);
      comparison.push(first.enabled ? [second, first] : [first, second]);
      if ((i + 1) % 4 === 0) console.error(`Completed ${i + 1}/${PAIRED_TRIALS} off/on pairs`);
    }
    const results = Object.fromEntries(
      METRICS.map((metric) => {
        const noise = Math.max(
          ...interval(control.map(([a, b]) => b[metric] - a[metric])).map(Math.abs),
        );
        const differences = comparison.map(([off, on]) => on[metric] - off[metric]);
        const confidence = interval(differences);
        const limit = metrics[metric];
        const pass = noise <= limit && confidence[1] <= limit;
        return [metric, { noise, limit, delta: quantile(differences, 0.5), confidence, pass }];
      }),
    );
    const overlappingTrials = comparison.filter(([, on]) => on.switch_uploads > 0).length;
    const switchCaptureExercised = overlappingTrials >= PAIRED_TRIALS / 2;
    const passed = switchCaptureExercised && Object.values(results).every((item) => item.pass);
    const receipt = {
      schema: "cowboy.desktop-performance-ab/v1",
      passed,
      browser: page.browser,
      fixture_sha256: page.digest,
      warmup,
      tested_instruments: testedInstruments,
      control_pairs: control,
      comparison_pairs: comparison,
      overlap: { trials: overlappingTrials, required: PAIRED_TRIALS / 2 },
      results,
    };
    await writeFile(output, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(
      JSON.stringify({ passed, browser: page.browser, overlap: receipt.overlap, results }),
    );
    if (!passed) process.exitCode = 1;
  }
} finally {
  await page.close();
}
