import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { HTML_APP_SANDBOX } from "./htmlAppHost";
import { htmlAppsAdmittedFor } from "./htmlAppsEnabled";
import {
  HtmlAppProtocol,
  MISSED_HEARTBEATS,
  PORT_MESSAGES_PER_SECOND,
  READY_TIMEOUT_MS,
  SENDS_PER_WINDOW,
  WRITTEN_TIMEOUT_MS,
} from "./htmlAppProtocol";
import type { HtmlHostContext } from "./hostStyles";

const context = { theme: "light" } as HtmlHostContext;
const ids = { nonce: "n-1", generation: "g-1" };

function harness() {
  let now = 0;
  const log: string[] = [];
  const posted: Record<string, unknown>[] = [];
  const protocol = new HtmlAppProtocol(
    { html: "<!doctype html><p>x</p>", styles: [":root{}"], context },
    {
      openPort: (nonce, generation) => log.push(`port ${nonce} ${generation}`),
      post: (message) => posted.push(message),
      end: (reason) => log.push(`end ${reason}`),
      written: () => log.push("written"),
      send: (text) => log.push(`send ${text}`),
      key: (key) => log.push(`key ${key}`),
      displayMode: (mode) => log.push(`mode ${mode}`),
    },
    ids,
    () => now,
  );
  const advance = (ms: number): void => {
    now += ms;
  };
  /** Shell load, ready, nonce echo, writing, written. */
  const boot = (): void => {
    protocol.load();
    protocol.windowMessage("null", { t: "cowboy-html-ready" });
    protocol.port({ t: "nonce", ...ids });
    protocol.port({ t: "writing" });
    protocol.port({ t: "written" });
  };
  return { protocol, log, posted, advance, boot };
}

describe("scripted HTML shell protocol (docs/widget-html.md §5)", () => {
  test("handshake, boot with the source, styles and context, then running", () => {
    const h = harness();
    h.boot();
    expect(h.log).toEqual(["port n-1 g-1", "written"]);
    expect(h.posted[0]).toEqual({
      t: "boot",
      html: "<!doctype html><p>x</p>",
      styles: [":root{}"],
      context,
    });
    expect(h.protocol.phase).toBe("running");
  });

  test("exactly one extra load after writing; any other load is a navigation", () => {
    const early = harness();
    early.protocol.load();
    early.protocol.load();
    expect(early.log.at(-1)).toBe("end This app stopped: it tried to navigate.");

    const h = harness();
    h.boot();
    h.protocol.load();
    expect(h.protocol.phase).toBe("running");
    h.protocol.load();
    expect(h.protocol.phase).toBe("ended");
    expect(h.log.at(-1)).toBe("end This app stopped: it tried to navigate.");
  });

  test("the close() load may come before written", () => {
    const h = harness();
    h.protocol.load();
    h.protocol.windowMessage("null", { t: "cowboy-html-ready" });
    h.protocol.port({ t: "nonce", ...ids });
    h.protocol.port({ t: "writing" });
    h.protocol.load();
    h.protocol.port({ t: "written" });
    expect(h.protocol.phase).toBe("running");
  });

  test("a dom_app ready, a non-opaque origin or a second window message stop it", () => {
    const dom = harness();
    dom.protocol.windowMessage("null", { t: "cowboy-dom-ready" });
    expect(dom.protocol.phase).toBe("ended");
    const origin = harness();
    origin.protocol.windowMessage("https://cowboy.example", { t: "cowboy-html-ready" });
    expect(origin.protocol.phase).toBe("ended");
    const twice = harness();
    twice.boot();
    twice.protocol.windowMessage("null", { t: "cowboy-html-ready" });
    expect(twice.log.at(-1)).toBe("end This app stopped: it sent unexpected messages.");
  });

  test("a wrong nonce or generation is refused before boot", () => {
    const h = harness();
    h.protocol.load();
    h.protocol.windowMessage("null", { t: "cowboy-html-ready" });
    h.protocol.port({ t: "nonce", nonce: "n-1", generation: "other" });
    expect(h.posted).toEqual([]);
    expect(h.log.at(-1)).toBe("end The app could not be verified.");
  });

  test("a port flood, malformed data or an unknown type stops it", () => {
    const flood = harness();
    flood.boot();
    for (let i = 0; i < PORT_MESSAGES_PER_SECOND; i += 1) flood.protocol.port({ t: "pong" });
    expect(flood.protocol.phase).toBe("ended");
    const bad = harness();
    bad.boot();
    bad.protocol.port("text");
    expect(bad.protocol.phase).toBe("ended");
    const unknown = harness();
    unknown.boot();
    unknown.protocol.port({ t: "eval" });
    expect(unknown.protocol.phase).toBe("ended");
  });

  test("timeouts: 5 s to ready, 10 s from boot to written", () => {
    const ready = harness();
    ready.protocol.load();
    ready.advance(READY_TIMEOUT_MS);
    ready.protocol.tick();
    expect(ready.log.at(-1)).toBe("end The app did not start in time.");
    const written = harness();
    written.protocol.load();
    written.protocol.windowMessage("null", { t: "cowboy-html-ready" });
    written.protocol.port({ t: "nonce", ...ids });
    written.advance(WRITTEN_TIMEOUT_MS - 1);
    written.protocol.tick();
    expect(written.protocol.phase).toBe("booting");
    written.advance(1);
    written.protocol.tick();
    expect(written.log.at(-1)).toBe("end The app did not finish loading in time.");
  });

  test("heartbeats: pings while running, three missed stop it, a pong resets", () => {
    const h = harness();
    h.boot();
    for (let i = 0; i < MISSED_HEARTBEATS; i += 1) {
      h.advance(1000);
      h.protocol.tick();
    }
    expect(h.posted.filter((m) => m["t"] === "ping")).toHaveLength(MISSED_HEARTBEATS);
    h.protocol.port({ t: "pong" });
    h.advance(1000);
    h.protocol.tick();
    expect(h.protocol.phase).toBe("running");
    for (let i = 0; i < MISSED_HEARTBEATS; i += 1) {
      h.advance(1000);
      h.protocol.tick();
    }
    expect(h.log.at(-1)).toBe("end This app stopped responding.");
  });

  test("guest sends are bounded to 3 per 30 s and 2,000 characters", () => {
    const h = harness();
    h.boot();
    for (let i = 0; i < SENDS_PER_WINDOW + 2; i += 1) h.protocol.port({ t: "send", text: `s${i}` });
    expect(h.log.filter((line) => line.startsWith("send "))).toEqual([
      "send s0",
      "send s1",
      "send s2",
    ]);
    expect(h.protocol.droppedSends).toBe(2);
    h.advance(30_000);
    h.protocol.port({ t: "send", text: "x".repeat(3000) });
    expect(h.log.at(-1)).toBe(`send ${"x".repeat(2000)}`);
  });

  test("Escape, display-mode requests and context updates", () => {
    const h = harness();
    h.protocol.context(context, "css");
    expect(h.posted).toEqual([]);
    h.boot();
    h.protocol.port({ t: "key", key: "Escape" });
    h.protocol.port({ t: "display-mode", mode: "fullscreen" });
    h.protocol.port({ t: "display-mode", mode: "pip" });
    expect(h.log.slice(-2)).toEqual(["key Escape", "mode fullscreen"]);
    h.protocol.context(context, "css");
    expect(h.posted.at(-1)).toEqual({ t: "context", context, hostCss: "css" });
  });
});

