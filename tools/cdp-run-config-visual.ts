/** Visual matrix for the isolated Run Configuration fixture. */
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";
const [endpoint = "http://127.0.0.1:9222", out = "/tmp/t4-run-config/visual", onlyTheme] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
for (const theme of ["light", "dark"].filter((theme) => !onlyTheme || theme === onlyTheme)) {
  const page = await openFixturePage(endpoint, "keyboard-acceptance", () => `<!doctype html><script type="module">
    localStorage.setItem("cowboy:theme-settings", JSON.stringify({ mode: "${theme}" }));
    globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
    const fixture = await import("/fixture.js");
    await fixture.mountRunConfigKeyboardAcceptance();
  </script>`);
  try {
    for (let i = 0; i < 900; i++) {
      if (await page.evaluate("!!document.querySelector('[data-context-picker-inline]')")) break;
      await pause(100);
    }
    if (!await page.evaluate("!!document.querySelector('[data-context-picker-inline]')")) throw new Error("Context not mounted");
    for (const root of [10.4, 13, 15.6]) {
      await page.evaluate(`document.documentElement.style.setProperty("font-size", "${root}px", "important"); document.documentElement.style.setProperty("--cowboy-font-scale", "${root / 16}")`);
      for (const width of [1280, 1512, 1920]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
        for (const state of ["links", "form"]) {
          const open = await page.evaluate<boolean>("!!document.querySelector('[data-new-session-editor]')");
          if (open !== (state === "form")) {
            await page.evaluate(`[...document.querySelectorAll('[data-run-config-header] button')].find(b => b.textContent.includes('Replace / Fork')).click()`);
          }
          await pause(400);
          const geometry = await page.evaluate<{ root: string; row?: number; form: boolean; footer: boolean; theme: string }>(`(() => {
            const selector = '[data-session-destination-row]';
            const row = document.querySelector(selector);
            return { root: getComputedStyle(document.documentElement).fontSize, row: row?.getBoundingClientRect().height, form: !!document.querySelector('[data-new-session-editor]'), footer: !!document.querySelector('[data-new-session-footer]'), theme: getComputedStyle(document.querySelector('[data-run-config-panel]')).color };
          })()`);
          if (geometry.form !== (state === "form") || geometry.footer !== geometry.form || Math.abs((geometry.row ?? 0) - 32 * root / 10.4) > 1) throw new Error(JSON.stringify(geometry));
          const name = `${theme}-${root}-${width}-${state}`;
          const { data } = await page.send("Page.captureScreenshot", { format: "png" });
          await writeFile(`${out}/${name}.png`, Buffer.from(data, "base64"));
          console.log(name, JSON.stringify(geometry));
        }
      }
    }
  } finally {
    await page.close();
  }
}
