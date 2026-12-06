/** Desktop v4 scale/layout evidence. Run through just v4-scale-audit. */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { FONT_SCALE_DEFAULT, FONT_SCALE_PRESETS } from "../web/src/readingSettings.ts";

type Item = { path: string; component: string; sizes: Record<string, number>; issues: string[] };
type Control = { item: Item; element: Element; rect: DOMRect };
type Finding = { rule: string; component: string; path: string; problem: string; cases: string[] };
const findings = new Map<string, Finding>();
function flag(rule: string, component: string, path: string, problem: string, context: string) {
  const key = JSON.stringify([rule, component, path, problem]);
  const entry = findings.get(key) ?? { rule, component, path, problem, cases: [] };
  if (!entry.cases.includes(context)) entry.cases.push(context);
  findings.set(key, entry);
}

// Serialized into the isolated page (no closure dependencies).
function measure(): Item[] {
  const items: Item[] = [];
  const selector = (e: Element): string => {
    const tag = e.localName;
    if (!e.parentElement) return tag;
    const siblings = [...e.parentElement.children].filter((s) => s.localName === tag);
    return (
      selector(e.parentElement) + " > " + tag + ":nth-of-type(" + (siblings.indexOf(e) + 1) + ")"
    );
  };
  const controls: Control[] = [];
  for (const e of document.querySelectorAll("body *")) {
    if (e.parentElement?.closest("svg") || e.closest("script,style")) continue;
    const r = e.getBoundingClientRect();
    const c = getComputedStyle(e);
    if (!r.width || !r.height || c.visibility !== "visible" || e.closest("[hidden]")) continue;
    let clipped = false;
    let boundary = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let p = e.parentElement; p; p = p.parentElement) {
      const s = getComputedStyle(p);
      const b = p.getBoundingClientRect();
      // Intentional scroll regions are measured only in their visible slice.
      if (/auto|scroll/.test(s.overflowY) && (r.bottom <= b.top || r.top >= b.bottom))
        clipped = true;
      if (/auto|scroll/.test(s.overflowX) && (r.right <= b.left || r.left >= b.right))
        clipped = true;
      if (/auto|scroll/.test(s.overflowX))
        boundary = {
          ...boundary,
          left: Math.max(boundary.left, b.left),
          right: Math.min(boundary.right, b.right),
        };
      if (/auto|scroll/.test(s.overflowY))
        boundary = {
          ...boundary,
          top: Math.max(boundary.top, b.top),
          bottom: Math.min(boundary.bottom, b.bottom),
        };
    }
    if (clipped) continue;
    const ownText = [...e.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent ?? "")
      .join("")
      .trim();
    const glyph =
      e.matches("svg,img,[role=img]") ||
      (!e.children.length &&
        !ownText &&
        c.borderRadius !== "0px" &&
        c.backgroundColor !== "rgba(0, 0, 0, 0)");
    const interactive = e.matches(
      "button,a,input,textarea,select,[role=button],[role=tab],[role=menuitem],[role=combobox]",
    );
    const sizes: Record<string, number> = {};
    if (ownText || e.matches("input,textarea") || glyph) sizes.fontSize = parseFloat(c.fontSize);
    if (glyph) {
      sizes.width = r.width;
      sizes.height = r.height;
    }
    if (interactive) sizes.height = r.height;
    if (e.matches("[data-ui-keycap],[data-ui-status-glyph],[data-ui-status-badge]")) {
      sizes.width = r.width;
      sizes.height = r.height;
    }
    if (ownText || interactive || glyph) {
      for (const prop of [
        "paddingLeft",
        "paddingRight",
        "paddingTop",
        "paddingBottom",
        "columnGap",
        "rowGap",
      ] as const) {
        const n = parseFloat(c[prop]);
        if (n > 1) sizes[prop] = n;
      }
    }
    let owner: Element | null = e;
    let component = "";
    while (owner && !component) {
      component =
        [...owner.attributes].find(
          (a) =>
            a.name.startsWith("data-ui-") ||
            a.name.startsWith("data-desktop-") ||
            a.name.startsWith("data-tool-"),
        )?.name ?? "";
      if (!component) component = owner.getAttribute("aria-label") ?? "";
      owner = owner.parentElement;
    }
    const item: Item = {
      path: selector(e),
      component: component || e.localName,
      sizes,
      issues: [],
    };
    const overflow = e.scrollWidth > e.clientWidth + 2;
    if (
      overflow &&
      !/auto|scroll/.test(c.overflowX) &&
      c.textOverflow !== "ellipsis" &&
      e.clientWidth
    )
      item.issues.push("horizontal overflow");
    if (overflow && c.textOverflow === "ellipsis" && ownText.length >= 3) {
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = c.font;
      if (
        ctx.measureText(ownText.slice(0, 3) + "…").width >
        e.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)
      )
        item.issues.push("ellipsis leaves fewer than 3 characters");
    }
    if (
      (interactive ||
        glyph ||
        ownText ||
        e.matches("[data-ui-overlay],[role=dialog],[role=menu]")) &&
      (r.left < boundary.left - 2 ||
        r.right > boundary.right + 2 ||
        (boundary.top === 0 && r.top < -2) ||
        (boundary.bottom === innerHeight && r.bottom > innerHeight + 2))
    )
      item.issues.push("outside viewport or scroll region");
    if (
      e.matches("[data-ui-overlay],[role=dialog],[role=menu]") &&
      (r.width > innerWidth + 2 || r.height > innerHeight + 2)
    )
      item.issues.push("overlay exceeds viewport");
    if (interactive) controls.push({ item, element: e, rect: r });
    if (Object.keys(sizes).length || item.issues.length || interactive) items.push(item);
  }
  checkOverlaps(controls);
  return items;
}

