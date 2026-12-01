// The scripted HTML widget shell's only script (docs/widget-html.md §4.1, §5).
// It is inlined into /html-shell.html, which the Controller serves under its
// own policy (`script-src 'unsafe-inline'`, no network destination,
// `Connection-Allowlist: ()`), inside a frame that is always exactly
// `sandbox="allow-scripts"`. It loads nothing: the agent's document, the host
// styles and the host context arrive over one verified MessagePort. The shell
// then installs `window.cowboy` and replaces itself with the document through
// `document.open()`/`write()`/`close()`, which keeps this response's policy
// container. Plain JavaScript; nothing here is agent-written.
(() => {
  // The shell shares Cowboy's URL origin; its document origin is opaque.
  const PARENT = location.origin;
  const SEND_CHARS = 8000;
  let port = null;
  let booted = false;
  let context = null;

  const post = (message) => {
    if (port) port.postMessage(message);
  };
  const freeze = (value) => {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const key of Object.keys(value)) freeze(value[key]);
    }
    return value;
  };
  const styleText = (css) => {
    // A style element ends at the first `</style`; the parent validates the
    // CSS, and the shell refuses rather than let it end early.
    if (typeof css !== "string" || /<\/style/i.test(css)) throw new Error("invalid style");
    return css;
  };

  addEventListener("message", function onWindow(event) {
    if (port || event.source !== parent || event.origin !== PARENT) return;
    const data = event.data;
    if (!data || data.t !== "cowboy-html-port" || event.ports.length !== 1) return;
    if (typeof data.nonce !== "string" || typeof data.generation !== "string") return;
    removeEventListener("message", onWindow);
    // Every later message travels on the port: document.open() erases window
    // listeners, but the port and its handler survive it.
    port = event.ports[0];
    port.onmessage = (message) => onPort(message.data);
    port.postMessage({ t: "nonce", nonce: data.nonce, generation: data.generation });
  });
  parent.postMessage({ t: "cowboy-html-ready" }, PARENT);

  function onPort(message) {
    if (!message || typeof message !== "object") return;
    if (message.t === "ping") return void post({ t: "pong", n: message.n });
    if (message.t === "boot" && !booted) return void boot(message);
    if (message.t === "context" && booted) return void update(message);
  }

  function hostStyle() {
    let element = document.querySelector('style[data-cowboy="host"]');
    if (!element) {
      element = document.createElement("style");
      element.dataset.cowboy = "host";
      (document.head || document.documentElement).prepend(element);
    }
    return element;
  }

  function update(message) {
    try {
      context = freeze(message.context);
      hostStyle().textContent = styleText(message.hostCss);
      dispatchEvent(new CustomEvent("cowboy:host-context", { detail: context }));
    } catch (error) {
      post({ t: "error", text: String(error && error.message ? error.message : error) });
    }
  }

  function boot(message) {
    booted = true;
    try {
      const html = message.html;
      if (typeof html !== "string") throw new Error("no document");
      const styles = Array.isArray(message.styles) ? message.styles.map(styleText) : [];
      context = freeze(message.context);
      // The whole guest API (§5 step 3). The guest owns its realm and may
      // replace it; the parent treats every port message as untrusted.
      const api = Object.freeze({
        send: (text) => post({ t: "send", text: String(text).slice(0, SEND_CHARS) }),
        get hostContext() {
          return context;
        },
        requestDisplayMode: (mode) => {
          if (mode === "inline" || mode === "fullscreen") post({ t: "display-mode", mode });
        },
      });
      Object.defineProperty(window, "cowboy", { value: api, writable: true, configurable: true });
      // The publish validator requires a leading doctype (after an optional
      // BOM, whitespace and comments). Host variables, then frame CSS, then
      // the document's own CSS: the document wins the cascade.
      const doctype = /^\uFEFF?(?:\s|<!--[\s\S]*?-->)*<!doctype html\s*>/i.exec(html);
      const head = doctype ? doctype[0] : "<!doctype html>";
      const rest = doctype ? html.slice(doctype[0].length) : html;
      const names = ["host", "frame"];
      const injected = styles
        .slice(0, 2)
        .map((css, index) => `<style data-cowboy="${names[index]}">${css}</style>`)
        .join("");
      post({ t: "writing" });
      document.open();
      document.write(head + injected + rest);
      document.close();
      // Escape forwarding (§5 step 5): best effort, after open() erased the
      // shell's window listeners.
      addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Escape") post({ t: "key", key: "Escape" });
        },
        true,
      );
      post({ t: "written" });
    } catch (error) {
      post({
        t: "error",
        text: String(error && error.message ? error.message : error).slice(0, 300),
      });
    }
  }
})();