describe("scripted HTML frame and shell", () => {
  test("the sandbox is exactly allow-scripts", () => {
    expect(HTML_APP_SANDBOX).toBe("allow-scripts");
    const host = readFileSync(new URL("./htmlAppHost.ts", import.meta.url), "utf8");
    expect(host.match(/setAttribute\("sandbox", [^)]+\)/g) ?? []).toEqual([
      'setAttribute("sandbox", HTML_APP_SANDBOX)',
    ]);
  });

  test("no HTML widget source grants same-origin or other sandbox powers", () => {
    const dir = new URL("./", import.meta.url);
    for (const file of readdirSync(dir).filter((name) => !name.includes(".test."))) {
      const source = readFileSync(new URL(file, dir), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      for (const token of [
        "allow-same-origin",
        "allow-popups",
        "allow-top-navigation",
        "allow-forms",
        "allow-modals",
      ]) {
        expect(source.includes(token), `${file} grants ${token}`).toBe(false);
      }
    }
  });

  test("the shell script never ends its own element and uses the HTML message names", () => {
    const boot = readFileSync(new URL("./htmlShellBoot.js", import.meta.url), "utf8");
    expect(/<\/script/i.test(boot)).toBe(false);
    expect(boot).toContain('"cowboy-html-ready"');
    expect(boot).toContain('"cowboy-html-port"');
    expect(boot).not.toContain("cowboy-dom-");
    expect(boot).toContain("document.open()");
  });

  test("admission follows its own table and excludes shells", () => {
    const chrome = (version: string, platform = "macOS") => ({
      navigator: {
        userAgentData: { brands: [{ brand: "Google Chrome", version }], mobile: false, platform },
      } as unknown as Navigator,
    });
    expect(htmlAppsAdmittedFor(chrome("158"))).toBe(true);
    expect(htmlAppsAdmittedFor(chrome("157"))).toBe(false);
    expect(htmlAppsAdmittedFor(chrome("158", "Windows"))).toBe(false);
    expect(htmlAppsAdmittedFor({ ...chrome("158"), webkit: { messageHandlers: {} } })).toBe(false);
    expect(htmlAppsAdmittedFor({ ...chrome("158"), __TAURI_INTERNALS__: {} })).toBe(false);
  });
});
