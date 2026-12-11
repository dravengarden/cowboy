/** Trusted-key acceptance of the one rename transaction on the real App.
 * No product connections: the fixture owns all sessions, folders and drafts.
 * Usage: bun tools/cdp-rename-acceptance.ts <loopback CDP> <out> light|dark desktop|touch
 */
import { mkdir, writeFile } from "node:fs/promises";
import { openFixturePage } from "./cdp-fixture";

const [
  endpoint = "http://127.0.0.1:9222",
  out = "/tmp/cowboy-rename",
  theme = "light",
  surface = "desktop",
] = process.argv.slice(2);
if (!["light", "dark"].includes(theme) || !["desktop", "touch"].includes(surface))
  throw new Error("invalid theme or surface");
await mkdir(out, { recursive: true });

const page = await openFixturePage(
  endpoint,
  "rename",
  () => `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<script>
localStorage.setItem("cowboy:theme-system-default-v1", "1");
localStorage.setItem("cowboy-theme-mode", "${theme}");
globalThis.CowboyDeviceProof = { proof: async () => "fixture", resetChallenge() {}, install() {} };
globalThis.__errors = [];
addEventListener("error", e => __errors.push(String(e.message)));
addEventListener("unhandledrejection", e => __errors.push(String(e.reason?.stack ?? e.reason)));
</script>`,
);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const results: string[] = [];
const row = (key: string) => `[data-desktop-item="${key}"]`;
const slot = (key: string, surface = "sidebar") =>
  `[data-rename-key="${key}"][data-rename-surface="${surface}"]`;
