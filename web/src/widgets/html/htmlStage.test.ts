import { describe, expect, test } from "bun:test";
import { DEFAULT_APP_ICON } from "../../appIcons";
import { appearancePalette } from "../../appearanceThemes";
import { createCowboyTheme } from "../../theme";
import { hostCss, hostStyleVariables, layoutVariables, validHostValue } from "./hostStyles";
import type { HtmlAppEvents, HtmlAppHandle } from "./htmlAppHost";
import type { HtmlAppStart } from "./htmlAppProtocol";
import { htmlShellServed, resetHtmlShellProbe } from "./htmlAppsEnabled";
import { loadHtmlSource } from "./htmlStageDefaults";
import { frameLayout, type HtmlStageTarget } from "./htmlStageModel";
import { HtmlStageStore } from "./htmlStageStore";

const theme = (dark: boolean) => createCowboyTheme(appearancePalette(DEFAULT_APP_ICON, dark), 14);

describe("host style variables (docs/widget-html.md §6)", () => {
  test("come from the live theme of the active scheme", () => {
    const light = theme(false);
    const vars = hostStyleVariables(light);
    expect(vars["--color-background-primary"]).toBe(light.palette.background.default);
    expect(vars["--color-background-secondary"]).toBe(light.palette.background.paper);
    expect(vars["--color-text-primary"]).toBe(light.palette.text.primary);
    expect(vars["--color-ring-primary"]).toBe(light.palette.primary.main);
    expect(vars["--ux-color-accent"]).toBe(light.palette.primary.main);
    expect(vars["--cowboy-accent-contrast"]).toBe(light.palette.primary.contrastText);
    expect(vars["--border-radius-md"]).toBe("10px");
    expect(vars["--cowboy-scheme"]).toBe("light");
    const dark = hostStyleVariables(theme(true));
    expect(dark["--color-background-primary"]).not.toBe(vars["--color-background-primary"]);
    expect(dark["--cowboy-scheme"]).toBe("dark");
  });

  test("every value is validated and none carries url(", () => {
    for (const scheme of [false, true]) {
      const vars = hostStyleVariables(theme(scheme));
      expect(Object.keys(vars).length).toBeGreaterThan(50);
      for (const value of Object.values(vars)) expect(value.includes("url(")).toBe(false);
    }
    expect(validHostValue("color", "url(https://x)")).toBe(false);
    expect(validHostValue("color", "red;}body{background:url(x)")).toBe(false);
    expect(validHostValue("font", 'system-ui, "Segoe UI", sans-serif')).toBe(true);
    expect(() => hostCss("light", { "--x": "a;b" })).toThrow();
    expect(() => hostCss("light", { "bad name": "1px" })).toThrow();
  });

  test("the host CSS sets color-scheme and the layout extensions", () => {
    const css = hostCss("dark", {
      ...layoutVariables({
        safeAreaInsets: { top: 0, right: 0, bottom: 12, left: 0 },
        containerDimensions: { width: 390, height: 800, scale: 1 },
      }),
    });
    expect(css.startsWith(":root{color-scheme:dark;")).toBe(true);
    expect(css).toContain("--cowboy-safe-area-bottom:12px");
    expect(css).toContain("--cowboy-viewport-width:390px");
    expect(/<\/style/i.test(css)).toBe(false);
  });
});

describe("viewport presets (§8.2)", () => {
  test("the layout width is the preset's, scaled down to fit, never up", () => {
    expect(frameLayout("phone", { width: 800, height: 600 })).toEqual({
      width: 390,
      height: 600,
      scale: 1,
    });
    expect(frameLayout("desktop", { width: 720, height: 600 })).toEqual({
      width: 1440,
      height: 1200,
      scale: 0.5,
    });
    expect(frameLayout("fit", { width: 640, height: 480 })).toEqual({
      width: 640,
      height: 480,
      scale: 1,
    });
  });
});

const target: HtmlStageTarget = {
  sessionId: "s",
  widgetId: "w",
  nodeId: "n",
  handle: "w1",
  title: "T",
  version: 2,
  sha256: "",
  bytes: 10,
  pack: null,
  publishedAtMs: null,
};

