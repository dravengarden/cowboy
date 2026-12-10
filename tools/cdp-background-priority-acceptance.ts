/** T17 product-themed screenshots of identical, isolated fixtures at base
 * and task revisions. No production endpoint, login or real shell commands. */
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";

const [endpoint = "http://127.0.0.1:9222", out = "/tmp/t17-background-priority"] =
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
      for (let i = 0; i < 120; i++) {
        if (await page.evaluate(query)) return;
        await Bun.sleep(100);
      }
      throw Error("Timed out: " + query);
    };
    const screenshot = async (name: string) => {
      await Bun.sleep(350);
      const shot = await page.send("Page.captureScreenshot", { format: "png" });
      const file = `${out}/${name}-${theme}.png`;
      await writeFile(file, Buffer.from(shot.data, "base64"));
      console.log(file);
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
        `document.documentElement.style.fontSize = "${desktop ? 10.4 : 16}px"; density.render(${desktop}, ${paneWidth}); density.setPriorityScenario("mixed"); true`,
      );
      await wait("!!document.querySelector('[data-background-work-dock]')");
      await screenshot(`mixed-${label}`);
      const hasGroup =
        desktop &&
        (await page.evaluate(
          "!!document.querySelector('[data-background-dock-summary=commands]')",
        ));
      if (hasGroup) {
        // Trusted keys, not synthetic event() approximations of Enter.
        const summary = "[data-background-dock-summary=commands]";
        await page.evaluate(`document.querySelector('${summary}').focus(); true`);
        const press = async (key: string, code: string, virtual: number) => {
          const base = { key, code, windowsVirtualKeyCode: virtual, nativeVirtualKeyCode: virtual };
          await page.send("Input.dispatchKeyEvent", {
            type: "keyDown",
            ...base,
            text: key === "Enter" ? "\r" : key,
          });
          await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
        };
        await press("Enter", "Enter", 13);
        await wait("document.querySelectorAll('[data-background-work-row]').length === 6");
        await screenshot(`mixed-${label}-expanded`);
        await press("h", "KeyH", 72);
        await wait("document.querySelectorAll('[data-background-work-row]').length === 3");
        await press("l", "KeyL", 76);
        await wait("document.querySelectorAll('[data-background-work-row]').length === 6");
        await press("h", "KeyH", 72);
        await wait("document.querySelectorAll('[data-background-work-row]').length === 3");
        console.log(`${label} ${theme}: trusted Enter/l/h passed`);
      }
      if (
        !desktop &&
        (await page.evaluate(
          "!!document.querySelector('[data-background-dock-summary=commands-mobile]')",
        ))
      ) {
        // Show the rail's trailing summary card as well as the default lead.
        await page.evaluate(
          "document.querySelector('[data-background-dock-summary=commands-mobile]').scrollIntoView({block:'nearest', inline:'end'}); true",
        );
        await screenshot(`mixed-${label}-commands`);
      }
      await page.evaluate('density.setPriorityScenario("sync"); true');
      await wait("document.querySelectorAll('[data-tool-status=failed]').length === 2");
      await screenshot(`sync-failures-${label}`);
    }
  } finally {
    await page.close();
  }
}
