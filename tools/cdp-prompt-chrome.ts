/** Trusted-input acceptance for the fixed Prompt footer / transcript dock.
 * Usage: bun tools/cdp-prompt-chrome.ts http://127.0.0.1:<port> <output-dir>
 * Real Chrome, isolated origin/context, no live Controller or account. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage } from "./cdp-fixture.ts";

const [endpoint = "", out = "/tmp/cowboy-prompt-chrome"] = process.argv.slice(2);
await mkdir(out, { recursive: true });
for (const theme of ["light", "dark"] as const) {
  const page = await openFixturePage(
    endpoint,
    "composer-surfaces",
    (token) => `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<script>
localStorage.setItem("cowboy:theme-system-default-v1","1");
localStorage.setItem("cowboy-theme-mode",${JSON.stringify(theme)});
globalThis.CowboyDeviceProof={proof:async()=>"fixture",resetChallenge(){},install(){}};
</script><script type="module">
let result;
try {
  const {mountPromptChromePreview}=await import("/fixture.js");
  globalThis.promptChrome=await mountPromptChromePreview();
  result={ok:true};
} catch(error){result={ok:false,error:String(error.stack||error)};}
await fetch("/report/${token}",{method:"POST",body:JSON.stringify(result)});
</script>`,
  );
  const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
  const footer = q("[data-composer-delivery]");
  const cache = '[data-composer-action="cache-glance"]';
  const compact = '[data-dock-action="compact"] button';
  const clear = '[data-dock-action="clear"] button';
  const send = '[data-composer-action="send"]';
  const wait = async (expression: string, label: string) => {
    const deadline = Date.now() + 8_000;
    while (Date.now() < deadline) {
      if (await page.evaluate<boolean>(`Boolean(${expression})`)) return;
      await Bun.sleep(70);
    }
    throw new Error(
      `${theme} timed out: ${label}; ${await page.evaluate("document.body.innerText.slice(0,600)")}`,
    );
  };
  const point = async (selector: string) =>
    page.evaluate<{ x: number; y: number }>(
      `(()=>{const r=${q(selector)}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`,
    );
  const click = async (selector: string) => {
    const position = await point(selector);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent", {
        type,
        ...position,
        button: "left",
        clickCount: 1,
      });
    }
  };
  const key = async (key: string, code: string, virtual: number, modifiers = 0) => {
    const base = {
      key,
      code,
      windowsVirtualKeyCode: virtual,
      nativeVirtualKeyCode: virtual,
      modifiers,
    };
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  const shot = async (name: string) => {
    await Bun.sleep(200);
    const image = await page.send("Page.captureScreenshot", { format: "png" });
    await writeFile(join(out, `${theme}-${name}.png`), Buffer.from(image.data, "base64"));
  };
  try {
    const mounted = await page.report;
    assert(mounted.ok, JSON.stringify(mounted));
    assert(
      await page.evaluate<boolean>('matchMedia("(hover: hover)").matches'),
      "Use a headed Chrome with a real fine pointer (e.g. an isolated Xvfb)",
    );
    const actions = await page.evaluate<string[]>(
      `Array.from(${footer}.querySelectorAll("button"),b=>b.dataset.composerAction)`,
    );
    assert.deepEqual(actions, ["save-draft", "cache-glance", "send"]);
    assert(
      await page.evaluate<boolean>(`
      (()=>{const a=${q(compact)},b=${q(clear)};return !a.disabled&&a.textContent.includes("31%")&&a.closest('[data-dock-context-management]')===b.closest('[data-dock-context-management]')&&a.getBoundingClientRect().right<=b.getBoundingClientRect().left&&Math.abs(a.getBoundingClientRect().top-b.getBoundingClientRect().top)<1;})()
    `),
    );
    const geometry = await page.evaluate(
      `[...${footer}.querySelectorAll("button"),${q(compact)},${q(clear)}].map(b=>b.getBoundingClientRect().toJSON())`,
    );
    await shot("footer-dock");

    await page.send("Page.bringToFront");
    // Layer T admits a rested, real mouse hover only after the interaction
    // cooldown. It cannot push a new focus plane.
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 8, y: 8 });
    await Bun.sleep(500);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...(await point(cache)) });
    const tooltip = q('[data-ui-layer-t][data-ui-tooltip-density="card"]');
    await wait(`${tooltip}?.textContent.includes("Prompt Cache")`, "structured cache tooltip");
    const text = await page.evaluate<string>(`${tooltip}.textContent`);
    for (const expected of [
      "Warm",
      "Strategy",
      "Idle renewal · 1h (Provider default)",
      "Window",
      "Idle 1m · 59m left",
      "Last turn",
      "#16880 · 76.8% cached",
      "Click to inspect strategy & metrics",
    ])
      assert(text.includes(expected), text);
    assert.deepEqual(
      await page.evaluate(
        `[...${footer}.querySelectorAll("button"),${q(compact)},${q(clear)}].map(b=>b.getBoundingClientRect().toJSON())`,
      ),
      geometry,
      "cache tooltip never reflows its anchors",
    );
    await wait(
      `${tooltip} && getComputedStyle(${tooltip}).opacity === "1"`,
      "settled tooltip paint",
    );
    const capture = await page.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: false,
      captureBeyondViewport: false,
    });
    assert(capture.data, "Chrome must return the visible tooltip screenshot");
    assert(
      await page.evaluate<boolean>(`Boolean(${tooltip})`),
      "Screenshot must not dismiss the hovered tooltip",
    );
    await writeFile(join(out, `${theme}-cache-tooltip.png`), Buffer.from(capture.data, "base64"));
    await click(cache);
    const panel = q("[data-run-config-panel]");
    await wait(panel, "cache click opens Run Configuration");
    await wait(q("[data-prompt-cache-card]"), "Context strategy and metrics inspector");
    await key("Escape", "Escape", 27);
    await wait(`!${panel}`, "inspector dismissed");

    for (const [state, label, status] of [
      ["expiring", "4m", "Expiring"],
      ["cold", "Cold", "Cold"],
    ] as const) {
      await page.evaluate(`promptChrome.setCache("${state}")`);
      await wait(
        `${q(cache)}?.dataset.cacheGlanceStatus==="${status}"&&${q(cache)}.textContent.includes("${label}")`,
        state,
      );
      await shot(state);
    }
    await page.evaluate('promptChrome.setCache("unsupported")');
    await wait(`!${q(cache)}`, "no cache state, no reserved dot slot");
    await page.evaluate('promptChrome.setCache("warm")');
    await wait(`${q(cache)}?.dataset.cacheGlanceStatus==="Warm"`, "restore warm metrics");

    for (const action of [compact, clear]) {
      await click(action);
      const confirm = q('[data-ui-overlay="confirm"]');
      await wait(confirm, "dock opens the existing confirmation");
      assert.equal(
        await page.evaluate("document.querySelectorAll('[data-ui-overlay=\"confirm\"]').length"),
        1,
      );
      await key("Escape", "Escape", 27);
      await wait(`!${confirm}`, "single confirmation dismissed");
    }
    // Actual modifier chords remain available from either focus owner. CDP
    // is trusted keyboard input but deliberately not a claim about OS IME.
    const mac = await page.evaluate<boolean>("/Mac/.test(navigator.platform)");
    const mod = mac ? 4 : 2;
    for (const region of ["prompt.composer", "conversation.transcript"]) {
      const owner = q(`[data-desktop-region="${region}"]`);
      for (const [chord, code, virtual, title] of [
        [">", "Period", 190, "Compact conversation?"],
        ["L", "KeyL", 76, "Clear conversation?"],
      ] as const) {
        await page.evaluate(`${owner}.focus()`);
        await key(chord, code, virtual, mod | 8);
        const confirm = q('[data-ui-overlay="confirm"]');
        await wait(
          `${confirm}?.textContent.includes(${JSON.stringify(title)})`,
          `${region} ${title}`,
        );
        await key("Escape", "Escape", 27);
        await wait(`!${confirm}`, "chord confirmation dismissed");
      }
    }
    // A new, unbranched conversation still offers a real fork through
    // Lineage; the global leader uses the same session operation.
    const branches = "[data-desktop-branch-switcher] button";
    await click(branches);
    const lineage = q('[role="dialog"][aria-label="Branches & lineage"]');
    await wait(lineage, "lineage on a fresh conversation");
    await key("f", "KeyF", 70);
    await wait(`${panel} && ${q("[data-new-session-editor]")}`, "lineage New fork opens the form");
    await click('[data-run-config-header] button[aria-label^="Close"]');
    await wait(`!${panel}`, "fork dismissed");
    for (const region of ["prompt.composer", "conversation.transcript"]) {
      await page.evaluate(`${q(`[data-desktop-region="${region}"]`)}.focus()`);
      await key("k", "KeyK", 75, mac ? 4 : 1);
      await key("t", "KeyT", 84);
      await key("f", "KeyF", 70);
      await wait(
        `${panel} && ${q("[data-new-session-editor]")}`,
        `${region} leader TF opens the same fork form`,
      );
      await click('[data-run-config-header] button[aria-label^="Close"]');
      await wait(`!${panel}`, "leader fork dismissed");
    }
    await page.evaluate("promptChrome.setBusyQueue()");
    await wait(`${q(send)}?.getAttribute("aria-label").includes("Queue")`, "busy prompt");
    await click(send);
    const picker = q("[data-delivery-picker]");
    await wait(`${picker}?.textContent.includes("Run next · queue first")`, "busy priority menu");
    const rows = await page.evaluate<string[]>(
      `Array.from(${picker}.querySelectorAll('[data-delivery-command]'),b=>b.textContent)`,
    );
    for (const expected of [
      "Steer now",
      "Run next · queue first",
      "Queue at end",
      "Queue & pause drain",
      "Save to Draft",
    ])
      assert(
        rows.some((row) => row.includes(expected)),
        rows.join("; "),
      );
    await shot("delivery");
    await key("Escape", "Escape", 27);
    await wait(`!${picker}`, "delivery dismissed");
    console.log(
      JSON.stringify({
        ok: true,
        theme,
        browser: page.browser,
        fixture_sha256: page.digest,
        actions,
        rows,
        screenshots: out,
      }),
    );
  } catch (error) {
    await shot("failure").catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}
