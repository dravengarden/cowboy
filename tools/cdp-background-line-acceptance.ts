import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";
const [
  endpoint = "http://127.0.0.1:9222",
  out = "/srv/storage/fast0/agent/tmp/t26-background-line",
] = process.argv.slice(2);
await mkdir(out, { recursive: true });
for (const theme of ["light", "dark"]) {
  const page = await openFixturePage(
    endpoint,
    "background-tasks",
    () => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><script>
  localStorage.setItem("cowboy:theme-system-default-v1","1"); localStorage.setItem("cowboy-theme-mode","${theme}");
  </script><script type="module">window.line = (await import("/fixture.js")).mountBackgroundLineFixture();</script>`,
  );
  try {
    for (let i = 0; i < 100 && !(await page.evaluate("!!window.line")); i++) await Bun.sleep(100);
    for (const [width, desktop] of [
      [1300, true],
      [640, true],
      [420, true],
      [300, true],
      [390, false],
    ] as const) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 480,
        deviceScaleFactor: 1,
        mobile: !desktop,
      });
      for (const variant of [
        "running",
        "finished",
        "failure",
        "attention",
        "mixed",
        "overflow",
        "acknowledged",
        "focused",
        "hibernated",
        "hibernated-timers",
      ]) {
        await page.evaluate(`line.render(${desktop},${width}, "${variant}"); true`);
        await Bun.sleep(240);
        if (variant === "focused")
          await page.evaluate(
            "document.querySelector('[data-background-line-chip]')?.focus(); true",
          );
        await Bun.sleep(100);
        const shot = await page.send("Page.captureScreenshot", { format: "png" });
        await writeFile(
          `${out}/${desktop ? "desktop" : "mobile"}-${width}-${theme}-${variant}.png`,
          Buffer.from(shot.data, "base64"),
        );
      }
    }
  } finally {
    await page.close();
  }
}
