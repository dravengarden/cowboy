/** Trusted-input Move pick geometry and screenshots, in a disposable product fixture.
 * Usage: bun tools/cdp-move-pick-acceptance.ts <loopback CDP endpoint> <absolute output dir>
 */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";

const [endpoint, output] = process.argv.slice(2);
assert(endpoint && output?.startsWith("/"));
await mkdir(output, { recursive: true });

for (const theme of ["light", "dark"]) {
  const page = await openFixturePage(
    endpoint,
    "session-fold",
    () => `<!doctype html><script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", "${theme}");
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };

</script><script type="module">
const { renderMovePickPreview } = await import("/fixture.js");
renderMovePickPreview().then(fixture => { globalThis.movePickFixture = fixture; globalThis.movePickReady = true; }).catch(error => { globalThis.movePickError = String(error); });
</script>`,
  );
  const wait = async (expression: string) => {
    for (let i = 0; i < 600; i++) {
      const error = await page.evaluate<string | undefined>("globalThis.movePickError");
      if (error) throw new Error(error);
      if (await page.evaluate<boolean>(`Boolean(${expression})`)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("Timed out: " + expression);
  };
  const press = async (key: string, code: string, keyCode: number) => {
    const base = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  try {
    await wait("globalThis.movePickReady");
    for (const [size, width] of [
      [10.4, 1280],
      [13, 1512],
      [15.6, 1920],
    ]) {
      await page.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const before = await page.evaluate<number>(`(() => {
        const html = document.documentElement;
        html.style.fontSize = "${size}px";
        html.style.setProperty("--cowboy-font-scale", "${size! / 16}");
        html.style.setProperty("--cowboy-ui-unit", "${size}px");
        document.querySelector('[data-desktop-item="sidebar-parent"]').focus();
        return document.querySelector("[data-desktop-navigator-header]").getBoundingClientRect().height;
      })()`);
      await press("m", "KeyM", 77);
      await wait("document.querySelector('[data-move-pick-strip]')");
      await new Promise((resolve) => setTimeout(resolve, 300));
      const geometry = await page.evaluate<{
        height: number;
        strip: number;
        active: number;
        overlap: boolean;
        status: string;
        outline: string;
        fill: string;
      }>(`(() => {
        const strip = document.querySelector('[data-move-pick-strip]');
        const header = document.querySelector('[data-desktop-navigator-header]');
        return {
          outline: getComputedStyle(document.querySelector('[data-desktop-item="sidebar-parent"]')).outlineStyle,
          fill: getComputedStyle(document.querySelector('[data-desktop-item="sidebar-parent"]')).backgroundColor,
          height: header.getBoundingClientRect().height,
          strip: strip.getBoundingClientRect().height,
          active: document.querySelectorAll('[data-move-pick-label] [data-shortcut-state="active"]').length,
          overlap: strip.getBoundingClientRect().bottom > document.querySelector('[data-move-picking]').getBoundingClientRect().top,
          status: document.querySelector('[data-desktop-status-line]')?.textContent ?? document.body.textContent
        };
      })()`);
      assert(Math.abs(geometry.height - before) < 1, JSON.stringify(geometry));
      assert(!geometry.overlap && geometry.active > 0, JSON.stringify(geometry));
      assert(Math.abs(geometry.strip - (28 * size!) / 10.4) < 1, JSON.stringify(geometry));
      assert.equal(geometry.outline, "dashed", JSON.stringify(geometry));
      assert.equal(geometry.fill, "rgba(0, 0, 0, 0)", JSON.stringify(geometry));
      assert(
        geometry.status.includes("MOVE") && geometry.status.includes("File here"),
        JSON.stringify(geometry),
      );
      const shot = await page.send("Page.captureScreenshot", { format: "png" });
      const file = `${output}/move-pick-${theme}-${size}.png`;
      await writeFile(file, Buffer.from(shot.data, "base64"));
      console.log(JSON.stringify({ theme, size, width, file, ...geometry, status: "MOVE" }));
      if (size === 15.6) {
        const point = await page.evaluate<{ x: number; y: number }>(`(() => {
          const r = document.querySelector('[data-move-pick-strip] button').getBoundingClientRect();
          return {x: r.x + r.width / 2, y: r.y + r.height / 2};
        })()`);
        await page.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          button: "left",
          clickCount: 1,
          ...point,
        });
        await page.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          button: "left",
          clickCount: 1,
          ...point,
        });
      } else await press("Escape", "Escape", 27);
      await wait("!document.querySelector('[data-move-pick-strip]')");
    }
    // The read-only fixture projects the exact folder mutators locally.
    // Pointer files the subject into the nested folder; a pair files it back.
    const subject = '[data-desktop-item="sidebar-parent"]';
    await page.evaluate(`document.querySelector('${subject}').focus()`);
    await press("m", "KeyM", 77);
    await wait("document.querySelector('[data-move-pick-strip]')");
    const choose = await page.evaluate<{ x: number; y: number }>(`(() => {
      const row = document.querySelector('[data-desktop-item="folder:sidebar-release"]');
      const bounds = row.getBoundingClientRect();
      return {x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2};
    })()`);
    await page.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      button: "left",
      clickCount: 1,
      ...choose,
    });
    await page.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      button: "left",
      clickCount: 1,
      ...choose,
    });
    await wait(
      `!document.querySelector('[data-move-pick-strip]') && document.querySelector('${subject}')?.dataset.rowDepth === '2'`,
    );
    await page.evaluate("globalThis.movePickFixture.addPairTargets()");
    await new Promise((resolve) => setTimeout(resolve, 150));
    await page.evaluate(`document.querySelector('${subject}').focus()`);
    await press("m", "KeyM", 77);
    await wait("document.querySelector('[data-move-pick-root] [data-move-pick-label=aa]')");
    await press("a", "KeyA", 65);
    await wait("document.querySelector('[data-move-pick-label=aa] kbd span')");
    await press("Backspace", "Backspace", 8);
    await wait("!document.querySelector('[data-move-pick-label=aa] kbd span')");
    await press("a", "KeyA", 65);
    await press("a", "KeyA", 65);
    await wait(
      `!document.querySelector('[data-move-pick-strip]') && document.querySelector('${subject}')?.dataset.rowDepth === '0'`,
    );
    console.log(
      JSON.stringify({
        theme,
        pointerFolderFile: true,
        keyboardPairFile: true,
        backspaceClears: true,
      }),
    );
  } finally {
    await page.close();
  }
}
