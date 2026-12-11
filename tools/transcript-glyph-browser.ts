/** Before/after screenshots and measured geometry from the real Transcript
 * fixture in a disposable, intercepted Chrome context. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage } from "./cdp-fixture";

const [endpoint, out, theme] = process.argv.slice(2);
if (!endpoint || !out || (theme !== "light" && theme !== "dark"))
  throw new Error("usage: endpoint output-dir light|dark");
await mkdir(out, { recursive: true });
const page = await openFixturePage(
  endpoint,
  "transcript-glyphs",
  () => `<!doctype html><script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", ${JSON.stringify(theme)});
</script><script type="module">
const {mountTranscriptGlyphFixture} = await import("/fixture.js");
try { globalThis.fixture = await mountTranscriptGlyphFixture(); }
catch (e) { globalThis.fixtureError = String(e.stack ?? e); }
</script>`,
);
try {
  const deadline = Date.now() + 30_000;
  while (!(await page.evaluate("Boolean(globalThis.fixture || globalThis.fixtureError)"))) {
    if (Date.now() > deadline) throw new Error("transcript fixture mount timeout");
    await Bun.sleep(100);
  }
  const error = await page.evaluate("globalThis.fixtureError ?? null");
  if (error) throw new Error(String(error));
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const measurements = [];
  for (const surface of ["desktop", "mobile"]) {
    const width = surface === "desktop" ? 520 : 390;
    await page.send("Emulation.setDeviceMetricsOverride", {
      width,
      height: surface === "desktop" ? 900 : 920,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (const provider of ["antigravity", "claude-code", "codex"]) {
      const glyphs = await page.evaluate(
        `fixture.render(${JSON.stringify(surface)}, ${JSON.stringify(provider)})`,
      );
      await Bun.sleep(150);
      const screenshot = join(out, `${surface}-${theme}-${provider}.png`);
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      await writeFile(screenshot, Buffer.from(data, "base64"));
      measurements.push({ surface, provider, glyphs, screenshot });
    }
  }
  await writeFile(join(out, `geometry-${theme}.json`), JSON.stringify(measurements, null, 2));
} finally {
  await page.close();
}
