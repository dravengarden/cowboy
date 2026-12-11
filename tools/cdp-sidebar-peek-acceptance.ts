/** Trusted input and joined-card screenshots against the isolated real Sessions Navigator. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openFixturePage, type FixturePage } from "./cdp-fixture";

const [endpoint = "http://127.0.0.1:9222", out = "/tmp/cowboy-sidebar-peek"] =
  process.argv.slice(2);
await mkdir(out, { recursive: true });
const parent = '[data-desktop-item="sidebar-parent"]';
const folder = '[data-desktop-item="folder:sidebar-cardea"]';
const info = "[data-ui-context-dock-info]";
const peek = "[data-sidebar-peek-toggle]";
const card = "[data-sidebar-peek-card]";
const fold = '[data-session-child-fold="sidebar-parent"]';
const active = "document.activeElement";
const hasInfo = `Boolean(document.querySelector('${info}')?.getClientRects().length && getComputedStyle(document.querySelector('${info}')).visibility==="visible")`;
const pressed = `${active}?.querySelector('${peek}')?.getAttribute("aria-pressed")`;
const cursor = `${active}?.getAttribute("data-desktop-item")`;
const expanded = `document.querySelector('${fold}')?.getAttribute("aria-expanded")==="true"`;
const rowPeekExpanded = (row: string) =>
  `document.querySelector('${row} ${peek}')?.getAttribute("aria-expanded")`;
const hasCard = `Boolean(document.querySelector('${card}'))`;

async function until(page: FixturePage, expression: string, message: string, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do {
    if (await page.evaluate<boolean>(expression)) return;
    await Bun.sleep(30);
  } while (Date.now() < deadline);
  const state = await page.evaluate(
    `(() => {const r=document.activeElement,c=document.querySelector('${card}');return {cursor:r?.dataset.desktopItem,row:r?.getBoundingClientRect().toJSON(),card:c?.getBoundingClientRect().toJSON(),side:c?.dataset.sidebarPeekPlacement,visibility:c&&getComputedStyle(c).visibility,info:c?.querySelector('${info}')?.textContent,sticky:localStorage.getItem("cowboy:sidebar-peek")}})()`,
  );
  throw new Error(`${message}: ${JSON.stringify(state)}`);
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

async function moveTo(page: FixturePage, selector: string) {
  const { x, y } = await page.evaluate<{ x: number; y: number }>(
    `(() => { const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`,
  );
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  return { x, y };
}

async function click(page: FixturePage, selector: string) {
  const { x, y } = await moveTo(page, selector);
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
  await until(page, `!!document.querySelector('${parent} ${peek}')`, "inline focus hint missing");
}

async function capture(page: FixturePage, theme: string, stage: string, sidebarOnly = false) {
  await Bun.sleep(120);
  const clip = sidebarOnly
    ? await page.evaluate(
        `(() => {const r=__sidebarFixture.host.querySelector('[data-desktop-region="sessions.list"]').getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()`,
      )
    : undefined;
  const shot = await page.send("Page.captureScreenshot", {
    format: "png",
    ...(clip ? { clip } : {}),
  });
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
    assert.equal(await page.evaluate(hasInfo), false);
    assert.equal(await page.evaluate(`!!document.querySelector('${card}')`), false);
    await key(page, "j");
    await until(
      page,
      `${cursor}==="sidebar-quiet" && !${hasInfo}`,
      "j must keep the row collapsed",
    );
    await key(page, "k");
    await until(
      page,
      `${cursor}==="sidebar-parent" && !${hasInfo}`,
      "k must keep the row collapsed",
    );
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
    await capture(page, theme, "collapsed", true);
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
    await until(
      page,
      `document.querySelector('${card}')?.dataset.sidebarPeekPlacement==="bottom"`,
      "mid-list card must extend below the title",
    );
    await capture(page, theme, "expanded-mid-list", true);
    // Move through a pointer-transparent part over another row before
    // reaching the copy control. The paint must not admit that row's hint.
    const transparent = await page.evaluate<{ x: number; y: number }>(
      `(() => {const e=document.querySelector('${info}'), r=e.getBoundingClientRect();for(let y=r.top+4;y<r.bottom-4;y+=6){const x=r.left+8,hit=document.elementFromPoint(x,y);if(hit?.closest('[data-desktop-item]')&&!e.contains(hit))return {x,y}}throw Error("no transparent point over sibling")})()`,
    );
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...transparent });
    await Bun.sleep(180);
    assert.equal(await page.evaluate(hasInfo), true, "pointer traversal stole expanded owner");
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
    // Resize the fixture's actual scrollport around the lower visible row.
    // Scroll/resize can legitimately dismiss Layer T, so use the real gh
    // command after settling this new geometry rather than assuming a hover
    // intent survives an artificial viewport change.
    await chord(page, "g", "h");
    await until(page, `!${hasInfo} && ${pressed}==="false"`, "close before positioning bottom row");
    await page.evaluate('__sidebarFixture.placeNearBottom("sidebar-quiet")');
    await chord(page, "g", "h");
    await until(
      page,
      `${cursor}==="sidebar-quiet" && ${hasInfo} && document.querySelector('${card}')?.dataset.sidebarPeekPlacement==="top"`,
      "bottom row must flip its entire card up",
    );
    await capture(page, theme, "expanded-flipped-bottom", true);
    await page.evaluate('__sidebarFixture.host.style.height="640px"');

    await reloadFixture(page);
    await focusParent(page);
    await until(page, `${hasInfo} && ${pressed}==="true"`, "peek was not restored after reload");
    await key(page, "Escape", "Escape");
    await until(page, `!${hasInfo} && ${pressed}==="false"`, "first Esc did not close peek");
    await key(page, "Escape", "Escape");
    await until(
      page,
      `!document.querySelector('${card}') && !document.querySelector('${peek}')`,
      "second Esc did not preserve the old hint dismissal",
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
    // Real pointer hover admits only the inline toggle, even after a long
    // rest. Click is the expansion intent (and moves the keyboard cursor).
    await page.evaluate("__sidebarFixture.host.focus()");
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1000, y: 700 });
    await Bun.sleep(450);
    await moveTo(page, parent);
    await until(
      page,
      `!!document.querySelector('${parent} ${peek}')`,
      "pointer inline hint absent",
    );
    await Bun.sleep(1500);
    assert.equal(await page.evaluate(rowPeekExpanded(parent)), "false");
    assert.equal(await page.evaluate(hasCard), false, "long rested hover expanded Peek");
    assert.equal(await page.evaluate(`${active}===__sidebarFixture.host`), true);
    await capture(page, theme, "hover-collapsed", true);
    await click(page, `${parent} ${peek}`);
    await until(
      page,
      `${cursor}==="sidebar-parent" && ${hasInfo} && ${pressed}==="true"`,
      "pointer toggle did not enable peek on the cursor",
    );
    await capture(page, theme, "toggle-expanded", true);

    // An uncovered sibling gets its own unpressed toggle; it can't steal
    // or close the cursor's card until that toggle is explicitly clicked.
    await Bun.sleep(450);
    await moveTo(page, folder);
    await until(
      page,
      `!!document.querySelector('${folder} ${peek}')`,
      "other row inline hint absent",
    );
    await Bun.sleep(1500);
    assert.equal(await page.evaluate(cursor), "sidebar-parent");
    assert.equal(await page.evaluate(rowPeekExpanded(parent)), "true");
    assert.equal(await page.evaluate(rowPeekExpanded(folder)), "false");
    assert.equal(
      await page.evaluate(
        `document.querySelector('${folder} ${peek}')?.getAttribute("aria-pressed")`,
      ),
      "false",
    );
    assert.equal(await page.evaluate(`document.querySelectorAll('${card}').length`), 1);
    await click(page, `${folder} ${peek}`);
    await until(
      page,
      `${cursor}==="folder:sidebar-cardea" && ${rowPeekExpanded(folder)}==="true" && ${pressed}==="true"`,
      "pointer toggle did not transfer the sticky card and cursor",
    );
    assert.equal(await page.evaluate(`${rowPeekExpanded(parent)}!=="true"`), true);

    // The sticky preference alone must not make hover expand after focus
    // leaves the list. Clicking a collapsed toggle still explicitly opens.
    await page.evaluate("__sidebarFixture.host.focus()");
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1000, y: 700 });
    await Bun.sleep(450);
    await moveTo(page, parent);
    await until(
      page,
      `!!document.querySelector('${parent} ${peek}')`,
      "saved preference lost hover toggle",
    );
    await Bun.sleep(1500);
    assert.equal(await page.evaluate('localStorage.getItem("cowboy:sidebar-peek")'), "1");
    assert.equal(await page.evaluate(rowPeekExpanded(parent)), "false");
    assert.equal(await page.evaluate(hasCard), false, "sticky preference expanded on hover");
    await click(page, `${parent} ${peek}`);
    await until(page, `${hasInfo} && ${pressed}==="true"`, "collapsed sticky toggle did not open");
    await click(page, `${parent} ${peek}`);
    await until(page, `!${hasInfo} && ${pressed}==="false"`, "pointer toggle did not close peek");
    console.log(
      JSON.stringify({
        ok: true,
        theme,
        browser: page.browser,
        digest: page.digest,
        tests:
          "trusted j/k, gh, p collision, Here click, joined mid-list/bottom flip, transparent hover, exact copy, reload, Escape, za/zo/zc/l/h, long collapsed hover, explicit toggle and sticky cursor transfer",
        screenshots: out,
      }),
    );
  } finally {
    await page.close();
  }
}
