/** Capture the same isolated gallery before and after widget changes.
 * Usage: bun tools/cdp-widget-gallery.ts http://127.0.0.1:9222 <out-dir>
 */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { openFixturePage } from "./cdp-fixture";

const [endpoint, output] = process.argv.slice(2);
if (!endpoint || !output) throw new Error("expected endpoint and output directory");
const out = resolve(output);
await mkdir(out, { recursive: true });

for (const theme of ["light", "dark"]) {
  for (const surface of ["desktop", "mobile"]) {
    const mobile = surface === "mobile";
    const { width, height, deviceScaleFactor } = mobile
      ? { width: 390, height: 844, deviceScaleFactor: 2 }
      : { width: 1280, height: 900, deviceScaleFactor: 1 };
    const page = await openFixturePage(
      endpoint,
      "widget-gallery",
      () => `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", ${JSON.stringify(theme)});
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
</script><div id="gallery"></div>`,
    );
    try {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor,
        mobile,
      });
      await page.send("Emulation.setTouchEmulationEnabled", {
        enabled: mobile,
        maxTouchPoints: mobile ? 5 : 1,
      });
      await page.send("Emulation.setEmulatedMedia", {
        features: [
          { name: "pointer", value: mobile ? "coarse" : "fine" },
          { name: "hover", value: mobile ? "none" : "hover" },
        ],
      });
      const states = await page.evaluate<string[]>(`(async () => {
        globalThis.gallery = await import("/fixture.js");
        return gallery.states[${JSON.stringify(surface)}];
      })()`);
      for (const state of states) {
        await page.evaluate(`gallery.mount(${JSON.stringify(surface)}, ${JSON.stringify(state)})`);
        const clip = await page.evaluate<{
          x: number;
          y: number;
          width: number;
          height: number;
          scale: number;
        } | null>(`(() => {
          const rect = document.querySelector("[data-widget-gallery-root]")?.getBoundingClientRect();
          if (!rect || rect.width < 1 || rect.height < 1) return null;
          const x = Math.max(0, rect.left), y = Math.max(0, rect.top);
          return { x, y, width: Math.min(innerWidth - x, Math.ceil(rect.width)), height: Math.min(innerHeight - y, Math.ceil(rect.height)), scale: 1 };
        })()`);
        const result = await page.send("Page.captureScreenshot", {
          format: "png",
          fromSurface: true,
          ...(clip && clip.width > 0 && clip.height > 0 ? { clip } : {}),
        });
        const file = `${out}/${surface}-${theme}-${state}.png`;
        await writeFile(file, Buffer.from(result.data, "base64"));
        console.log(file);
      }
    } finally {
      await page.close();
    }
  }
}
