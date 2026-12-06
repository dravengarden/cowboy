/**
 * Minimal CDP client for the Desktop v4 keyboard-conformance audit
 * (`tools/cdp-v4-keyboard-conformance.ts`, `just v4-key-audit`).
 *
 * One browser WebSocket, one disposable BrowserContext (anonymous: own
 * storage, no cookies), one page target at a time. Keys are real
 * `Input.dispatchKeyEvent` events, so they travel the same path as a keyboard.
 */

/** CDP `Input.dispatchKeyEvent` modifier bits. */
export const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;

/** A macOS Chrome identity, so the app's `isMac` (platform.ts) picks ⌘ chords. */
export const MAC_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

const NAMED_KEYS: Record<string, readonly [code: string, vk: number, text?: string]> = {
  " ": ["Space", 32, " "],
  Escape: ["Escape", 27],
  Enter: ["Enter", 13, "\r"],
  Backspace: ["Backspace", 8],
  Tab: ["Tab", 9],
  ArrowDown: ["ArrowDown", 40],
  ArrowUp: ["ArrowUp", 38],
  "?": ["Slash", 191, "?"],
  "/": ["Slash", 191, "/"],
  ".": ["Period", 190, "."],
  ">": ["Period", 190, ">"],
  ",": ["Comma", 188, ","],
  "[": ["BracketLeft", 219, "["],
  "]": ["BracketRight", 221, "]"],
  "-": ["Minus", 189, "-"],
};

function keyCodes(key: string): readonly [string, number, string?] {
  const named = NAMED_KEYS[key];
  if (named) return named;
  if (/^[a-z]$/i.test(key))
    return [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0), key];
  if (/^\d$/.test(key)) return [`Digit${key}`, key.charCodeAt(0), key];
  return ["", 0, key.length === 1 ? key : undefined];
}

export interface PageOptions {
  width: number;
  height: number;
  /** Written to localStorage before any app script runs. */
  localStorage: Record<string, string>;
  /** Emulate a macOS Chrome (`navigator.platform` = MacIntel). */
  mac: boolean;
  /** Extra script evaluated in every new document before the app loads. */
  initScript?: string;
}

export class CdpSession {
  private seq = 0;
  private readonly inflight = new Map<number, PromiseWithResolvers<any>>();
  private sessionId = "";
  private targetId = "";
  private browserContextId = "";
  /** Bumped whenever the page navigates or its JS context is replaced (HMR, crash). */
  contextEpoch = 0;
  private constructor(private readonly ws: WebSocket) {
    ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data));
      if (m.id) {
        const p = this.inflight.get(m.id);
        this.inflight.delete(m.id);
        if (m.error) p?.reject(new Error(`${JSON.stringify(m.error)}`));
        else p?.resolve(m.result);
        return;
      }
      if (m.sessionId !== this.sessionId) return;
      if (
        m.method === "Runtime.executionContextsCleared" ||
        (m.method === "Page.frameNavigated" && !m.params.frame.parentId) ||
        m.method === "Inspector.targetCrashed"
      )
        this.contextEpoch += 1;
    };
  }

  static async connect(endpoint: string): Promise<CdpSession> {
    const version = await (await fetch(`${endpoint}/json/version`)).json();
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error(`cannot reach CDP at ${endpoint}`));
    });
    const session = new CdpSession(ws);
    ({ browserContextId: session.browserContextId } = await session.send(
      "Target.createBrowserContext",
      { disposeOnDetach: true },
    ));
    return session;
  }

  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = ++this.seq;
    const p = Promise.withResolvers<any>();
    this.inflight.set(id, p);
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    const timer = setTimeout(() => {
      if (this.inflight.delete(id)) p.reject(new Error(`CDP timeout: ${method}`));
    }, 30_000);
    return p.promise.finally(() => clearTimeout(timer));
  }

  page(method: string, params: object = {}): Promise<any> {
    return this.send(method, params, this.sessionId);
  }

  async evaluate<T>(expression: string): Promise<T> {
    const r = await this.page("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value as T;
  }

  async settle(ms = 120): Promise<void> {
    await this.evaluate(
      // rAF stalls in a hidden tab: a timer bounds the wait.
      `document.fonts.ready.then(()=>new Promise(r=>{const t=setTimeout(()=>r(true),${ms + 1000});requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(()=>{clearTimeout(t);r(true)},${ms})))}))`,
    );
  }

  /** Fresh page target (the previous one is closed) loaded with `url`. */
  async open(url: string, options: PageOptions, ready: string): Promise<void> {
    if (this.targetId)
      await this.send("Target.closeTarget", { targetId: this.targetId }).catch(() => {});
    ({ targetId: this.targetId } = await this.send("Target.createTarget", {
      url: "about:blank",
      browserContextId: this.browserContextId,
    }));
    ({ sessionId: this.sessionId } = await this.send("Target.attachToTarget", {
      targetId: this.targetId,
      flatten: true,
    }));
    await this.page("Page.enable");
    await this.page("Runtime.enable");
    await this.page("Inspector.enable").catch(() => {});
    await this.page("Emulation.setFocusEmulationEnabled", { enabled: true });
    await this.page("Emulation.setDeviceMetricsOverride", {
      width: options.width,
      height: options.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (options.mac)
      await this.page("Emulation.setUserAgentOverride", {
        userAgent: MAC_USER_AGENT,
        platform: "MacIntel",
        userAgentMetadata: {
          platform: "macOS",
          platformVersion: "15.0.0",
          architecture: "arm",
          model: "",
          mobile: false,
          brands: [{ brand: "Chromium", version: "151" }],
        },
      });
    const storage = Object.entries(options.localStorage)
      .map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)});`)
      .join("");
    await this.page("Page.addScriptToEvaluateOnNewDocument", {
      source: storage + (options.initScript ?? ""),
    });
    await this.page("Page.navigate", { url });
    for (let i = 0; i < 300; i++) {
      if (await this.evaluate<boolean>(`!!(${ready})`).catch(() => false)) break;
      if (i === 299) throw new Error(`page not ready: ${url}`);
      await Bun.sleep(100);
    }
    await this.settle(250);
    this.contextEpoch = 0;
  }

  /** One real key press (down + up). `key` is a DOM `KeyboardEvent.key`. */
  async key(key: string, modifiers = 0): Promise<void> {
    const [code, vk, plain] = keyCodes(key);
    const text = modifiers & (MOD.alt | MOD.ctrl | MOD.meta) ? undefined : plain;
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await this.page("Input.dispatchKeyEvent", {
      ...base,
      type: text ? "keyDown" : "rawKeyDown",
      ...(text ? { text, unmodifiedText: text } : {}),
    });
    await this.page("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
    await this.settle();
  }

  async keys(sequence: readonly string[]): Promise<void> {
    for (const k of sequence) await this.key(k);
  }

  async screenshot(): Promise<Buffer> {
    const { data } = await this.page("Page.captureScreenshot", { format: "png" });
    return Buffer.from(data, "base64");
  }

  async close(): Promise<void> {
    await this.send("Target.disposeBrowserContext", {
      browserContextId: this.browserContextId,
    }).catch(() => {});
    this.ws.close();
  }
}
