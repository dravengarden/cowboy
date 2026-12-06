// The `surfaces` flow of tools/cdp-keyboard-acceptance.ts: the real Desktop
// App with trusted keys, for the Composer's surfaces and the work pane's
// Conversation/Review views.
import type { AcceptanceDriver } from "./cdp-run-config-flow.ts";

// Composer surfaces in the real Desktop App: a trusted Escape reaches each
// surface through the Desktop key dispatcher, as a physical key does.
async function checkFoldGroupFlow(
  driver: Pick<AcceptanceDriver, "key" | "until" | "results">,
  focusIn: (region: string) => string,
): Promise<void> {
  const { key, until, results } = driver;
  const sidebarFolded = 'document.querySelector("[data-cockpit-navigator][hidden]")';
  const promptFolded = 'document.querySelector("[data-desktop-pane=prompt][hidden]")';
  const panes = 'document.querySelectorAll("[data-desktop-stage-pane]").length';
  await key(" ");
  await key("z");
  await until(`document.querySelector('[data-desktop-leader-menu="group:z"]')`, "␣Z opens the Fold group");
  await key("s");
  await until(sidebarFolded, "␣ZS collapses Sessions");
  await key(" ");
  await key("z");
  await key("s");
  await until("!(" + sidebarFolded + ")", "␣ZS expands Sessions");
  // V4 pane zoom is independent of Stage Zen (L2).
  await key(" ");
  await key("c");
  await until(focusIn("conversation.transcript"), "␣C focuses Conversation before zoom");
  await key(" ");
  await key("w"); await key("l"); await key("2");
  await until(panes + " === 2", "␣WL2 splits the stage");
  await key(" "); await key("w"); await key("z");
  await until(panes + " === 1", "␣WZ zooms the focused tile");
  await key(" ");
  await key("w"); await key("z");
  await until(panes + " === 2", "␣WZ restores the split");
  await key(" "); await key("w"); await key("l"); await key("1");
  await until(panes + " === 1", "␣WL1 restores the single tile");
  await key(" "); await key("u"); await key("z");
  await until("(" + sidebarFolded + ") && (" + promptFolded + ")", "␣UZ hides shell chrome");
  await key(" "); await key("u"); await key("z");
  await until("!(" + sidebarFolded + ") && !(" + promptFolded + ")", "␣UZ restores shell chrome");
  await key(" ");
  await key("z");
  await key("p");
  await until(promptFolded, "␣ZP collapses Prompt");
  await key(" ");
  await key("z");
  await key("a");
  await until("!(" + sidebarFolded + ") && !(" + promptFolded + ")", "␣ZA expands all panes");
  results.push("V4: ␣ZS/␣ZP toggle chrome; ␣WL2/WZ split, zoom and restore; ␣UZ Stage Zen; ␣ZA restores chrome");
}

export async function checkDefaultVimJj(
  page: AcceptanceDriver["page"],
  key: AcceptanceDriver["key"],
  until: AcceptanceDriver["until"],
  check: AcceptanceDriver["check"],
  editorText: () => Promise<string>,
): Promise<void> {
  const before = await editorText();
  await key("j");
  await key("j");
  await until(
    "document.activeElement?.matches('[data-vim-command-sink]') === true",
    "jj enters Vim Normal",
  );
  const after = await editorText();
  check(after === before, `jj removes first j (got ${JSON.stringify(after)})`);
  // Under CJK IME composition (`j` → `j'j`), jj cancels marked text, enters
  // Normal cleanly, and immediately allows the next Space leader key.
  await key("A", 8);
  await until("document.activeElement?.matches('.cm-content') === true", "A re-enters Insert");
  await page.send("Input.imeSetComposition", { text: "j", selectionStart: 1, selectionEnd: 1 });
  await page.send("Input.imeSetComposition", { text: "j'j", selectionStart: 3, selectionEnd: 3 });
  await until(
    "document.activeElement?.matches('[data-vim-command-sink]') === true",
    "IME j'j aborts composition and enters Vim Normal",
  );
  const afterIme = await editorText();
  check(afterIme === before, `IME j'j leaves no marked text (got ${JSON.stringify(afterIme)})`);
  await key(" ");
  await until(
    "document.querySelector('[data-desktop-leader-menu]')",
    "Space immediately arms leader after IME j'j",
  );
  await key("Escape");
  await until(
    "!document.querySelector('[data-desktop-leader-menu]')",
    "Escape dismisses leader after IME j'j",
  );
}