function checkOverlaps(controls: Control[]) {
  for (let i = 0; i < controls.length; i++) {
    const a = controls[i]!;
    for (const b of controls.slice(i + 1)) {
      if (a.element.contains(b.element) || b.element.contains(a.element)) continue;
      const x = Math.max(a.rect.left, b.rect.left),
        y = Math.max(a.rect.top, b.rect.top);
      if (
        Math.min(a.rect.right, b.rect.right) - x <= 2 ||
        Math.min(a.rect.bottom, b.rect.bottom) - y <= 2
      )
        continue;
      // Do not count covered background controls as overlapping a modal.
      const stack = document.elementsFromPoint(x + 1, y + 1);
      if (stack.some((e) => a.element.contains(e)) && stack.some((e) => b.element.contains(e))) {
        const layer = (e: Element) =>
          e.closest("[data-ui-modal-layer],[data-ui-overlay],[role=menu],[data-ui-btw-overlay]");
        if (layer(a.element) === layer(b.element)) a.item.issues.push("overlaps " + b.item.path);
      }
    }
  }
}

const [endpoint, origin, output] = process.argv.slice(2);
if (!endpoint?.startsWith("http://127.0.0.1:") || !origin || !output?.startsWith("/"))
  throw new Error("usage: <loopback CDP endpoint> <storybook origin> <absolute out-dir>");
await mkdir(output, { recursive: true });
const index = await (await fetch(origin + "/index.json")).json();
const stories = Object.values(
  index.entries as Record<string, { id: string; title: string; type: string }>,
)
  .filter((s) => s.type === "story" && s.title === "Drafts/Desktop Cockpit v4 (Extensible Engine)")
  .sort((a, b) => a.id.localeCompare(b.id));
