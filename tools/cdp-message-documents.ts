/** Message-document screenshots of the actual Desktop cockpit. Uses the
 * existing isolated App fixture and a disposable Chrome context, no account.
 *
 * bun tools/cdp-message-documents.ts http://127.0.0.1:9222 <absolute-output-dir>
 */
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage, type FixturePage } from "./cdp-fixture.ts";

const [endpoint = "", output] = process.argv.slice(2);
if (!output?.startsWith("/")) throw new Error("expected an absolute output directory");
await mkdir(output, { recursive: true });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(page: FixturePage, expression: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await page.evaluate<boolean>(`Boolean(${expression})`)) return;
    await sleep(50);
  }
  throw new Error(`Timed out: ${expression}`);
}

async function center(page: FixturePage, selector: string) {
  const point = await page.evaluate<{ x: number; y: number } | null>(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)});
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  if (!point) throw new Error(`Missing ${selector}`);
  return point;
}

async function shot(page: FixturePage, path: string) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  await writeFile(path, Buffer.from(data, "base64"));
}

async function hoverDocumentAction(page: FixturePage, selector: string) {
  const caption =
    'document.querySelector("[data-ui-context-dock-caption]")?.textContent === "Open as doc · L"';
  // The dock repositions through ResizeObserver after the stage grows.
  // Read its current hit target rather than moving to a pre-resize box.
  for (let attempt = 0; attempt < 100; attempt++) {
    const point = await page.evaluate<{ x: number; y: number } | null>(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      return node.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    })()`);
    if (point) {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      await sleep(100);
      if (await page.evaluate<boolean>(caption)) return;
    }
    await sleep(100);
  }
  throw new Error("Document action hover did not reveal Open as doc");
}

for (const theme of ["light", "dark"] as const) {
  const page = await openFixturePage(
    endpoint,
    "composer-surfaces",
    () => `<!doctype html><script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", ${JSON.stringify(theme)});
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
</script>`,
  );
  try {
    const tests = await page.evaluate<string[]>(
      'import("/fixture.js").then(f => f.runMessageDocumentBrowserConformance(true))',
    );
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 1600,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitFor(
      page,
      "document.querySelectorAll('[data-cockpit-work-tabs] [data-ui-tab^=\"reply:\"]').length === 3",
    );
    const action = '[data-ui-context-dock="focus"] [data-ui-context-dock-action="L"]';
    await hoverDocumentAction(page, action);
    await sleep(200);
    await shot(page, `${output}/message-action-${theme}.png`);

    const tab = '[data-ui-tab="reply:surface-session:8"] [role="tab"]';
    const point = await center(page, tab);
    for (const type of ["mousePressed", "mouseReleased"])
      await page.send("Input.dispatchMouseEvent", {
        type,
        ...point,
        button: "left",
        clickCount: 1,
      });
    await waitFor(
      page,
      `document.querySelector(${JSON.stringify(tab)})?.getAttribute("aria-selected") === "true" && document.querySelector("[data-ui-doc-review]")`,
    );
    await sleep(300);
    await shot(page, `${output}/message-tabs-${theme}.png`);
    console.log(
      JSON.stringify({ theme, browser: page.browser, fixture_sha256: page.digest, tests, output }),
    );
  } finally {
    await page.close();
  }
}
