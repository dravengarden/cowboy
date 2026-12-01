// Host side of one scripted HTML widget document (docs/widget-html.md §3.1,
// §5): the `/html-shell.html` shell in a frame that is always exactly
// `sandbox="allow-scripts"` (an opaque origin: allow-same-origin here would
// hand agent HTML Cowboy's cookies, storage and API), wired to the browser-free
// protocol in htmlAppProtocol.ts. The frame is created detached: the stage
// store (htmlStageStore.ts) owns it and places it in exactly one slot.

import { FRAME_DENIED_FEATURES } from "../dom/domAppHost";
import { HtmlAppProtocol, type HtmlAppStart } from "./htmlAppProtocol";
import type { HtmlHostContext } from "./hostStyles";

/** The only sandbox this frame ever gets (asserted by htmlAppHost.test.ts). */
export const HTML_APP_SANDBOX = "allow-scripts";
export const HTML_SHELL_URL = "/html-shell.html";

export type HtmlAppEvents = {
  /** The guest document was written (its `close()` returned). */
  onWritten: () => void;
  /** The guest asked to send; the host must confirm before anything happens. */
  onSend: (text: string) => void;
  onKey: (key: "Escape") => void;
  onDisplayMode: (mode: "inline" | "fullscreen") => void;
  /** The frame is gone; `reason` is person-readable. */
  onStopped: (reason: string) => void;
};

export type HtmlAppHandle = {
  frame: HTMLIFrameElement;
  context: (context: HtmlHostContext, hostCss: string) => void;
  stop: (reason?: string) => void;
};

export type HtmlAppLauncher = (start: HtmlAppStart, events: HtmlAppEvents) => HtmlAppHandle;

/** Starts the shell in a new detached frame. The caller appends `frame`. */
export function startHtmlApp(start: HtmlAppStart, events: HtmlAppEvents): HtmlAppHandle {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", HTML_APP_SANDBOX);
  frame.setAttribute("allow", FRAME_DENIED_FEATURES.map((f) => `${f} 'none'`).join("; "));
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.setAttribute("title", `${start.context.cowboy.widget} v${start.context.cowboy.version}`);
  frame.setAttribute("data-html-frame", "");
  frame.style.cssText = "display:block;border:0;width:100%;height:100%;background:transparent";
  frame.src = HTML_SHELL_URL;
  let port: MessagePort | null = null;
  let ticker: ReturnType<typeof setInterval> | null = null;
  const onWindowMessage = (event: MessageEvent): void => {
    if (event.source === frame.contentWindow) protocol.windowMessage(event.origin, event.data);
  };
  const onLoad = (): void => protocol.load();
  const protocol = new HtmlAppProtocol(
    start,
    {
      openPort: (nonce, generation) => {
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = (message: MessageEvent) => protocol.port(message.data);
        // An opaque origin can only be addressed with "*"; the port is bound
        // by the nonce and generation the shell must echo first.
        frame.contentWindow?.postMessage({ t: "cowboy-html-port", nonce, generation }, "*", [
          channel.port2,
        ]);
      },
      post: (message) => port?.postMessage(message),
      end: (reason) => {
        globalThis.removeEventListener("message", onWindowMessage);
        frame.removeEventListener("load", onLoad);
        if (ticker) clearInterval(ticker);
        port?.close();
        frame.remove();
        events.onStopped(reason);
      },
      written: events.onWritten,
      send: events.onSend,
      key: events.onKey,
      displayMode: events.onDisplayMode,
    },
    { nonce: crypto.randomUUID(), generation: crypto.randomUUID() },
    () => performance.now(),
  );
  frame.addEventListener("load", onLoad);
  globalThis.addEventListener("message", onWindowMessage);
  ticker = setInterval(() => protocol.tick(), 1000);
  return {
    frame,
    context: (context, hostCss) => protocol.context(context, hostCss),
    stop: (reason = "closed") => protocol.stop(reason),
  };
}