if (!stories.length) throw new Error("No v4 stories");
const version = await (await fetch(endpoint + "/json/version")).json();
const ws = new WebSocket(version.webSocketDebuggerUrl);
await new Promise<void>((resolve, reject) => {
  ws.onopen = () => resolve();
  ws.onerror = reject;
});
let next = 0;
const pending = new Map<number, PromiseWithResolvers<any>>();
let sessionId: string;
let idle = false;
ws.onmessage = (event) => {
  const m = JSON.parse(event.data as string);
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p?.reject(new Error(JSON.stringify(m.error)));
    else p?.resolve(m.result);
  } else if (
    m.sessionId === sessionId &&
    m.method === "Page.lifecycleEvent" &&
    m.params.name === "networkIdle"
  )
    idle = true;
};
function send(method: string, params: object = {}, session?: string) {
  const id = ++next,
    p = Promise.withResolvers<any>();
  pending.set(id, p);
  ws.send(JSON.stringify({ id, method, params, sessionId: session }));
  return p.promise;
}
const { browserContextId } = await send("Target.createBrowserContext", { disposeOnDetach: true });
const page = (method: string, params: object = {}) => send(method, params, sessionId);
async function evaluate<T>(expression: string): Promise<T> {
  const r = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
}
async function settle() {
  await evaluate(
    "document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))",
  );
}
async function key(key: string, modifiers = 0) {
  await page("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers });
  await page("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers });
  await settle();
}
async function click(selector: string): Promise<boolean> {
  return evaluate(
    `(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.click();return true})()`,
  );
}
const failures: string[] = [];
const coverage: string[] = [];
const bases = new Map<string, Map<string, Item>>();
async function capture(story: string, viewport: string, scale: number, stage: string) {
  await settle();
  const context = `${story}/${viewport}/${scale}/${stage}`;
  const items = await evaluate<Item[]>(
    "(() => {" + checkOverlaps.toString() + ";return (" + measure.toString() + ")()})()",
  );
  const baselineKey = `${story}/${viewport}/${stage}`;
  if (scale === FONT_SCALE_DEFAULT) bases.set(baselineKey, new Map(items.map((i) => [i.path, i])));
  const base = bases.get(baselineKey);
  for (const item of items) {
    for (const problem of item.issues) flag("R2", item.component, item.path, problem, context);
    const before = base?.get(item.path);
    if (!before || before.component !== item.component) continue;
    for (const [prop, size] of Object.entries(item.sizes)) {
      const expected = ((before.sizes[prop] ?? 0) * scale) / FONT_SCALE_DEFAULT;
      if (expected > 0 && Math.abs(size - expected) > Math.max(1, expected * 0.08))
        flag("R1", item.component, item.path, `${prop} does not scale`, context);
    }
  }
  const { data } = await page("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
  await writeFile(`${output}/${context.replaceAll("/", "--")}.png`, Buffer.from(data, "base64"));
  coverage.push(context);
}
try {
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
  await page("Page.enable");
  await page("Page.setLifecycleEventsEnabled", { enabled: true });
  await page("Emulation.setFocusEmulationEnabled", { enabled: true });
  for (const [width, height] of [
    [1512, 945],
    [1280, 800],
  ] as const) {
    await page("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: false,
    });
    for (const scale of [
      FONT_SCALE_DEFAULT,
      ...FONT_SCALE_PRESETS.filter((s) => s !== FONT_SCALE_DEFAULT),
    ]) {
      const viewport = `${width}x${height}`;
      const { identifier } = await page("Page.addScriptToEvaluateOnNewDocument", {
        source: `localStorage.setItem("cowboy:font-scale","${scale}");localStorage.setItem("cowboy:font-scale-migrated-v3","1");`,
      });
      for (const story of stories) {
        const shot = (stage: string) => capture(story.id, viewport, scale, stage);
        const load = async () => {
          idle = false;
          await page("Page.navigate", {
            url: `${origin}/iframe.html?id=${story.id}&viewMode=story&sbr=1~desktop-1512~p~browser~d`,
          });
          for (let n = 0; n < 300 && !idle; n++) await Bun.sleep(100);
          if (!idle) throw new Error("network idle timeout");
          for (
            let n = 0;
            n < 100 && !(await evaluate("!!globalThis.__SBR_RUNTIME_REGISTRY__?.runtime"));
            n++
          )
            await Bun.sleep(100);
          await settle();
          const root = await evaluate<number>(
            "parseFloat(getComputedStyle(document.documentElement).fontSize)",
          );
          if (Math.abs(root - scale * 16) > 0.1)
            throw new Error(`root font size ${root}, expected ${scale * 16}`);
        };
        await load();
        await shot("initial");
        // The registered review runtime is the Story Bar's actual stage binding.
        const stageTo = async (stage: string) => {
          await evaluate(
            `globalThis.__SBR_RUNTIME_REGISTRY__.runtime.applySettings({stage:${JSON.stringify(stage)}})`,
          );
          await settle();
        };
        const checkShot = async (stage: string, selector: string) => {
          if (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`))
            await shot(stage);
          else failures.push(`${story.id}/${viewport}/${scale}: ${stage} not opened`);
        };
        const choices = async (prefix: string) => {
          const menus = await evaluate<string[]>(
            "Array.from(document.querySelectorAll('[data-ui-choice-menu],[aria-haspopup=menu]'),e=>e.getAttribute('data-ui-choice-menu')||e.getAttribute('aria-label')).filter(Boolean)",
          );
          for (const label of [...new Set(menus)].sort()) {
            const selector = `[data-ui-choice-menu=${JSON.stringify(label)}],[aria-label=${JSON.stringify(label)}]`;
            if (await click(selector)) {
              await settle();
              await checkShot(
                prefix + "-choice-" + label.replace(/[^a-z0-9]+/gi, "-"),
                "[role=menu],[aria-expanded=true]",
              );
              await key("Escape");
              if (
                await evaluate(
                  `document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-expanded")==="true"`,
                )
              )
                await click(selector);
            }
          }
        };
        await stageTo("workspace");
        for (const section of [
          "appearance",
          "editor",
          "notifications",
          "providers",
          "machines",
          "usage",
          "account",
        ]) {
          if (await click(`[data-ui-settings-tab="${section}"]`)) {
            await shot("settings-" + section);
          } else failures.push(`${story.id}/${viewport}/${scale}: settings ${section}`);
        }
        for (const [stage, selector] of [
          ["picker", "[data-ui-fuzzy-picker]"],
          ["palette", "[data-ui-modal-layer]"],
          ["runconfig", "[data-ui-run-config-modal]"],
          ["confirm", "[data-ui-modal-layer]"],
          ["usage", "[data-ui-settings-layout]"],
        ]) {
          await stageTo(stage!);
          await checkShot(stage!, selector!);
        }
        await stageTo("none");
        await choices("cockpit");
        for (const [stage, keys, selector] of [
          ["leader", [" "], "[data-ui-status-badge]"],
          ["create", [" ", "n"], "[role=menu]"],
          ["layout-menu", [" ", "w", "l"], "[role=menu]"],
          ["target-menu", [" ", "w", "t"], "[role=menu]"],
          ["btw", [" ", "?"], "[data-ui-btw-overlay]"],
        ] as const) {
          await key("Escape");
          await evaluate("document.activeElement?.blur()");
          for (const k of keys) await key(k);
          await checkShot(stage, selector);
          await key("Escape");
        }
        await stageTo("none");
        if (await click("[data-desktop-widget-toggle=tool]")) {
          await settle();
          await checkShot("tool-inspector", "[data-ui-tool-inspector]");
          await key("Escape");
        } else failures.push(`${story.id}/${viewport}/${scale}: no tool inspector trigger`);
        const docOpened = await evaluate<boolean>(
          `(()=>{const e=[...document.querySelectorAll("button,[role=button]")].find(e=>e.textContent.includes("Open reply as Document"));if(!e)return false;e.click();return true})()`,
        );
        if (!docOpened || !(await evaluate("!!document.querySelector('[data-ui-doc-review]')"))) {
          // The leader's WP opens the plan review in the work stage, even when
          // the selected transcript fixture has no reply-doc action.
          await key("Escape");
          await evaluate("document.activeElement?.blur()");
          for (const k of [" ", "w", "p"]) await key(k);
        }
        await checkShot("doc-review", "[data-ui-doc-review]");
        console.log(story.id, viewport, scale);
      }
      await page("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    }
  }
} catch (error) {
  failures.push(String(error));
  throw error;
} finally {
  await send("Target.disposeBrowserContext", { browserContextId });
  ws.close();
  for (const dir of ["storybook/src/stories/Drafts", "web/src/ui"]) {
    for (const file of [...new Bun.Glob("**/*.{ts,tsx,css}").scanSync(dir)].sort()) {
      if (file.endsWith(".test.ts")) continue;
      const path = dir + "/" + file;
      (await readFile(path, "utf8")).split("\n").forEach((line, i) => {
        if (
          /\bfontSize\s*:\s*(?:["'`](?:[\d.]+(?:px|rem)|small|medium)["'`]|\d+(?:\.\d+)?\b)|font-size\s*:\s*[\d.]+(?:px|rem)|\b(?:width|height|minWidth|minHeight|maxWidth|maxHeight|gap)\s*:\s*["'`](?:[2-9]|\d{2,})(?:\.\d+)?px/.test(
            line,
          )
        )
          flag("R1-static", file, path + ":" + (i + 1), line.trim(), "source");
      });
    }
  }
  const rows = [...findings.values()].sort(
    (a, b) =>
      a.rule.localeCompare(b.rule) ||
      a.component.localeCompare(b.component) ||
      a.path.localeCompare(b.path),
  );
  const counts = Object.fromEntries(
    ["R1", "R1-static", "R2"].map((r) => [r, rows.filter((x) => x.rule === r).length]),
  );
  await writeFile(
    output + "/report.json",
    JSON.stringify({ counts, coverage, failures, findings: rows }, null, 2),
  );
  await writeFile(
    output + "/report.md",
    [
      "# Desktop v4 scale audit",
      JSON.stringify(counts),
      `Captured ${coverage.length} states; ${failures.length} missing states.`,
      ...failures,
      ...rows.map(
        (r) =>
          `- **${r.rule} / ${r.component}** ${r.problem} — \`${r.path}\` — ${r.cases.join(", ")}`,
      ),
    ].join("\n"),
  );
  console.log(counts, output);
}
