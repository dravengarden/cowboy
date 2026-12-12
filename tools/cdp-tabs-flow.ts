/** Trusted T1 preview/keep/pin/close tab acceptance, shared by the Desktop gate. */
import { UI_ICON } from "../web/src/ui/tokens/designTokens.ts";
import type { AcceptanceDriver } from "./cdp-run-config-flow.ts";

function tabDriver(
  { page, key, sleep, check }: AcceptanceDriver,
  click: (selector: string) => Promise<void>,
) {
  // `^` pinned, `?` preview, `*` selected, in strip order.
  const strip = () =>
    page.evaluate<string>(`[...document.querySelectorAll('[data-desktop-tab]')]
      .map((tab) => (tab.dataset.desktopTabState === 'pinned' ? '^' : '') +
        tab.dataset.desktopTab +
        (tab.dataset.desktopTabState === 'preview' ? '?' : '') +
        (tab.getAttribute('aria-selected') === 'true' ? '*' : ''))
      .join(' ')`);
  const expect = async (expected: string, message: string) => {
    await sleep(120);
    const actual = await strip();
    check(actual === expected, `${message}: expected "${expected}", got "${actual}"`);
  };
  const tab = (id: string) => `[data-desktop-tab="${id}"]`;
  const browse = (id: string) => click(`[data-acceptance-open="${id}"]`);
  const body = async () => {
    await page.evaluate("document.querySelector('[data-acceptance-body]').focus()");
    await sleep(80);
  };
  const leader = async (...keys: string[]) => {
    await body();
    await key(" ");
    for (const value of keys) {
      await key(value, value === "<" || value === ">" ? 8 : 0);
    }
  };
  const pointer = async (selector: string, button: "left" | "middle" | "right", clickCount = 1) => {
    const box = await page.evaluate<{ x: number; y: number } | null>(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { x: rect.left + 30, y: rect.top + rect.height / 2 };
    })()`);
    if (!box) throw new Error(`Missing ${selector}`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent", {
        type,
        x: box.x,
        y: box.y,
        button,
        clickCount,
      });
    }
    await sleep(150);
  };
  return { expect, tab, browse, body, leader, pointer };
}

export async function tabsFlow(
  driver: AcceptanceDriver,
  click: (selector: string) => Promise<void>,
): Promise<void> {
  const { page, key, until, sleep, check, shot, results } = driver;
  const { expect, tab, browse, body, leader, pointer } = tabDriver(driver, click);
  await until("document.querySelector('[data-desktop-tabs]')", "tab strip mounts", 20_000);
  await expect("alpha?*", "The item on screen has a preview tab");
  const sizes = await page.evaluate<{
    dot: [number, number];
    glyph: [number, number];
    expectedGlyph: number;
  } | null>(`(() => {
    const tab = document.querySelector('[data-desktop-tab="alpha"]');
    const dot = tab?.querySelector('svg[aria-label]');
    const glyph = tab?.querySelector('svg[data-desktop-tab-icon]');
    if (!dot || !glyph) return null;

    const probe = document.createElement('span');
    probe.style.position = 'absolute';
    probe.style.fontSize = ${JSON.stringify(UI_ICON.xs)};
    glyph.after(probe);
    const expectedGlyph = Math.round(Number.parseFloat(getComputedStyle(probe).fontSize));
    probe.remove();

    const size = (icon) => {
      const { width, height } = icon.getBoundingClientRect();
      return [Math.round(width), Math.round(height)];
    };
    return { dot: size(dot), glyph: size(glyph), expectedGlyph };
  })()`);
  check(
    sizes?.dot[0] === 16 && sizes.dot[1] === 10 &&
      sizes.glyph[0] === sizes.expectedGlyph && sizes.glyph[1] === sizes.expectedGlyph,
    `The status dot is 16 × 10 and the leading glyph follows the XS icon token (${JSON.stringify(sizes)})`,
  );
  await browse("beta");
  await expect("beta?*", "Browsing reuses the preview tab");
  await pointer(tab("beta"), "left");
  await pointer(tab("beta"), "left", 2);
  await expect("beta*", "A double click keeps the tab");
  await browse("gamma");
  await expect("beta gamma?*", "The next item opens right of the current tab");
  await page.evaluate("document.querySelector('[data-acceptance-input]').focus()");
  await page.send("Input.insertText", { text: "typed" });
  await expect("beta gamma*", "Typing in the item keeps its tab");
  await browse("delta");
  await leader("b", "k");
  await expect("beta gamma delta*", "␣BK keeps the preview tab");
  await browse("draft:notes");
  await expect("beta gamma delta draft:notes?*", "A Draft takes a tab like a Session");
  results.push(
    "Preview tab: browsing reuses it; double click, typing and ␣BK keep it; Sessions and Drafts share the strip",
  );

  await leader("[");
  await expect("beta gamma delta* draft:notes?", "␣[ opens the previous tab");
  await leader("]");
  await leader("]");
  await expect("beta* gamma delta draft:notes?", "␣] wraps to the first tab");
  const kbd = () =>
    page.evaluate<{ label: string | null; state: string | null; visible: boolean } | null>(
      `(()=>{const k=document.querySelector('${tab("gamma")} kbd');return k?{label:k.getAttribute("aria-label"),state:k.getAttribute("data-shortcut-state"),visible:k.getClientRects().length>0}:null})()`,
    );
  const restingDigit = await kbd();
  check(
    restingDigit?.label === "Space 2" && restingDigit.visible && restingDigit.state !== "active",
    "L64: tab digit is visible and quiet at rest",
  );
  await body();
  await key(" ");
  await sleep(350);
  const armedDigit = await kbd();
  check(
    armedDigit?.label === "Space 2" && armedDigit.visible && armedDigit.state === "active",
    "Visible tab digit lights on leader",
  );
  await shot("6-tabs-leader");
  await key("3");
  await expect("beta gamma delta* draft:notes?", "␣3 opens the third tab");
  results.push(
    "␣[ ␣] step and wrap; every tab keeps its digit and lights on leader; ␣3 opens the third",
  );

  await leader("p");
  await expect("^delta* beta gamma draft:notes?", "␣P pins to the front");
  await leader("p");
  await expect("delta* beta gamma draft:notes?", "␣P unpins the same tab");
  await leader("b", "p");
  await expect("^delta* beta gamma draft:notes?", "␣BP is still a pin toggle alias");
  await leader("2");
  await leader("b", "r");
  await expect("^delta beta*", "␣BR closes the tabs to the right");
  await leader("b", "u");
  await expect("^delta beta draft:notes*", "␣BU reopens the last closed tab");
  await leader("b", "u");
  await expect("^delta beta draft:notes gamma*", "␣BU again reopens the one before it");
  await leader("b", "<");
  await expect("^delta beta gamma* draft:notes", "␣B< moves the tab left");
  await leader("b", "d");
  await expect(
    "^delta beta draft:notes*",
    "␣BD closes the tab and returns to the last visited one",
  );
  await leader("b", "o");
  await expect("^delta draft:notes*", "␣BO spares pinned tabs");
  results.push(
    "␣P toggles pin/unpin (␣BP alias); ␣BR ␣BD ␣BO close (pinned tabs stay); ␣BU reopens; ␣B< moves",
  );

  await browse("alpha");
  await browse("beta");
  await expect("^delta draft:notes beta?*", "The preview tab is reused again");
  await pointer(tab("draft:notes"), "middle");
  await expect("^delta beta?*", "A middle click closes a tab");
  await pointer(tab("delta"), "right");
  await until("document.querySelector('[role=menu]')", "context menu opens");
  const menu = await page.evaluate<string>(
    "[...document.querySelectorAll('[role=menuitem]')].map((item) => item.textContent.trim().split('␣')[0] + (item.getAttribute('aria-disabled') === 'true' ? ' (off)' : '')).join(' | ')",
  );
  check(
    menu ===
      "Close (off) | Close Others | Close to the Right | Close to the Left (off) | Close All | Unpin | Reopen Closed Tab | Move Left (off) | Move Right | Rename…",
    `Context menu of a pinned Session tab: ${menu}`,
  );
  await shot("7-tabs-menu");
  await page.evaluate(
    "[...document.querySelectorAll('[role=menuitem]')].find((item) => item.textContent.startsWith('Unpin')).click()",
  );
  await expect("delta beta?*", "The menu unpins the tab it was opened on");
  await pointer(tab("delta"), "right");
  await until("document.querySelector('[role=menu]')", "context menu opens");
  await page.evaluate(
    "[...document.querySelectorAll('[role=menuitem]')].find((item) => item.textContent.startsWith('Close All')).click()",
  );
  await expect("beta?*", "Close All leaves the item on screen its tab");
  results.push(
    "Pointer: middle click closes; the context menu acts on its own tab; Close All keeps the current item",
  );
  await shot("8-tabs");
}
