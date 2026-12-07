/** Isolated, two-theme prompt pruning acceptance. All product requests are
 * faked or blocked by cdp-fixture; the browser profile is disposable. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage } from "./cdp-fixture.ts";

const [endpoint = "", out = "/tmp/cowboy-pruned-prompts"] = process.argv.slice(2);
await mkdir(out, { recursive: true });
for (const theme of ["light", "dark"] as const) {
  for (const surface of ["desktop", "touch"] as const) {
    const page = await openFixturePage(
      endpoint,
      "composer-surfaces",
      (token) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", "${theme}");
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
globalThis.__pruneStage = "";
globalThis.__pruneStart = false;
</script><script type="module">
let report;
try {
  while (!globalThis.__pruneStart) await new Promise(resolve => setTimeout(resolve, 20));
  const { runPrunedPromptConformance } = await import("/fixture.js");
  const tests = await runPrunedPromptConformance("${surface}", async (stage) => {
    globalThis.__pruneStage = stage;
    await new Promise(resolve => { globalThis.__pruneResume = () => { globalThis.__pruneStage = ""; resolve(); }; });
  });
  report = { ok: true, tests };
} catch (error) { report = { ok: false, error: String(error), stack: error.stack }; }
globalThis.__pruneDone = true;
await fetch("/report/${token}", { method: "POST", body: JSON.stringify(report) });
</script>`,
    );
    try {
      const width = surface === "desktop" ? 1280 : 390;
      const height = surface === "desktop" ? 768 : 844;
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: surface === "touch",
      });
      // Test the actual touch profile, including the native compact editor.
      if (surface === "touch") {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      }
      await page.evaluate("globalThis.__pruneStart = true");
      const deadline = Date.now() + 90_000;
      while (!(await page.evaluate<boolean>("Boolean(globalThis.__pruneDone)"))) {
        if (Date.now() > deadline) throw new Error(`${theme}/${surface}: fixture timed out`);
        const stage = await page.evaluate<string>("globalThis.__pruneStage ?? ''");
        if (stage) {
          await Bun.sleep(350);
          const shot = await page.send("Page.captureScreenshot", { format: "png" });
          await writeFile(
            join(out, `${theme}-${surface}-${stage}.png`),
            Buffer.from(shot.data, "base64"),
          );
          await page.evaluate("globalThis.__pruneResume()");
        } else await Bun.sleep(50);
      }
      const report = await page.report;
      if (report.ok !== true) throw new Error(JSON.stringify(report));
      console.log(JSON.stringify({ theme, surface, browser: page.browser, ...report }));
    } finally {
      await page.close();
    }
  }
  const sidebar = await openFixturePage(
    endpoint,
    "session-fold",
    (token) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", "${theme}");
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
</script><script type="module">
let report;
try {
  const { renderDesktopSidebarPreview } = await import("/fixture.js");
  globalThis.__sidebarFixture = await renderDesktopSidebarPreview();
  report = { ok: true };
} catch (error) { report = { ok: false, error: String(error) }; }
await fetch("/report/${token}", { method: "POST", body: JSON.stringify(report) });
</script>`,
  );
  try {
    await sidebar.send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 640,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const result = await sidebar.report;
    if (result.ok !== true) throw new Error(JSON.stringify(result));
    await Bun.sleep(350);
    const capture = async (stage: string) => {
      const shot = await sidebar.send("Page.captureScreenshot", { format: "png" });
      await writeFile(join(out, `${theme}-sidebar${stage}.png`), Buffer.from(shot.data, "base64"));
    };
    await capture("");
    await sidebar.evaluate(`document.querySelector('[data-ui-choice-menu="Create"]').click()`);
    await Bun.sleep(350);
    const choices = await sidebar.evaluate<string[]>(
      `Array.from(document.querySelectorAll('[data-ui-choice-menu-popup="Create"] [role="menuitem"]'), row => row.textContent)`,
    );
    if (
      choices.length !== 2 ||
      !choices.some((label) => label.includes("Session")) ||
      !choices.some((label) => label.includes("Folder")) ||
      choices.some((label) => /draft/i.test(label))
    ) {
      throw new Error(`Unexpected Sidebar Create options: ${JSON.stringify(choices)}`);
    }
    await capture("-create");
    await sidebar.evaluate(
      `Array.from(document.querySelectorAll('[data-ui-choice-menu-popup="Create"] [role="menuitem"]')).find(row => row.textContent.includes('Session')).click()`,
    );
    await Bun.sleep(250);
    if (
      !(await sidebar.evaluate<boolean>("__sidebarFixture.commands.includes('create:session')"))
    ) {
      throw new Error("Sidebar session creation did not reach the live callback");
    }
    await sidebar.evaluate("__sidebarFixture.render(false)");
    await Bun.sleep(350);
    const mobileDraftActions = await sidebar.evaluate<boolean>(
      `Array.from(__sidebarFixture.host.querySelectorAll('button')).some(row => /new draft|send draft|move to session/i.test(row.getAttribute('aria-label') ?? row.textContent))`,
    );
    if (mobileDraftActions) throw new Error("Mobile Sidebar contains a retired action");
    await capture("-mobile");
    console.log(
      JSON.stringify({ theme, surface: "sidebar", browser: sidebar.browser, ok: true, choices }),
    );
  } finally {
    await sidebar.close();
  }
}
