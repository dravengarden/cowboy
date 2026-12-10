/** T13 screenshots of identical hermetic task data at both revisions. */
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";

const [endpoint = "http://127.0.0.1:9222", out = "/tmp/t13-background-dense"] =
  process.argv.slice(2);
await mkdir(out, { recursive: true });
for (const theme of ["light", "dark"]) {
  const page = await openFixturePage(
    endpoint,
    "background-tasks",
    () => `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><script>
  localStorage.setItem("cowboy:theme-system-default-v1", "1");
  localStorage.setItem("cowboy-theme-mode", "${theme}");
  globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
  </script><script type="module">
  window.density = await (await import("/fixture.js")).mountBackgroundDockDensityFixture();
  </script>`,
  );
  try {
    const wait = async (query: string) => {
      for (let i = 0; i < 100; i++) {
        if (await page.evaluate(query)) return;
        await Bun.sleep(100);
      }
      throw new Error("Timed out: " + query);
    };
    await wait("!!window.density");
    for (const [label, width, paneWidth, desktop] of [
      ["desktop-wide", 1440, 1320, true],
      ["desktop-narrow", 1024, 500, true],
      ["mobile-390", 390, 390, false],
    ] as const) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: desktop ? 800 : 844,
        deviceScaleFactor: 1,
        mobile: !desktop,
      });
      await page.evaluate(
        `document.documentElement.style.fontSize = "${desktop ? 10.4 : 16}px"; density.render(${desktop}, ${paneWidth}); true`,
      );
      await wait("!!document.querySelector('[data-background-work-dock]')");
      await Bun.sleep(350);
      const name = `${out}/${label}-${theme}.png`;
      const shot = await page.send("Page.captureScreenshot", { format: "png" });
      await writeFile(name, Buffer.from(shot.data, "base64"));
      console.log(name);
      if (
        desktop &&
        (await page.evaluate("!!document.querySelector('[aria-label=\"Expand background work\"]')"))
      ) {
        // Capture the old manual-unfold state too, then restore the expected
        // initial preference for the next viewport.
        await page.evaluate(
          "document.querySelector('[aria-label=\"Expand background work\"]').click(); true",
        );
        await wait("!!document.querySelector('[data-background-work-row]')");
        await Bun.sleep(250);
        const expanded = await page.send("Page.captureScreenshot", { format: "png" });
        await writeFile(
          `${out}/${label}-${theme}-expanded.png`,
          Buffer.from(expanded.data, "base64"),
        );
        await page.evaluate(
          "document.querySelector('[aria-label=\"Fold background work\"]').click(); true",
        );
      }
    }
    if (await page.evaluate("!!document.querySelector('[data-background-folded]')")) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await page.evaluate(
        'document.documentElement.style.fontSize = "10.4px"; density.render(true, 1320); true',
      );
      const row = '[data-background-work-row][data-work-status="running"]';
      await wait(`!!document.querySelector(${JSON.stringify(row)})`);
      await page.evaluate(`document.querySelector(${JSON.stringify(row)}).focus(); true`);
      const press = async (key: string, code: string, virtual: number) => {
        const base = { key, code, windowsVirtualKeyCode: virtual, nativeVirtualKeyCode: virtual };
        // CDP needs the carriage-return text for a trusted native button
        // activation (keydown alone does not synthesize the keypress/click).
        await page.send("Input.dispatchKeyEvent", {
          type: "keyDown",
          ...base,
          text: key === "Enter" ? "\r" : key,
        });
        await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
      };
      await press("j", "KeyJ", 74);
      await wait("document.activeElement.dataset.workStatus === 'failed'");
      await press("k", "KeyK", 75);
      await wait("document.activeElement.dataset.workStatus === 'running'");
      const focus = await page.send("Page.captureScreenshot", { format: "png" });
      await writeFile(`${out}/desktop-wide-${theme}-focus.png`, Buffer.from(focus.data, "base64"));
      await press("Enter", "Enter", 13);
      await wait("density.selected === 'density-executor'");
      console.log(`${theme}: trusted j/k/Enter dock navigation passed`);
    }
  } finally {
    await page.close();
  }
}
