/** T10: no production API or authentication; disposable fixture context. */
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";
const [endpoint = "http://127.0.0.1:9222", out = "/tmp/t10-background-work"] =
  process.argv.slice(2);
await mkdir(out, { recursive: true });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
for (const theme of ["light", "dark"]) {
  const page = await openFixturePage(
    endpoint,
    "background-tasks",
    () => `<!doctype html><script>
    localStorage.setItem("cowboy:theme-system-default-v1", "1");
    localStorage.setItem("cowboy-theme-mode", "${theme}");
    globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
    </script><script type="module">
    const fixture = await import("/fixture.js");
    window.t10 = fixture.mountBackgroundToolPreview();
    </script>`,
  );
  try {
    const wait = async (expr: string) => {
      for (let i = 0; i < 100; i++) {
        if (await page.evaluate(expr)) return;
        await pause(100);
      }
      throw new Error("Timed out: " + expr);
    };
    await wait("!!window.t10");
    await wait("!!document.querySelector('[data-background-dock-summary=commands]')");
    await page.evaluate(
      "document.querySelector('[data-background-dock-summary=commands]').click(); true",
    );
    await wait("document.querySelector('[data-background-last-line]')?.textContent.includes('28')");
    const row = "[data-background-work-row=native-command]";
    const remote = "[data-background-work-row=remote-command]";
    const click = (selector: string) =>
      page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
    const check = async (expr: string) => {
      if (!(await page.evaluate(expr))) throw new Error(expr);
    };
    await check(
      `document.querySelector('${row} [data-work-title]').textContent.startsWith('make test')`,
    );
    const old = await page.evaluate(
      "document.querySelector('[data-fixture-clear]').getBoundingClientRect().x",
    );
    await page.evaluate("t10.setZero(true)");
    await check("!document.querySelector('[data-background-work-chip-slot] button')");
    if (
      old !==
      (await page.evaluate(
        "document.querySelector('[data-fixture-clear]').getBoundingClientRect().x",
      ))
    )
      throw new Error("Clear control moved");
    await page.evaluate("t10.setZero(false)");
    await wait("!document.querySelector('[data-background-work-chip-slot] button')");
    await click('[aria-label="Fold background work"]');
    await wait("!!document.querySelector('[data-background-work-chip-slot] button')");
    await check("!document.querySelector('[data-background-work-row]')");
    await click('[aria-label="Reveal background work (␣G)"]');
    await pause(300);
    await check(
      "document.querySelector('[data-background-work-dock]').getBoundingClientRect().bottom <= innerHeight",
    );
    await click(remote);
    await wait("!!document.querySelector('[data-background-output-tail]')");
    await check("!!document.querySelector('[data-background-tool-details] [aria-label=Stop]')");
    await page.evaluate("t10.append('first update'); t10.append('second update')");
    await pause(100);
    await check(
      "!document.querySelector('[data-background-last-line]').textContent.includes('second update')",
    );
    await wait(
      "document.querySelector('[data-background-last-line]').textContent.includes('second update')",
    );
    await check(
      "document.querySelector('[data-background-output-tail]').textContent.includes('second update')",
    );
    await page.evaluate("document.querySelector('[data-background-output-tail]').scrollTop = 0");
    await pause(80);
    await page.evaluate("t10.append('while reading earlier lines')");
    await wait(
      "document.querySelector('[data-background-last-line]').textContent.includes('while reading')",
    );
    await check(
      "!document.querySelector('[data-background-output-tail]').textContent.includes('while reading')",
    );
    await page.evaluate(
      "const tail = document.querySelector('[data-background-output-tail]'); tail.scrollTop = tail.scrollHeight",
    );
    await wait(
      "document.querySelector('[data-background-output-tail]').textContent.includes('while reading')",
    );
    await click(remote);
    await check("!document.querySelector('[data-background-tool-details]')");
    for (const root of [10.4, 15.6]) {
      await page.evaluate(
        `document.documentElement.style.setProperty("font-size", "${root}px", "important")`,
      );
      for (const width of [1280, 1920]) {
        await page.send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await click('[aria-label="Fold background work"]');
        await wait("!!document.querySelector('[data-background-work-chip-slot] button')");
        await click('[aria-label="Reveal background work (␣G)"]');
        await wait("!document.querySelector('[data-background-work-chip-slot] button')");
        for (const state of ["row", "expanded", "detail"]) {
          if (state === "expanded") {
            await click(row);
            await wait("!!document.querySelector('[data-background-tool-details]')");
            await check(
              "!document.querySelector('[data-background-tool-details] [aria-label=Stop], [data-background-output-tail]')",
            );
            await check(
              "document.querySelector('[data-background-tool-details]').textContent.includes('native · no live output')",
            );
          }
          if (state === "detail") await page.evaluate("t10.showDetail()");
          await pause(220);
          const name = `${out}/${theme}-${root}-${width}-${state}.png`;
          const shot = await page.send("Page.captureScreenshot", { format: "png" });
          await writeFile(name, Buffer.from(shot.data, "base64"));
          console.log(name);
        }
        await click(row);
        await page.evaluate("t10.showDetail(false)");
      }
    }
  } finally {
    await page.close();
  }
}
