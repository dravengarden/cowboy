/** Real Desktop palette, disposable Chrome context and fictitious origin.
 * Run against the base for before images, then the redesigned branch for
 * after images plus browser-level (isTrusted) keyboard acceptance.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage, type FixturePage } from "./cdp-fixture";

const endpoint = process.argv[2] ?? "http://127.0.0.1:9222";
const out = process.argv[3] ?? "/tmp/cowboy-palette";
const phase = process.argv[4] ?? "after";
if (!out.startsWith("/")) throw new Error("expected an absolute output directory");
if (phase !== "before" && phase !== "after") throw new Error("expected before or after");
const palette = "[data-desktop-palette]";
const field = `document.querySelector('${palette} input[aria-label="Search"]')`;
const selected = `document.querySelector('${palette} [data-ui-fuzzy-row][aria-selected="true"]')?.dataset.uiFuzzyRow`;
const mode = `document.querySelector('${palette} [data-ui-fuzzy-mode]')?.dataset.uiFuzzyMode`;
const scope = `document.querySelector('${palette} [data-ui-fuzzy-scope][aria-selected="true"]')?.dataset.uiFuzzyScope`;
const preview = `document.querySelector('${palette} [data-ui-fuzzy-preview]')?.textContent`;

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function until(page: FixturePage, expression: string, message: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await page.evaluate<boolean>(`Boolean(${expression})`)) return;
    await Bun.sleep(60);
  }
  throw new Error(message);
}

async function press(page: FixturePage, key: string, modifiers = 0) {
  const special: Record<string, [string, number]> = {
    "[": ["BracketLeft", 219],
    "'": ["Quote", 222],
    Escape: ["Escape", 27],
    Tab: ["Tab", 9],
    Enter: ["Enter", 13],
    "/": ["Slash", 191],
  };
  const [code, keyCode] = special[key] ?? [
    `Key${key.toUpperCase()}`,
    key.toUpperCase().charCodeAt(0),
  ];
  const text = key.length === 1 && modifiers === 0 ? key : undefined;
  const base = {
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
    modifiers,
  };
  await page.send("Input.dispatchKeyEvent", {
    type: text ? "keyDown" : "rawKeyDown",
    ...base,
    ...(text ? { text } : {}),
  });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await Bun.sleep(70);
}

async function resize(page: FixturePage, width: number) {
  await page.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 1050,
    deviceScaleFactor: 1,
    mobile: false,
  });
}

async function shot(page: FixturePage, name: string) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", fromSurface: true });
  const file = join(out, name + ".png");
  await writeFile(file, Buffer.from(data, "base64"));
  console.log(file);
}

async function captureGeometry(page: FixturePage, tier: "wide" | "narrow") {
  const reading = await page.evaluate<{
    width: number;
    height: number;
    rows: number;
    rowHeight: number;
    hasPreview: boolean;
  }>(`(()=>{
    const dialog=document.querySelector('${palette} [role=dialog]');
    const list=dialog.querySelector('[data-palette-results]').getBoundingClientRect();
    const rows=[...dialog.querySelectorAll('[data-palette-index]')];
    const bounds=dialog.getBoundingClientRect();
    return { width:bounds.width,height:bounds.height,
      rows:rows.filter(row=>{const r=row.getBoundingClientRect();return r.top>=list.top&&r.bottom<=list.bottom;}).length,
      rowHeight:rows[0].getBoundingClientRect().height,
      hasPreview:!!dialog.querySelector('[data-ui-fuzzy-preview]')};
  })()`);
  check(
    reading.rows >= 18 && Math.abs(reading.rowHeight - 28) < 1,
    `Density regression: ${JSON.stringify(reading)}`,
  );
  check(
    tier === "wide"
      ? reading.hasPreview && reading.width >= 1100
      : !reading.hasPreview && reading.width <= 710,
    `Width tier regression: ${JSON.stringify(reading)}`,
  );
  return reading;
}

async function trustedInput(page: FixturePage, theme: string) {
  await resize(page, 1200);
  await until(
    page,
    `${field} && document.activeElement === ${field}`,
    "Palette did not retain the search caret",
  );
  // The compact model nickname must never be the only identity available:
  // a rested row hover uses the shared Layer T tooltip with the exact raw ID.
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  const anchor = await page.evaluate<{ x: number; y: number }>(`(()=>{
    const box=document.querySelector('${palette} [data-palette-index="0"] [data-picker-column="model"]').getBoundingClientRect();
    return {x:box.left+box.width/2,y:box.top+box.height/2};
  })()`);
  await Bun.sleep(450);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...anchor });
  await until(
    page,
    'document.querySelector("[role=tooltip]")?.textContent?.includes("gpt-6.2-sol")',
    "Raw model ID missing from Layer T tooltip",
  );
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await page.evaluate(
    `globalThis.paletteTrustedKeys = 0; document.addEventListener("keydown", e=>{if(e.isTrusted)globalThis.paletteTrustedKeys++},true);`,
  );
  await press(page, "j", 2);
  await until(page, `${selected} === "session:palette-1"`, "Trusted Ctrl-J did not move");
  await press(page, "k", 2);
  await until(
    page,
    `${selected} === "session:palette-0" && document.activeElement === ${field}`,
    "Trusted Ctrl-K did not return with Insert focus",
  );
  await press(page, "j");
  await until(
    page,
    `${field}.value === "j" && ${mode} === "insert"`,
    "Bare j was stolen from Insert",
  );
  await press(page, "h", 2);
  await until(page, `${field}.value === ""`, "Trusted Ctrl-H did not clear");
  await press(page, "[", 2);
  await until(page, `${mode} === "normal"`, "Trusted Ctrl-[ did not enter Normal");
  await press(page, "j");
  await until(page, `${selected} === "session:palette-1"`, "Trusted Normal j failed");
  await press(page, "k");
  await until(page, `${selected} === "session:palette-0"`, "Trusted Normal k failed");
  await press(page, "Tab");
  await until(page, `${scope} === "sessions"`, "Trusted Tab did not cycle scope");
  await press(page, "Tab", 8);
  await until(page, `${scope} === "all"`, "Trusted Shift-Tab did not cycle back");
  await press(page, "'");
  await until(page, `${mode} === "labels"`, "Trusted visible labels did not arm");
  await shot(page, `after-labels-${theme}`);
  const target = await page.evaluate<{ id: string; label: string }>(`(()=>{
    const row=[...document.querySelectorAll('${palette} [data-ui-fuzzy-row]')].find(r=>r.getAttribute('aria-selected')!=='true'&&r.querySelector('[data-picker-column="label"] kbd'));
    return {id:row.dataset.uiFuzzyRow,label:row.querySelector('[data-picker-column="label"] kbd').textContent.toLowerCase()};
  })()`);
  for (const letter of target.label) await press(page, letter);
  await until(
    page,
    `${selected} === ${JSON.stringify(target.id)} && ${mode} === "normal"`,
    "Trusted label did not select its row",
  );
  await press(page, "/");
  await until(
    page,
    `${mode} === "insert" && document.activeElement === ${field}`,
    "Trusted / did not enter search",
  );
  await page.send("Input.insertText", { text: "#release" });
  await until(
    page,
    `${preview}?.includes("Verify the artifact")`,
    "Trusted Docs filter did not load excerpt",
  );
  await shot(page, `after-docs-${theme}`);
  await press(page, "h", 2);
  await until(page, `${field}.value === ""`, "Ctrl-H did not clear prefix query");
  await page.send("Input.insertText", { text: ">tr" });
  await until(
    page,
    `${selected} === "command:run-config" && ${preview}?.includes("Choose the model and reasoning effort")`,
    "Trusted command query failed",
  );
  await shot(page, `after-command-${theme}`);
  await press(page, "Enter");
  await until(
    page,
    `!${field} && globalThis.paletteFixture.commandsRun.join(",")==="run-config"`,
    "Trusted Enter executed the wrong command or failed to close",
  );
  // The original launcher contract is one Escape from Insert, restoring the opener.
  await page.evaluate(
    `document.querySelector('[data-palette-fixture-open]').focus(); document.activeElement.click();`,
  );
  await until(
    page,
    `${field} && document.activeElement === ${field}`,
    "Palette did not reopen in Insert",
  );
  await press(page, "Escape");
  await until(
    page,
    `!${field} && document.activeElement?.hasAttribute("data-palette-fixture-open")`,
    "Single Esc or focus restoration regressed",
  );
  const trustedCount = await page.evaluate<number>("globalThis.paletteTrustedKeys");
  check(
    trustedCount === 14 + target.label.length,
    `Expected ${14 + target.label.length} browser-trusted keys, got ${trustedCount}`,
  );
}

await mkdir(out, { recursive: true });
for (const theme of ["light", "dark"]) {
  const page = await openFixturePage(
    endpoint,
    "desktop-palette",
    () => `<!doctype html><script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", "${theme}");
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
</script><script type="module">
import { mountDesktopPaletteFixture } from "/fixture.js";
try { globalThis.paletteFixture = await mountDesktopPaletteFixture(); } catch (error) { globalThis.paletteError = String(error); }
</script>`,
  );
  try {
    const geometry = [];
    for (const [tier, width] of [
      ["wide", 1200],
      ["narrow", 750],
    ] as const) {
      await resize(page, width);
      for (let attempt = 0; attempt < 200; attempt++) {
        const state = await page.evaluate<string>(
          "globalThis.paletteError ?? (document.querySelector('[data-desktop-palette] [data-palette-index]') && globalThis.paletteFixture ? 'ready' : '')",
        );
        if (state === "ready") break;
        if (state) throw new Error(state);
        if (attempt === 199) throw new Error("palette did not mount");
        await Bun.sleep(100);
      }
      await Bun.sleep(500);
      await shot(page, `${phase}-${tier}-${theme}`);
      if (phase === "after") geometry.push({ tier, ...(await captureGeometry(page, tier)) });
    }
    if (phase === "after") {
      await trustedInput(page, theme);
      console.log(
        JSON.stringify({
          ok: true,
          theme,
          browser: page.browser,
          fixture_sha256: page.digest,
          geometry,
          trusted: true,
        }),
      );
    }
  } finally {
    await page.close();
  }
}
