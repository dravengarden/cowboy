/** Visual acceptance in a disposable, intercepted browser context. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage } from "./cdp-fixture";
import { reactHookScript } from "./desktop-perf-react-hook";

const [endpoint, out, theme] = process.argv.slice(2);
if (!endpoint || !out || !["light", "dark"].includes(theme ?? ""))
  throw new Error("usage: endpoint output-dir light|dark");
await mkdir(out, { recursive: true });
const page = await openFixturePage(
  endpoint,
  "tool-inspector",
  () => `<!doctype html><script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", ${JSON.stringify(theme)});
${reactHookScript}
</script><script type="module">
const {mountToolDensityFixture, verifyCollapsedShellPreviews} = await import("/fixture.js");
globalThis.verifyCollapsedShellPreviews = verifyCollapsedShellPreviews;
globalThis.fixture = mountToolDensityFixture();
</script>`,
);
try {
  const deadline = Date.now() + 30_000;
  while (!(await page.evaluate("Boolean(globalThis.fixture)"))) {
    if (Date.now() > deadline) throw new Error("fixture mount timeout");
    await Bun.sleep(100);
  }
  const streamingCounts = [];
  for (const desktop of [true, false]) {
    streamingCounts.push(
      await page.evaluate(`fixture.verifyStreamingToolRuns(${desktop}, __reactCounts)`),
    );
    streamingCounts.push(
      await page.evaluate(`fixture.verifyGroupedStreaming(${desktop}, __reactCounts)`),
    );
  }
  const measurements = [];
  const scenarios = [1280, 1920]
    .flatMap((width) => [10.4, 13, 15.6].map((root) => [width, root]))
    .concat([
      [1550, 13],
      [700, 13],
      [390, 13],
    ]);
  for (const [width, root] of scenarios) {
    const desktop = width! > 400;
    await page.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const fixtureWidth = desktop && (width === 1280 || width === 1920) ? width - 40 : width;
    await page.evaluate(`fixture.render(${desktop}, ${root}, ${fixtureWidth})`);
    await Bun.sleep(150);
    const measurement = await page.evaluate(`fixture.measure(${desktop}, ${root})`);
    const screenshot = join(out, `after-${theme}-${width}-${root}.png`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    await writeFile(screenshot, Buffer.from(data, "base64"));
    measurements.push({ width, root, measurement, screenshot });
    if ([1550, 700, 390].includes(width!)) {
      await page.evaluate(`fixture.renderRepeatedTools(${desktop}, ${root}, ${width})`);
      await Bun.sleep(150);
      const repeated = await page.evaluate(`fixture.measureRepeatedTools(${desktop}, ${root})`);
      const repeatedScreenshot = join(out, `after-repeat-${theme}-${width}-${root}.png`);
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      await writeFile(repeatedScreenshot, Buffer.from(data, "base64"));
      measurements.push({ width, root, repeated, screenshot: repeatedScreenshot });
    }
  }
  // Narrow Desktop panes have different requirements from a touch row.
  await page.evaluate("fixture.render(true, 13, 420)");
  await Bun.sleep(100);
  await page.evaluate("fixture.measure(true, 13)");
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await page.evaluate(
    'document.documentElement.style.fontSize="10.4px"; document.documentElement.style.setProperty("--cowboy-ui-unit","10.4px"); void 0',
  );
  await page.evaluate("verifyCollapsedShellPreviews(document.body)");
  console.error("streaming counts", JSON.stringify(streamingCounts));
  console.log(JSON.stringify(measurements, null, 2));
} finally {
  await page.close();
}