const session = "rename-session";
const folder = "folder:rename-folder";
const draft = "draft:rename-draft";
const input = "[data-rename-input]";
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const visible = (selector: string) =>
  `(!!${q(selector)}?.getClientRects().length && getComputedStyle(${q(selector)}).visibility==="visible" && !${q(selector)}?.closest("[hidden],[aria-hidden=true]"))`;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function until(expression: string, label: string, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await page.evaluate<boolean>(`Boolean(${expression})`)) return;
    await sleep(40);
  }
  throw new Error(
    `Timed out: ${label}; focus=${await page.evaluate("document.activeElement?.outerHTML.slice(0,400)")}; errors=${await page.evaluate("JSON.stringify(__errors)")}`,
  );
}
async function key(value: string) {
  const special: Record<string, [string, number]> = {
    " ": ["Space", 32],
    Enter: ["Enter", 13],
    Escape: ["Escape", 27],
    ArrowRight: ["ArrowRight", 39],
    ArrowLeft: ["ArrowLeft", 37],
  };
  const [code, keyCode] = special[value] ?? [
    `Key${value.toUpperCase()}`,
    value.toUpperCase().charCodeAt(0),
  ];
  const base = { key: value, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode };
  await page.send("Input.dispatchKeyEvent", {
    type: value.length === 1 ? "keyDown" : "rawKeyDown",
    ...base,
    ...(value.length === 1 ? { text: value } : {}),
  });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(60);
}
async function click(selector: string, button = "left") {
  await until(visible(selector), selector);
  await until(
    `(() => {const e=${q(selector)}, r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))})()`,
    `hit target ${selector}`,
  );
  const { x, y } = await page.evaluate<{ x: number; y: number }>(`(() => {
    const r = ${q(selector)}.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (surface === "touch") {
    await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    for (const type of ["mousePressed", "mouseReleased"])
      await page.send("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
  }
  await sleep(120);
}
async function focus(selector: string) {
  await until(visible(selector), selector);
  await page.evaluate(`${q(selector)}.focus({preventScroll:true})`);
  await until(`document.activeElement === ${q(selector)}`, `focus ${selector}`);
}
async function shot(name: string) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  await writeFile(`${out}/${surface}-${theme}-${name}.png`, Buffer.from(data, "base64"));
}
const height = (selector: string) =>
  page.evaluate<number>(`${q(selector)}.getBoundingClientRect().height`);
const text = (selector: string) => page.evaluate<string>(`${q(selector)}?.textContent ?? ""`);
const count = () => page.evaluate<number>("renameFixture.writes.length");
const type = (text: string) => page.send("Input.insertText", { text });

async function editing(titleSelector: string, original: string) {
  const field = `${titleSelector} ${input}`;
  await until(`document.activeElement === ${q(field)}`, `inline input in ${titleSelector}`);
  check(
    await page.evaluate("!document.querySelector('[role=dialog]')"),
    "inline rename must not mount a modal",
  );
  const actual = await page.evaluate<{
    value: string;
    start: number;
    end: number;
    mode: string;
  }>(`(() => {
    const e = ${q(field)};
    return {value:e.value,start:e.selectionStart,end:e.selectionEnd,mode:e.dataset.vimInputMode};
  })()`);
  check(
    actual.value === original && actual.start === 0 && actual.end === original.length,
    `full selection of ${original}: ${JSON.stringify(actual)}`,
  );
  check(actual.mode === "insert", "rename starts in Vim Insert");
  await until(`${q("[data-desktop-mode-badge]")}?.textContent === 'INSERT'`, "visible Insert mode");
  check(
    await page.evaluate(`(() => {
    const title = ${q(titleSelector)}, field = ${q(field)};
    const a = getComputedStyle(title), b = getComputedStyle(field);
    const frame = field.closest("[data-rename-frame]") || field;
    return ["fontSize","fontFamily","fontWeight","fontStyle","lineHeight"].every(k=>a[k]===b[k]) && getComputedStyle(frame).boxShadow.includes("inset");
  })()`),
    "inline title retains typography and a clip-safe focus perimeter",
  );
  if (await page.evaluate(`${q(titleSelector)}.hasAttribute('data-rename-row-slot')`)) {
    check(
      await page.evaluate(`(() => {
        const frame = ${q(field)}.closest("[data-rename-frame]");
        return frame && frame.querySelector('[data-rename-action=save]') &&
          frame.querySelector('[data-rename-action=cancel]') &&
          !document.querySelector('[data-ui-context-dock][aria-label="Rename actions"]');
      })()`),
      "sidebar rename owns its local Save/Cancel hints",
    );
  } else
    await until(
      "!![...document.querySelectorAll('[data-ui-context-dock]')].find(e=>e.textContent.includes('Save')&&e.textContent.includes('Cancel'))",
      "tab rename ContextDock hints",
    );
}
async function startItem(keyName: string, original: string, surfaceName = "sidebar") {
  const owner = surfaceName === "tab" ? `[data-desktop-tab="${keyName}"]` : row(keyName);
  const title = slot(keyName, surfaceName);
  await focus(owner);
  const before = await height(owner);
  const titleBefore = await page.evaluate<number[]>(
    `(() => {const r=${q(title)}.getBoundingClientRect();return [r.left,r.top,r.height,r.width]})()`,
  );
  await key("i");
  await editing(title, original);
  check((await height(owner)) === before, `row/tab height changed for ${keyName}`);
  const titleAfter = await page.evaluate<number[]>(
    `(() => {const r=${q(title)}.getBoundingClientRect();return [r.left,r.top,r.height,r.width]})()`,
  );
  if (surfaceName === "tab")
    check(
      titleBefore.every((value, index) => Math.abs(value - titleAfter[index]!) < 0.25),
      `tab title geometry changed for ${keyName}`,
    );
  else
    check(
      await page.evaluate(`(() => {
        const owner = ${q(owner)}, frame = ${q(title)}.querySelector("[data-rename-frame]");
        const r=owner.getBoundingClientRect(), f=frame.getBoundingClientRect();
        return Math.abs(f.right-(r.right-parseFloat(getComputedStyle(owner).paddingRight)))<1 &&
          f.top>=r.top && f.bottom<=r.bottom+0.5;
      })()`),
      `full-width row frame for ${keyName}`,
    );
  return { owner, title };
}

async function cancelWithSidebarPeek() {
  await focus(row(session));
  const peek = "[data-sidebar-peek-toggle]";
  const peekInfo = "[data-ui-context-dock-info]";
  await key("g");
  await key("h");
  await until(
    `${q(peek)}?.getAttribute('aria-pressed') === 'true' && ${visible(peekInfo)}`,
    "sticky sidebar Peek before inline rename",
  );
  const beforeCancel = await count();
  await startItem(session, "Saved session");
  check(
    await page.evaluate(
      `!${visible(peekInfo)} && !${visible(peek)} && !document.querySelector("[data-sidebar-peek-footer]")`,
    ),
    "Rename field owns its actions, not the expanded Peek card",
  );
  for (const char of ["j", "k", "i", "r"]) await key(char);
  check(await page.evaluate(`${q(input)}.value === 'jkir'`), "list keys must type in Insert");
  await key("Escape");
  await until(`!${q(input)}`, "Esc cancels");
  check(
    (await count()) === beforeCancel && (await text(slot(session))) === "Saved session",
    "cancel cannot write",
  );
  await until(
    `${q(peek)}?.getAttribute('aria-pressed') === 'true' && ${visible(peekInfo)}`,
    "field Escape restores the row without closing its sticky Peek",
  );
  await key("Escape");
  await until(
    `${q(peek)}?.getAttribute('aria-pressed') === 'false' && !${visible(peekInfo)}`,
    "Normal Escape closes only the sidebar Peek",
  );
  results.push(
    "Escape cancels without a write; item verbs type in Insert; sticky Peek unwinds after rename",
  );
}

async function pointerAndLongTitle() {
  const original = "Saved session";
  const long =
    "Construct a workspace with a deliberately long title and edit every part without resizing the row";
  const save = "[data-rename-action=save]";
  const cancel = "[data-rename-action=cancel]";
  const before = await count();
  await startItem(session, original);
  await type(long);
  await click(cancel);
  await until(`!${q(input)}`, "in-frame pointer Cancel");
  check(
    (await count()) === before && (await text(slot(session))) === original,
    "pointer cancel doesn't save on blur",
  );
  await startItem(session, original);
  await type(long);
  await click(save);
  await until(
    `${q(slot(session))}?.textContent===${JSON.stringify(long)} && !${q("[data-rename-pending]")}`,
    "in-frame pointer Save",
  );
  await startItem(session, long);
  await key("ArrowRight");
  check(
    await page.evaluate(`(() => {
      const f=${q(input)};
      return f.selectionStart===f.value.length && f.scrollLeft>0;
    })()`),
    "trusted caret reaches the end of a long name by scrolling inside the field",
  );
  await shot("long-title-end");
  await key("Escape");
  await until(`!${q(input)}`, "cancel long title edit");
  await startItem(session, long);
  await type(original);
  await key("Enter");
  await until(
    `${q(slot(session))}?.textContent===${JSON.stringify(original)} && !${q("[data-rename-pending]")}`,
    "restore short title",
  );
  results.push("in-frame pointer Save/Cancel and native caret scrolling for long names");
}

async function forcedNarrowFrame() {
  // The real cockpit can explicitly reopen its Navigator below the normal
  // 240-design-px minimum. Exercise that route at the actual default scale.
  await startItem(session, "Retained typed name");
  await type("Construct");
  await key("Enter");
  await until(
    `${q(slot(session))}?.textContent==='Construct' && !${q("[data-rename-pending]")}`,
    "short title stored",
  );
  await page.evaluate(`(() => {
    const root=document.documentElement;
    root.style.fontSize="65%";
    root.style.setProperty("--cowboy-font-scale","0.65");
    root.style.setProperty("--cowboy-ui-unit","10.4px");
  })()`);
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: 760,
    height: 768,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await until("innerWidth===760", "narrow viewport");
  await focus(`[data-desktop-tab="${session}"]`);
  await key(" ");
  await key("r");
  await editing(slot(session), "Construct");
  check(
    await page.evaluate(`(() => {
      const f=${q(input)}, frame=f.closest("[data-rename-frame]");
      const bounds=frame.getBoundingClientRect();
      const item=frame.closest("[data-desktop-item]").getBoundingClientRect();
      const sidebar=frame.closest("[data-desktop-pane='sessions']").getBoundingClientRect();
      const buttons=[...frame.querySelectorAll("[data-rename-action]")];
      return sidebar.width<240 && bounds.top>=item.top && bounds.bottom<=item.bottom+0.5 &&
        buttons.length===2 && buttons.every(button=>{
          const r=button.getBoundingClientRect();
          return r.width>0 && r.left>=bounds.left && r.right<=bounds.right+0.5 &&
            getComputedStyle(button.querySelector("[data-rename-caption]")).display==="none" &&
            button.querySelector("[data-ui-keycap]").dataset.shortcutState!=="inactive";
        });
    })()`),
    "forced-narrow Navigator yields captions but retains both complete keycaps inside the frame",
  );
  await key("ArrowRight");
  check(
    await page.evaluate(`${q(input)}.selectionStart===9 && ${q(input)}.scrollLeft===0`),
    "short stored title remains visible at its end in the forced-narrow frame",
  );
  await shot("forced-narrow");
  const writes = await count();
  await type(" changed");
  await click("[data-rename-action=cancel]");
  await until(`!${q(input)}`, "forced-narrow pointer Cancel");
  check(
    (await count()) === writes && (await text(slot(session))) === "Construct",
    "no cancel write",
  );
  await page.send("Emulation.setDeviceMetricsOverride", {
    width: 1366,
    height: 768,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await until(visible(row(draft)), "restored Navigator");
  results.push(
    "explicitly reopened 760px cockpit: full-width title, both in-frame keycaps, no overlap",
  );
}

async function desktopFlow() {
  const tab = `[data-desktop-tab="${session}"]`;
  await until(visible(tab), "App work tab", 30_000);
  // Lead the exact same Rename Session command through the real palette.
  // A 1366px Desktop initially folds its Navigator.
  if (await page.evaluate(visible(row(session)))) await click("[data-ui-sidebar-toggle] button");
  await focus(tab);
  await key(" ");
  await key("k");
  await until(visible("[data-desktop-palette] input"), "command palette");
  await type(">Rename Session");
  await until(
    "document.querySelector('[data-desktop-palette]')?.textContent.includes('Rename Session')",
    "Rename Session palette command",
  );
  await key("Enter");
  await editing(slot(session), "Rename me");
  check(await page.evaluate(visible(row(session))), "palette must reveal the sidebar row");
  await key("Escape");
  await until(`!${q(input)}`, "cancel palette rename");
  results.push("palette rename reveals sidebar; Esc restores");

  await startItem(session, "Rename me");
  await shot("session-inline");
  await page.evaluate("renameFixture.held=true");
  await type("Saved session");
  await key("Enter");
  await until(
    `!${q(input)} && ${q(slot(session))}?.textContent.includes('Saved session') && ${q(slot(session))}?.querySelector('[data-rename-pending]')`,
    "optimistic name and pending state",
  );
  await until("renameFixture.writes.length > 0", "durable rename sent");
  await page.evaluate("renameFixture.ack()");
  await until(`!${q("[data-rename-pending]")}`, "exact acknowledgement clears pending");
  results.push(
    "session I/Enter in place, stable row, full-width editor, optimistic then acknowledged",
  );

  await pointerAndLongTitle();
  await cancelWithSidebarPeek();

  await startItem(folder, "Fixture folder");
  await shot("folder-inline");
  await type("Saved folder");
  await key("Enter");
  await until(
    `${q(slot(folder))}?.textContent === 'Saved folder' && !${q("[data-rename-pending]")}`,
    "folder ack",
  );

  await startItem(draft, "Fixture draft");
  await shot("draft-inline");
  await type("Saved draft");
  await key("Enter");
  await until(
    `${q(slot(draft))}?.textContent === 'Saved draft' && !${q("[data-rename-pending]")}`,
    "draft ack",
  );
  results.push("folder and draft I/Enter inline; stable row geometry");

  await startItem(session, "Saved session", "tab");
  await shot("tab-inline");
  await type("Tab name");
  await key("Escape");
  await until(`!${q(input)}`, "tab cancel");
  check((await text(slot(session, "tab"))) === "Saved session", "tab cancel restores");
  await startItem(session, "Saved session", "tab");
  await type("Tab renamed");
  await key("Enter");
  await until(
    `${q(slot(session, "tab"))}?.textContent==='Tab renamed' && !${q("[data-rename-pending]")}`,
    "tab ack",
  );
  await click(tab, "right");
  await until(visible("[role=menu]"), "tab context menu");
  await page.evaluate(
    "[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent.includes('Rename')).click()",
  );
  await editing(slot(session, "tab"), "Tab renamed");
  await key("Escape");
  results.push("tab I and menu rename in place; Enter saves, Esc restores");

  await startItem(session, "Tab renamed");
  await type("Blur renamed");
  await focus(row(folder));
  await until(
    `${q(slot(session))}?.textContent === 'Blur renamed' && !${q("[data-rename-pending]")}`,
    "blur saves",
  );
  await startItem(session, "Blur renamed");
  const beforeEmpty = await count();
  await type("   ");
  await key("Enter");
  await until(`!${q(input)}`, "empty closes");
  check(
    (await count()) === beforeEmpty && (await text(slot(session))) === "Blur renamed",
    "empty reverts without write",
  );
  results.push("blur saves; whitespace reverts");

  await startItem(session, "Blur renamed");
  const beforeIme = await count();
  await page.send("Input.imeSetComposition", { text: "新", selectionStart: 1, selectionEnd: 1 });
  await key("Enter");
  check(
    (await page.evaluate(`!!${q(input)}`)) && (await count()) === beforeIme,
    "composition Enter must not save",
  );
  await page.send("Input.insertText", { text: "新标题" });
  await sleep(300);
  await key("Enter");
  await until(
    `${q(slot(session))}?.textContent === '新标题' && !${q("[data-rename-pending]")}`,
    "committed IME title",
  );
  results.push("IME candidate Enter cannot commit rename");

  await startItem(session, "新标题");
  await page.evaluate("renameFixture.rejectNext=true");
  await type("Retained typed name");
  await key("Enter");
  await until(
    `${q(slot(session))}?.textContent === '新标题' && ${q("[data-rename-failure]")}?.textContent.includes('Retained typed name')`,
    "refusal reverts and keeps authored text",
  );
  await shot("refusal");
  await page.evaluate(
    "[...document.querySelectorAll('[data-rename-failure] button')].find(e=>e.textContent==='Retry').click()",
  );
  await editing(slot(session), "Retained typed name");
  await key("Enter");
  await until(
    `${q(slot(session))}?.textContent === 'Retained typed name' && !${q("[data-rename-failure]")} && !${q("[data-rename-pending]")}`,
    "retry acknowledges",
  );
  results.push("addressed refusal reverts; Retry restores exact authored text");
  await forcedNarrowFrame();
  await draftTabFlow();
}

async function draftTabFlow() {
  await click(row(draft));
  const draftTab = `[data-desktop-tab="${draft}"]`;
  await until(visible(draftTab), "open Draft tab");
  // A Draft has the same metadata transaction from its workspace tab as
  // from the Navigator; the document authoring surface stays mounted.
  await startItem(draft, "Saved draft", "tab");
  await shot("draft-tab-inline");
  await type("Draft tab name");
  await key("Enter");
  await until(
    `${q(slot(draft, "tab"))}?.textContent === 'Draft tab name' && !${q("[data-rename-pending]")}`,
    "draft tab ack",
  );
  results.push("Draft workspace tab renames in place without a dialog");
}

async function mobileFlow() {
  await until(
    "!!document.querySelector('[data-desktop-item=rename-session]')",
    "mobile App",
    30_000,
  );
  if (!(await page.evaluate(visible(row(session))))) {
    await click('button[aria-label="Open sessions"]');
    await sleep(600);
  }
  await until(visible(`${row(session)} .cowboy-session-actions`), "mobile session action");
  await click(`${row(session)} .cowboy-session-actions`);
  await until(
    "[...document.querySelectorAll('button,[role=menuitem],[role=button]')].some(e=>e.textContent?.trim()==='Rename')",
    "mobile Rename action",
  );
  await page.evaluate(
    "[...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent?.trim()==='Rename').setAttribute('data-rename-test-menu','')",
  );
  await click("[data-rename-test-menu]");
  await until(`document.activeElement === ${q(input)}`, "mobile rename input focused");
  check(
    await page.evaluate(
      `!!${q(input)}.closest('[role=dialog]') && !!${q(input)}.closest('[data-cockpit-field]') && ${q(input)}.enterKeyHint==='done'`,
    ),
    "touch rename uses cockpit sheet and Done key",
  );
  const actions = await page.evaluate<number[]>(
    "[...document.querySelectorAll('[role=dialog] [data-ui-action]')].map(e=>e.getBoundingClientRect().height)",
  );
  check(actions.length === 2 && actions.every((h) => h >= 44), `touch actions >=44px: ${actions}`);
  await shot("sheet");
  await type("Mobile saved");
  await key("Enter");
  await until(`!${q(input)} && renameFixture.writes.length>0`, "mobile Done saves");
  results.push(
    "390px touch sheet: cockpit field, two 44px sentence-case actions, focus, Done saves",
  );
}

try {
  if (surface === "touch") {
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  }
  await until("typeof __errors !== 'undefined'", "fixture document loaded");
  await page.evaluate(
    `import("/fixture.js").then(module => module.mountRenameBrowserFixture("${surface}"))`,
  );
  if (surface === "desktop") await desktopFlow();
  else await mobileFlow();
  console.log(
    JSON.stringify(
      { ok: true, theme, surface, browser: page.browser, digest: page.digest, tests: results },
      null,
      2,
    ),
  );
} catch (error) {
  await shot("failed");
  console.error(
    JSON.stringify({ ok: false, theme, surface, tests: results, error: String(error) }, null, 2),
  );
  process.exitCode = 1;
} finally {
  await page.close();
}
