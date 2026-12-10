/** Trusted input and screenshots against the isolated real Sessions Navigator.
 * Pass --baseline from the pre-change worktree to capture the old focus card. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage, type FixturePage } from "./cdp-fixture";

const [endpoint = "http://127.0.0.1:9222", out = "/tmp/cowboy-sidebar-peek"] =
  process.argv.slice(2);
const baseline = process.argv.includes("--baseline");
await mkdir(out, { recursive: true });
const parent = '[data-desktop-item="sidebar-parent"]';
const info = "[data-ui-context-dock-info]";
const peek = '[data-ui-context-dock-action="gh"]';
const fold = '[data-session-child-fold="sidebar-parent"]';
const active = "document.activeElement";
const hasInfo = `Boolean(document.querySelector('${info}')?.getClientRects().length)`;
const pressed = `document.querySelector('${peek}')?.getAttribute("aria-pressed")`;
const cursor = `${active}?.getAttribute("data-desktop-item")`;
const expanded = `document.querySelector('${fold}')?.getAttribute("aria-expanded")==="true"`;

async function until(page: FixturePage, expression: string, message: string, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    if (await page.evaluate<boolean>(expression)) return;
    await Bun.sleep(30);
  } while (Date.now() < deadline);
  throw new Error(message);
}

/** Keep the same disposable context and origin, but require a new Document.
 * Bundles are deliberately unminified and can reparse slowly on a busy host. */
async function reloadFixture(page: FixturePage) {
  const before = await page.evaluate<number>("performance.timeOrigin");
  const url = await page.evaluate<string>("location.href");
  await page.send("Page.reload", { ignoreCache: true });
  try {
    await until(
      page,
      `performance.timeOrigin!==${before} && !!globalThis.__sidebarFixture`,
      "fixture did not reload",
      20000,
    );
  } catch (error) {
    const observed = await page
      .evaluate(
        "({time:performance.timeOrigin,href:location.href,error:globalThis.__sidebarError,ready:!!globalThis.__sidebarFixture})",
      )
      .catch(() => null);
    console.log(JSON.stringify({ reloadRetry: String(error), observed }));
    // Fetch-intercepted fixture navigations sometimes keep the old realm
    // across Page.reload. A cache-busting same-origin navigation is still
    // a fresh document, and must restore the preference from localStorage.
    const next = new URL(url);
    next.searchParams.set("reload", String(Date.now()));
    await page.send("Page.navigate", { url: next.href });
    await until(
      page,
      `performance.timeOrigin!==${before} && !!globalThis.__sidebarFixture`,
      "same-origin reload failed",
      30000,
    );
  }
}

async function key(page: FixturePage, key: string, code = `Key${key.toUpperCase()}`) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code });
}

async function chord(page: FixturePage, first: string, second: string) {
  await key(page, first);
  await key(page, second);
}

async function click(page: FixturePage, selector: string) {
  const { x, y } = await page.evaluate<{ x: number; y: number }>(
    `(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`,
  );
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
  await page.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
}

async function focusParent(page: FixturePage) {
  await page.evaluate(`__sidebarFixture.host.focus(); document.querySelector('${parent}').focus()`);
  await until(
    page,
    "!!document.querySelector('[data-ui-context-dock][data-ui-context-dock-placement]')",
    "focus dock missing",
  );
}

async function capture(page: FixturePage, theme: string, stage: string) {
  await Bun.sleep(120);
  const shot = await page.send("Page.captureScreenshot", { format: "png" });
  await writeFile(join(out, `${theme}-${stage}.png`), Buffer.from(shot.data, "base64"));
}