function storeHarness() {
  const launched: { start: HtmlAppStart; events: HtmlAppEvents; stopped: string[] }[] = [];
  let claims = 0;
  const store = new HtmlStageStore({
    launch: (start, events) => {
      const record = { start, events, stopped: [] as string[] };
      launched.push(record);
      const handle: HtmlAppHandle = {
        frame: { isConnected: false, parentElement: null } as unknown as HTMLIFrameElement,
        context: () => undefined,
        stop: (reason = "closed") => {
          record.stopped.push(reason);
          events.onStopped(reason);
        },
      };
      return handle;
    },
    load: async () => "<!doctype html><p>doc</p>",
    claim: () => {
      claims += 1;
      return { owns: () => true, release: () => undefined };
    },
    reserve: async () => () => undefined,
    now: () => 0,
  });
  store.setEnvironment({
    appScheme: "light",
    themeFor: (scheme) => theme(scheme === "dark"),
    locale: "en",
    timeZone: "UTC",
  });
  return { store, launched, claims: () => claims };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the page's HTML stage (§8.1, §10)", () => {
  test("nothing runs before the person acts; open starts one document", async () => {
    const h = storeHarness();
    expect(h.launched).toHaveLength(0);
    expect(h.store.getSnapshot().status).toBe("idle");
    h.store.open(target, "panel");
    expect(h.store.getSnapshot()).toMatchObject({ status: "loading", placement: "panel" });
    await settle();
    expect(h.launched).toHaveLength(1);
    const start = h.launched[0]!.start;
    expect(start.html).toBe("<!doctype html><p>doc</p>");
    expect(start.context.displayMode).toBe("fullscreen");
    expect(start.context.cowboy).toEqual({ widget: "w1", version: 2, viewport: "fit" });
    expect(start.styles[0]?.startsWith(":root{color-scheme:light;")).toBe(true);
    h.launched[0]!.events.onWritten();
    expect(h.store.getSnapshot().status).toBe("running");
  });

  test("opening the same version moves it; a new version restarts it", async () => {
    const h = storeHarness();
    h.store.open(target, "inline");
    await settle();
    h.launched[0]!.events.onWritten();
    h.store.open(target, "panel");
    expect(h.launched).toHaveLength(1);
    expect(h.store.getSnapshot().placement).toBe("panel");
    h.store.open({ ...target, version: 3 }, "panel");
    await settle();
    expect(h.launched).toHaveLength(2);
    expect(h.launched[0]!.stopped).toEqual(["closed"]);
  });

  test("one pending guest send; extras are dropped and counted", async () => {
    const h = storeHarness();
    h.store.open(target, "panel");
    await settle();
    const events = h.launched[0]!.events;
    events.onSend("first");
    events.onSend("second");
    expect(h.store.getSnapshot()).toMatchObject({ pendingSend: "first", droppedSends: 1 });
    h.store.settleSend();
    expect(h.store.getSnapshot().pendingSend).toBe(null);
  });

  test("a stop keeps the stage with its reason; Reload restarts; close forgets", async () => {
    const h = storeHarness();
    h.store.open(target, "panel");
    await settle();
    h.launched[0]!.events.onStopped("This app stopped responding.");
    expect(h.store.getSnapshot()).toMatchObject({
      status: "stopped",
      message: "This app stopped responding.",
      placement: "panel",
    });
    h.store.reload();
    await settle();
    expect(h.launched).toHaveLength(2);
    h.store.close();
    expect(h.store.getSnapshot()).toMatchObject({ status: "idle", target: null, placement: null });
    expect(h.launched[1]!.stopped).toEqual(["closed"]);
  });

  test("a load failure stops with its message", async () => {
    const store = new HtmlStageStore({
      launch: () => {
        throw new Error("never");
      },
      load: async () => {
        throw new Error("The document did not match the published version.");
      },
      claim: () => ({ owns: () => true, release: () => undefined }),
      reserve: async () => () => undefined,
    });
    store.open(target, "inline");
    await settle();
    expect(store.getSnapshot()).toMatchObject({
      status: "stopped",
      message: "The document did not match the published version.",
    });
  });
});

describe("source and probe", () => {
  test("the source is refused unless it matches the node's digest", async () => {
    const bytes = new TextEncoder().encode("<!doctype html><p>v2</p>");
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const urls: string[] = [];
    const fetcher = (async (url: string) => {
      urls.push(url);
      return new Response(bytes);
    }) as unknown as typeof fetch;
    expect(await loadHtmlSource({ ...target, sha256: digest, sessionId: "a/b" }, fetcher)).toBe(
      "<!doctype html><p>v2</p>",
    );
    expect(urls[0]).toBe("/api/sessions/a%2Fb/widgets/w/html/2");
    await expect(loadHtmlSource({ ...target, sha256: "0".repeat(64) }, fetcher)).rejects.toThrow(
      "did not match",
    );
    const gone = (async () => new Response("", { status: 404 })) as unknown as typeof fetch;
    await expect(loadHtmlSource(target, gone)).rejects.toThrow("HTML apps are off");
  });

  test("the shell probe reads widgets.html_apps from the shell route", async () => {
    resetHtmlShellProbe();
    let calls = 0;
    const off = (async () => {
      calls += 1;
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;
    expect(await htmlShellServed(off)).toBe(false);
    expect(await htmlShellServed(off)).toBe(false);
    expect(calls).toBe(1);
    resetHtmlShellProbe();
    const on = (async () => new Response("<!doctype html>")) as unknown as typeof fetch;
    expect(await htmlShellServed(on)).toBe(true);
    resetHtmlShellProbe();
  });
});