export async function surfacesFlow(
  driver: AcceptanceDriver,
  click: (selector: string) => Promise<void>,
): Promise<void> {
  const { page, key, until, check, shot, results, mac } = driver;
  const prefix = () => key("k", mac ? 4 : 1);
  const mounted = await page.evaluate<string>(
    `import("/fixture.js").then((m) => m.mountComposerSurfacesKeyboardAcceptance()).then(() => "mounted", (e) => String(e && e.stack || e))`,
  );
  check(mounted === "mounted", `surfaces fixture mounts: ${mounted}`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  // The Prompt editor is a textarea or a contenteditable surface.
  const editor =
    "[data-desktop-pane='prompt'] textarea, [data-desktop-pane='prompt'] [contenteditable=true]";
  const editorText = `(() => { const e = document.querySelector(${JSON.stringify(editor)}); return e.value ?? e.textContent; })()`;
  await until(`document.querySelector(${JSON.stringify(editor)})`, "composer editor", 20_000);
  await page.evaluate(`(() => {
    const editor = document.querySelector(${JSON.stringify(editor)});
    editor.focus();
    document.execCommand("selectAll");
    document.execCommand("insertText", false, "surface keys");
  })()`);
  // A folded secondary chip keeps its key slot; the width does not
  // determine whether Schedule is keyboard-reachable.
  await prefix(); await key("h");
  await until(`document.querySelector("[aria-label='Send time']")`, "schedule sheet opens");
  await key("Escape");
  await until(
    `!document.querySelector("[aria-label='Send time']")`,
    "Escape closes the schedule sheet",
  );
  results.push("Schedule sheet: a trusted Escape closes it");

  // L73: Send queues directly. Alt+Enter is the explicit delivery picker.
  await key("Enter", 1);
  await until(`document.querySelector("[aria-label='Choose delivery']")`, "delivery picker opens");
  await shot("surfaces-1-picker");
  await key("Escape");
  await until(
    `!document.querySelector("[aria-label='Choose delivery']")`,
    "Escape closes the delivery picker",
  );
  await until(
    `document.activeElement?.closest("[data-cockpit-prompt-editor]")`,
    "focus returns to the Prompt editor after the picker closes",
  );
  check(
    (await page.evaluate<string>(editorText)).includes("surface keys"),
    "closing the picker keeps the draft",
  );
  results.push(
    "Delivery picker: a trusted Escape closes it, returns focus to the Prompt editor and keeps the draft",
  );

  await key("s", mac ? 4 : 2);
  await until(`document.querySelector("[data-desktop-region='prompt.draft'] [data-desktop-item]")`, "draft saved");
  if (await page.evaluate<boolean>(`Boolean(document.querySelector("[data-desktop-region='prompt.draft'][hidden]"))`)) { await prefix(); await key("d"); }
  const move = "[data-desktop-region='prompt.draft'] [data-desktop-item-action='move']";
  await until(`document.querySelector(${JSON.stringify(move)})`, "saved draft offers Move");
  // The inline action collapses into the row kebab on a narrow panel, so it
  // may have no box to aim a pointer at; Escape below stays trusted.
  await page.evaluate(`document.querySelector(${JSON.stringify(move)}).click()`);
  const destination = `[...document.querySelectorAll("[role=dialog] *")].some((node) => node.textContent?.trim() === "Destination session")`;
  await until(destination, "move picker opens");
  await shot("surfaces-2-move");
  await key("Escape");
  await until(`!(${destination})`, "Escape closes the move picker");
  check(
    !(await page.evaluate<boolean>(
      `globalThis.__surfaceSent.some((frame) => frame.type === "move_draft")`,
    )),
    "dismissing the move picker moves nothing",
  );
  results.push("Move-draft picker: a trusted Escape closes it and moves nothing");

  // Code Review is a T2 tab of the Work Stage:
  // ␣V shows it, Escape never leaves it, ␣V V focuses it and ␣C returns.
  const reviewShown = `document.querySelector("[data-desktop-review-workbench]")`;
  const focusIn = (region: string) =>
    `document.activeElement?.closest("[data-desktop-region='${region}']")`;
  const statusPane = `[...document.querySelectorAll("[data-desktop-status-line] span")].map((s) => s.textContent).join(" ")`;
  await click("[data-desktop-region='conversation.transcript']");
  await key(" ");
  await key("v");
  await until(reviewShown, "␣V shows Review");
  // Review owns focus in either layout: the workbench's Document region, or
  // the classic layout's single region.
  const inReview = `document.activeElement?.closest("[data-desktop-review-workbench]")`;
  await until(inReview, "␣V focuses Review");
  check(
    await page.evaluate<boolean>(
      `document.querySelector("[data-cockpit-work-tabs] [data-ui-tab='review'] [role='tab']")?.getAttribute("aria-selected") === "true"`,
    ),
    "the Review view tab is selected",
  );
  check((await page.evaluate<string>(statusPane)).includes("REVIEW"), "the status line names Review");
  await shot("surfaces-3-review");
  for (let i = 0; i < 3; i++) await key("Escape");
  check(await page.evaluate<boolean>(`Boolean(${reviewShown})`), "Escape never leaves Review");
  results.push("Review: ␣V shows and focuses it, its tab and status segment say so, Escape keeps it");

  await click(editor);
  await prefix();
  await key("v");
  await until(`document.querySelector('[data-desktop-leader-menu="group:v"]')`, "␣V opens the Review group while Review is shown");
  await shot("surfaces-4-review-group");
  await key("v");
  await until(inReview, "␣V V focuses Review");
  results.push(`Review group: ${mac ? "⌘K" : "Alt+K"} V opens it from the Prompt, V focuses Review`);

  await key(" ");
  await key("c");
  await until(`!${reviewShown}`, "␣C returns to the Conversation");
  await until(focusIn("conversation.transcript"), "␣C focuses the transcript");
  check(
    await page.evaluate<boolean>(`Boolean(document.querySelector("[data-cockpit-work-tabs] [data-ui-tab='review']"))`),
    "Code tab remains in this stage's working set",
  );
  results.push("␣C returns to the same transcript and keeps the Code tab in the working set");

  await checkFoldGroupFlow(driver, focusIn);
}