for (const theme of ["light", "dark"]) {
  const page = await openFixturePage(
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
  globalThis.__sidebarFixture = await renderDesktopSidebarPreview(false, sessionStorage.getItem("sidebar-peek-example")==="1");
  report = { ok: true };
} catch (error) { globalThis.__sidebarError = String(error); report = { ok: false, error: String(error) }; }
await fetch("/report/${token}", { method: "POST", body: JSON.stringify(report) });
</script>`,
  );
  try {
    assert.equal((await page.report).ok, true);
    await focusParent(page);
    if (baseline) {
      await until(page, `!!document.querySelector('${info}')`, "base focus card missing");
      await capture(page, theme, "before-focus");
      console.log(
        JSON.stringify({ theme, browser: page.browser, digest: page.digest, baseline: true }),
      );
      continue;
    }
    assert.equal(await page.evaluate(hasInfo), false);
    await capture(page, theme, "after-focus");
    await key(page, "j");
    await until(page, `${cursor}==="sidebar-quiet" && !${hasInfo}`, "j must keep the dock slim");
    await key(page, "k");
    await until(page, `${cursor}==="sidebar-parent" && !${hasInfo}`, "k must keep the dock slim");
    // p is a live legacy Order command; gh is deliberately disjoint.
    await key(page, "p");
    await until(
      page,
      "!!document.querySelector('[data-desktop-pinned=true]')",
      "p Order collision not reproduced",
    );
    await key(page, "Escape", "Escape");
    await until(
      page,
      "!document.querySelector('[data-desktop-pinned=true]')",
      "Order mode did not unwind",
    );
    await focusParent(page);
    await chord(page, "g", "h");
    await until(page, `${hasInfo} && ${pressed}==="true"`, "gh did not reveal peek");
    await capture(page, theme, "after-peek");
    await key(page, "j");
    await until(
      page,
      `${cursor}==="sidebar-quiet" && ${hasInfo} && document.querySelector('${info}').textContent.includes("Release notes")`,
      "peek did not follow j",
    );
    await key(page, "k");
    await until(page, `${cursor}==="sidebar-parent" && ${hasInfo}`, "peek did not follow k");
    await chord(page, "g", "h");
    await until(page, `!${hasInfo} && ${pressed}==="false"`, "gh did not close peek");

    // The long-path variant uses the same real product card and injected
    // fixture clipboard. Reload in the same disposable browser context.
    await page.evaluate('sessionStorage.setItem("sidebar-peek-example","1")');
    await page.evaluate(
      `(async()=>{__sidebarFixture.cleanup(); const {renderDesktopSidebarPreview}=await import("/fixture.js"); globalThis.__sidebarFixture=await renderDesktopSidebarPreview(false,true); return true})()`,
    );
    await focusParent(page);
    await key(page, " ", "Space");
    await until(page, "!!document.querySelector('[data-leader-entry=gh]')", "peek missing in Here");
    await capture(page, theme, "which-key");
    await click(page, '[data-leader-entry="gh"]');
    await until(page, `${hasInfo} && ${pressed}==="true"`, "which-key pointer action lost its row");
    await until(
      page,
      `document.querySelector('${info}')?.textContent.includes("opus · high · OVH → Hawk")`,
      "long-path run metadata missing",
    );
    await capture(page, theme, "peek-long-paths");
    const path = await page.evaluate<string>(
      'document.querySelector("[data-sidebar-copy-path=Workspace]").getAttribute("aria-label").slice("Copy Workspace: ".length)',
    );
    await click(page, '[data-sidebar-copy-path="Workspace"]');
    await until(
      page,
      `__sidebarFixture.commands.includes(${JSON.stringify(`copy:${path}`)})`,
      "copy target did not copy the full path",
    );
    assert.equal(await page.evaluate(cursor), "sidebar-parent");

    await reloadFixture(page);
    await focusParent(page);
    await until(page, `${hasInfo} && ${pressed}==="true"`, "peek was not restored after reload");
    await key(page, "Escape", "Escape");
    await until(page, `!${hasInfo} && ${pressed}==="false"`, "first Esc did not close peek");
    await key(page, "Escape", "Escape");
    await until(
      page,
      "!document.querySelector('[data-ui-context-dock]')",
      "second Esc did not dismiss the slim dock",
    );
    await focusParent(page);

    for (const [keys, shouldExpand] of [
      [["z", "a"], true],
      [["h"], false],
      [["l"], true],
      [["z", "c"], false],
      [["z", "o"], true],
      [["z", "a"], false],
    ] as const) {
      for (const stroke of keys) await key(page, stroke);
      await until(page, shouldExpand ? expanded : `!(${expanded})`, `${keys.join("")} fold failed`);
      assert.equal(await page.evaluate(cursor), "sidebar-parent");
    }
    await key(page, "l");
    await until(page, expanded, "l did not expand");
    await capture(page, theme, "expanded-linked-children");
    await key(page, "h");
    await until(page, `!(${expanded})`, "h did not collapse");
    // Real pointer hover still uses staged dwell; the deterministic storm
    // unit suite checks the exact 80/550ms boundaries.
    await page.evaluate("__sidebarFixture.host.focus()");
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1000, y: 700 });
    await Bun.sleep(450);
    const point = await page.evaluate<{ x: number; y: number }>(
      `(() => {const r=document.querySelector('${parent}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    );
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await until(
      page,
      "!!document.querySelector('[data-ui-context-dock=hover]')",
      "pointer slim phase absent",
    );
    assert.equal(await page.evaluate(hasInfo), false);
    await until(page, hasInfo, "pointer dwell did not reveal details");
    await capture(page, theme, "pointer-dwell");
    await click(page, peek);
    await until(page, `${hasInfo} && ${pressed}==="true"`, "pointer toggle did not enable peek");
    await click(page, peek);
    await until(page, `!${hasInfo} && ${pressed}==="false"`, "pointer toggle did not close peek");
    console.log(
      JSON.stringify({
        ok: true,
        theme,
        browser: page.browser,
        digest: page.digest,
        tests:
          "trusted j/k, gh, p collision, Here click, exact path copy, real reload, Escape, za/zo/zc/l/h, staged hover",
        screenshots: out,
      }),
    );
  } finally {
    await page.close();
  }
}
