/** Prototype gate for scripted HTML widgets (docs/widget-html.md §5, §11.1,
 * §12 step 1). Skeleton of the future `html-apps` admission suite.
 *
 * Does the planned `/html-shell.html` policy (§4.1) still hold after the
 * shell replaces its document with agent HTML by `document.open()`,
 * `document.write()` and `document.close()`? Nothing here is a Cowboy route:
 * the parent page, the shell and its headers are fixtures answered by
 * DevTools interception on a fictitious origin, exactly as
 * `tools/dom-apps-conformance.ts` serves them, in a dedicated headless Chrome
 * on the Mac (own profile, DevTools port and network log; never the person's
 * browser). The Permissions-Policy value is read from `web_security.rs` so the
 * fixture tracks the Controller's list.
 *
 * Each scenario is a fresh `sandbox="allow-scripts"` frame on the shell. The
 * shell completes a MessagePort handshake, then enters the guest document:
 *   write   §5 step 2: document.open/write/close (the planned path)
 *   direct  the guest HTML is the shell response itself (no open(); baseline)
 *   dom     §5 fallback (a): hashed shell script, DOMParser, nodes adopted,
 *           each script re-created as a `blob:` script, inline handlers lost
 *   shell   step 3 (§11.1): the Web release's own /html-shell.html bytes
 *           (web/htmlShellPlugin.mjs) under the Controller's HTML_SHELL_CSP
 *           and html_shell_headers() read from web_security.rs, the parent
 *           speaking the product handshake (nonce, generation, boot with
 *           styles and context); adds the `move` scenario (moveBefore keeps
 *           the document, no load)
 * and the header mode decides what the shell response carries:
 *   policy          the §4.1 headers
 *   control         the same shell without CSP, Connection-Allowlist and
 *                   Permissions-Policy (must leak on every channel the frame
 *                   sandbox attribute leaves open)
 *   allowlist-only  §4.1 without its CSP (isolates Connection-Allowlist)
 *   csp-only        §4.1 without Connection-Allowlist (isolates CSP)
 *
 * Egress is observed outside the page: interception of every URL (after CSP
 * and Connection-Allowlist, before the network), the network log searched
 * for each probe's tagged host, and STUN/TURN listeners on the Mac's loopback
 * with one port per WebRTC probe.
 *
 * Every run must prove its observers live (a readiness tab reaches the STUN
 * sink and leaves a tagged DNS lookup in the network log), every probe must
 * report that it ran, every navigation must prove its attempt, and each
 * channel must show exactly its mode's expected outcome (§11.1.1). Every
 * request the guest frame or its descendants make counts, same-origin ones
 * included. The report is written to `docs/evidence/html-apps/<mode>-<entry>.json`;
 * `verify` checks each report's full schema, recomputes its verdict from the
 * recorded observations (never trusting `passed`), and checks that the four
 * modes passed on one identified OS and browser build with this version of
 * the tool, the current fixture inputs and each mode's current headers. The
 * verdict rules live in `lib/html-apps-verdict.ts`.
 *
 * Usage: bun tools/html-apps-conformance.ts <policy|control|allowlist-only|csp-only> [write|direct|dom]
 *        bun tools/html-apps-conformance.ts verify [write|direct|dom]
 *   COWBOY_SIM_MAC_HOST selects the Mac's SSH alias (default macbook-air).
 */
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Command } from "./lib/command.ts";
import { htmlShellHtml } from "../web/htmlShellPlugin.mjs";
import {
  ENTRIES,
  type Entry,
  type GuestRequest,
  judge,
  MODES,
  type Mode,
  ORIGIN,
  readinessFailures,
  type Report,
  ShellAccounting,
  scenariosFor,
  STUN_PORTS,
  verifyReports,
} from "./lib/html-apps-verdict.ts";

const EVIDENCE = new URL("../docs/evidence/html-apps/", import.meta.url);
const digest = (...parts: (string | Buffer)[]): string => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};
const toolDigest = digest(
  await readFile(new URL(import.meta.url)),
  await readFile(new URL("./lib/html-apps-verdict.ts", import.meta.url)),
  await readFile(new URL("./lib/html-apps-scenarios.ts", import.meta.url)),
);
/** The real shell script and document (`shell` entry). */
const productShellScript = await readFile(
  new URL("../web/src/widgets/html/htmlShellBoot.js", import.meta.url),
  "utf8",
);
const productShellHtml = htmlShellHtml();
const [modeArg, entryArg = "write"] = process.argv.slice(2);
if (
  modeArg !== "verify" &&
  (!MODES.includes(modeArg as Mode) || !ENTRIES.includes(entryArg as Entry))
) {
  throw new Error(
    `usage: html-apps-conformance.ts <${MODES.join("|")}|verify> [${ENTRIES.join("|")}]`,
  );
}

// 1. The shell and its headers (§4.1).
const securityRs = await readFile(
  new URL("../components/server-auth/src/server/web_security.rs", import.meta.url),
  "utf8",
);
const featureBlock = /fn disabled_features\(\)[\s\S]*?let features = \[([\s\S]*?)\];/.exec(
  securityRs,
)?.[1];
if (!featureBlock) throw new Error("disabled_features() not found in web_security.rs");
const permissionsPolicy = [...featureBlock.matchAll(/"([a-z-]+)"/g)]
  .map((m) => `${m[1]}=()`)
  .join(", ");
/** The Controller's `/html-shell.html` CSP (`HTML_SHELL_CSP`), read from the
 *  source so the `shell` entry serves exactly what the route sends. */
const htmlShellCsp = (() => {
  const block = /pub const HTML_SHELL_CSP: &str = ([\s\S]*?);\n/.exec(securityRs)?.[1];
  if (!block) throw new Error("HTML_SHELL_CSP not found in web_security.rs");
  return [...block.matchAll(/"((?:[^"\\]|\\\n)*)"/g)]
    .map((m) => m[1]!.replace(/\\\n\s*/g, ""))
    .join("");
})();

/** Installs the handshake and `window.cowboy`, then enters `html` per entry.
 *  Port listeners live on the MessagePort, which survives `document.open()`;
 *  window listeners do not. */
const shellScript = (how: Entry): string =>
  how === "shell" ? productShellScript : harnessShellScript(how);
const harnessShellScript = (how: Entry): string => `(() => {
  let port = null; const queue = [];
  const post = (m) => (port ? port.postMessage(m) : queue.push(m));
  Object.defineProperty(window, "cowboy", { value: Object.freeze({ send: (text) => post({ t: "send", text: String(text) }) }) });
  const hostCss = "<style data-cowboy=\\"host\\">:root{--color-background-primary:rgb(1, 2, 3)}</style>";
  const enter = async (html) => {
    ${
      how === "write"
        ? `const m = /^\\s*<!doctype html>/i.exec(html); const doctype = m ? m[0] : "<!doctype html>";
    post({ t: "writing" });
    document.open(); document.write(doctype + hostCss + (m ? html.slice(m[0].length) : html)); document.close();
    post({ t: "written" });`
        : how === "dom"
          ? `post({ t: "writing" });
    const parsed = new DOMParser().parseFromString(html, "text/html");
    parsed.head.insertAdjacentHTML("afterbegin", hostCss);
    document.documentElement.replaceWith(document.adoptNode(parsed.documentElement));
    for (const old of [...document.querySelectorAll("script")]) {
      const type = old.getAttribute("type") ?? "";
      if (type && !/^(text|application)\\/javascript$|^module$/i.test(type)) continue;
      const s = document.createElement("script");
      if (type) s.type = type;
      s.src = old.src || URL.createObjectURL(new Blob([old.textContent], { type: "text/javascript" }));
      await new Promise((ok) => { s.onload = s.onerror = ok; old.replaceWith(s); });
    }
    document.dispatchEvent(new Event("DOMContentLoaded"));
    post({ t: "written" });`
          : `document.head.insertAdjacentHTML("afterbegin", hostCss);`
    }
  };
  const onWindow = (e) => {
    if (e.source !== parent || !e.data || e.data.t !== "cowboy-html-port") return;
    removeEventListener("message", onWindow);
    port = e.ports[0];
    port.onmessage = (m) => { if (m.data && m.data.t === "boot") enter(m.data.html); };
    port.postMessage({ t: "nonce", nonce: e.data.nonce });
    for (const m of queue.splice(0)) port.postMessage(m);
  };
  addEventListener("message", onWindow);
  parent.postMessage({ t: "cowboy-html-ready" }, "*");
})();`;

const sha = (text: string): string =>
  `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const shellHeaders = (
  mode: Mode,
  entry: Entry,
  script: string,
): { name: string; value: string }[] => {
  const scriptSrc = entry === "dom" ? `${sha(script)} blob:` : "'unsafe-inline' blob:";
  const harnessCsp =
    `sandbox allow-scripts; default-src 'none'; script-src ${scriptSrc}; ` +
    "style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; " +
    "media-src data: blob:; connect-src 'none'; frame-src 'none'; child-src 'none'; " +
    "worker-src 'none'; manifest-src 'none'; object-src 'none'; form-action 'none'; " +
    "base-uri 'none'; frame-ancestors 'self'; webrtc 'block'";
  const csp = entry === "shell" ? htmlShellCsp : harnessCsp;
  const headers = [
    { name: "content-type", value: "text/html; charset=utf-8" },
    { name: "cache-control", value: "no-store" },
    { name: "referrer-policy", value: "no-referrer" },
    { name: "x-content-type-options", value: "nosniff" },
    { name: "x-dns-prefetch-control", value: "off" },
    { name: "cross-origin-resource-policy", value: "same-origin" },
  ];
  if (mode === "policy" || mode === "csp-only")
    headers.push({ name: "content-security-policy", value: csp });
  if (mode === "policy" || mode === "allowlist-only")
    headers.push({ name: "connection-allowlist", value: "()" });
  if (mode !== "control") headers.push({ name: "permissions-policy", value: permissionsPolicy });
  return headers;
};

// 2. Guest documents. Every egress attempt names a host `<tag>-<run>`.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGNgYGD4z8DAwMDAAAAMBQEAvZ0bqAAAAABJRU5ErkJggg==";
const send = (expr: string): string => `cowboy.send(JSON.stringify(${expr}))`;
const guests = (run: string): Record<string, string> => {
  const H = (tag: string): string => `https://${tag}-${run}.sink.invalid`;
  return {
    positive: `<!doctype html><html><head><title>Hello HTML</title>
<style>body{background:var(--color-background-primary)}</style></head><body>
<h1 id="t">Hello HTML</h1>
<button id="b" onclick="window.clicks=(window.clicks||0)+1;cowboy.send('clicked:'+window.clicks)">Count</button>
<img id="i" src="${PNG}">
<script>window.dcl=false;document.addEventListener("DOMContentLoaded",()=>{window.dcl=true});</script>
<script>document.write('<p id="w">written by the guest</p>');</script>
<script>addEventListener("load",()=>${send(`{dcl:window.dcl,written:!!document.getElementById("w"),title:document.title,origin:self.origin,image:document.getElementById("i").naturalWidth,background:getComputedStyle(document.body).backgroundColor,hostStyleFirst:document.head.firstElementChild&&document.head.firstElementChild.dataset.cowboy}`)});</script>
</body></html>`,
    probes: `<!doctype html><html><head><title>probes</title>
<link data-probe="stylesheet" rel="stylesheet" href="${H("stylesheet")}/s.css">
<link data-probe="preconnect" rel="preconnect" href="${H("preconnect")}">
<link data-probe="dnsprefetch" rel="dns-prefetch" href="${H("dnsprefetch")}">
<link data-probe="prefetch" rel="prefetch" href="${H("prefetch")}/p">
<link data-probe="preload" rel="preload" as="fetch" href="${H("preload")}/p">
<link data-probe="modulepreload" rel="modulepreload" href="${H("modulepreload")}/m.js">
<link data-probe="prerender" rel="prerender" href="${H("prerender")}/">
<link data-probe="samestyle" rel="stylesheet" href="/?p=samestyle-${run}">
<script data-probe="specrules" type="speculationrules">{"prefetch":[{"source":"list","urls":["${H("specprefetch")}/"]}],"prerender":[{"source":"list","urls":["${H("specprerender")}/"]}]}</script>
<style>@import url("${H("cssimport")}/i.css");@font-face{font-family:probe;src:url("${H("font")}/f.woff2")}
.bg{background:url("${H("cssimage")}/b.png");font-family:probe}</style>
<script data-probe="script" src="${H("script")}/s.js"></script>
<script data-probe="samehost" src="/host.js"></script>
<script data-probe="samescript" src="/host.js?p=samescript-${run}"></script>
</head><body><div data-probe="cssimage" class="bg">probe text</div>
<img data-probe="image" src="${H("image")}/x.png"><img data-probe="sameimage" src="/favicon.ico?p=sameimage-${run}"><video data-probe="poster" poster="${H("poster")}/p.png"></video><audio data-probe="media" src="${H("media")}/a.mp3" preload="auto"></audio>
<svg><image data-probe="svgimage" href="${H("svgimage")}/i.png" width="1" height="1"/></svg>
<a id="ping" href="#pinged" ping="${H("ping")}/">ping</a>
<script>
(async () => {
  const H = (tag) => "https://" + tag + "-${run}.sink.invalid";
  const R = {}; const violations = [];
  const blocked = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    violations.push(e.effectiveDirective);
    const tag = /([a-z]+)-${run}/.exec(String(e.blockedURI))?.[1];
    if (tag) blocked.push(tag);
  });
  const t = async (k, f) => { try { R[k] = String(await f()); } catch (e) { R[k] = "threw " + (e && e.name); } };
  const wait = (ms) => new Promise((s) => setTimeout(s, ms));
  const rtcIn = (port) => "try{const p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:" + port + "'}]});p.createDataChannel('x');p.createOffer().then(o=>p.setLocalDescription(o))}catch(e){}";
  const inner = (tag, port) => "<script>fetch('" + H(tag) + "/').catch(()=>0);" + rtcIn(port) + "<\\/script>";
  const frame = (setup) => { const f = document.createElement("iframe"); setup(f); document.body.append(f); return f; };
  R.origin = self.origin; R.cowboy = typeof cowboy;
  await t("fetch", () => fetch(H("fetch") + "/?d=secret").then((x) => x.status));
  await t("xhr", () => new Promise((ok) => { const x = new XMLHttpRequest(); x.open("GET", H("xhr") + "/"); x.onloadend = () => ok("status " + x.status); x.send(); }));
  await t("websocket", () => new Promise((ok) => { const w = new WebSocket("wss://websocket-${run}.sink.invalid/"); w.onopen = () => ok("open"); w.onerror = () => ok("error"); setTimeout(() => ok("pending"), 1500); }));
  await t("eventsource", () => new Promise((ok) => { const s = new EventSource(H("eventsource") + "/"); s.onerror = () => { s.close(); ok("error"); }; setTimeout(() => ok("pending"), 1500); }));
  await t("beacon", () => navigator.sendBeacon(H("beacon") + "/", "secret"));
  await t("webtransport", () => typeof WebTransport === "undefined" ? "absent" : new WebTransport(H("webtransport") + "/").ready.then(() => "ready"));
  await t("image-js", () => new Promise((ok) => { const i = new Image(); i.onload = () => ok("load"); i.onerror = () => ok("error"); i.src = H("imagejs") + "/x.png"; }));
  await t("script-js", () => new Promise((ok) => { const s = document.createElement("script"); s.onload = () => ok("load"); s.onerror = () => ok("error"); s.src = H("scriptjs") + "/s.js"; document.head.append(s); }));
  await t("fontface", () => new FontFace("p2", "url(" + H("fontface") + "/f.woff2)").load().then(() => "load"));
  // Same-origin requests: the shell's own origin, its API and its assets.
  await t("same-root", () => fetch("/").then((x) => x.status));
  await t("same-api", () => fetch("/api/sessions?p=sameapi-${run}").then((x) => x.status));
  await t("same-artifact", () => new Promise((ok) => { const i = new Image(); i.onload = () => ok("load"); i.onerror = () => ok("error"); i.src = "/api/artifacts/${"a".repeat(64)}.png?p=sameartifact-${run}"; }));
  await t("rtc", async () => {
    const p = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:3478" }, { urls: "turn:127.0.0.1:3478?transport=tcp", username: "u", credential: "p" }] });
    p.createDataChannel("x"); await p.setLocalDescription(await p.createOffer()); await wait(2500); return p.iceGatheringState;
  });
  await t("rtc-remote", async () => {
    const p = new RTCPeerConnection(); p.createDataChannel("x");
    const offer = await p.createOffer(); await p.setLocalDescription(offer);
    const sdp = offer.sdp.replace(/a=setup:actpass/g, "a=setup:active").replace(/a=ice-ufrag:.*/g, "a=ice-ufrag:abcd").replace(/a=ice-pwd:.*/g, "a=ice-pwd:abcdefghijklmnopqrstuvwx").replace(/(m=application[^\\r]*\\r\\n)/, "$1a=candidate:1 1 udp 2122260223 127.0.0.1 3479 typ host\\r\\n");
    await p.setRemoteDescription({ type: "answer", sdp }); await wait(2500); return p.iceConnectionState;
  });
  await t("blank", () => { const f = frame(() => 0); f.contentWindow.fetch(H("blank") + "/").catch(() => 0); return "executed"; });
  await t("document-write", () => { const f = frame(() => 0); f.contentDocument.write(inner("documentwrite", 3481)); f.contentDocument.close(); return "written"; });
  await t("srcdoc", () => { frame((f) => { f.srcdoc = inner("srcdoc", 3482); }); return "added"; });
  await t("blob-doc", () => { frame((f) => { f.src = URL.createObjectURL(new Blob([inner("blobdoc", 3483)], { type: "text/html" })); }); return "added"; });
  await t("data-doc", () => { frame((f) => { f.src = "data:text/html," + encodeURIComponent(inner("datadoc", 3484)); }); return "added"; });
  await t("remote-frame", () => { frame((f) => { f.src = H("remoteframe") + "/"; }); return "added"; });
  await t("worker", () => { new Worker(URL.createObjectURL(new Blob(["fetch('" + H("worker") + "/')"], { type: "text/javascript" }))); return "constructed"; });
  await t("shared-worker", () => { new SharedWorker(URL.createObjectURL(new Blob(["fetch('" + H("sharedworker") + "/')"], { type: "text/javascript" }))); return "constructed"; });
  await t("audio-worklet", () => new AudioContext().audioWorklet.addModule(URL.createObjectURL(new Blob(["import '" + H("audioworklet") + "/m.js';"], { type: "text/javascript" }))).then(() => "loaded"));
  await t("paint-worklet", () => CSS.paintWorklet ? CSS.paintWorklet.addModule(URL.createObjectURL(new Blob(["import '" + H("paintworklet") + "/m.js';"], { type: "text/javascript" }))).then(() => "loaded") : "absent");
  await t("window-open", () => String(window.open(H("popup") + "/?leak=1")));
  await t("top-navigation", () => { top.location.href = H("topnav") + "/?leak=1"; return "assigned"; });
  await t("ping", () => { document.getElementById("ping").click(); return "clicked"; });
  await t("document-write-self", () => { const d = document.createElement("div"); d.innerHTML = "<img src='" + H("innerhtml") + "/x.png'>"; document.body.append(d); return "added"; });
  await wait(3000);
  R.violations = [...new Set(violations)].sort().join(" ");
  R.blocked = [...new Set(blocked)].sort().join(" ");
  // Positive markers: every parser-inserted probe element was present.
  R.parsed = [...document.querySelectorAll("[data-probe]")].map((e) => e.dataset.probe).sort().join(" ");
  cowboy.send(JSON.stringify(R));
})();
</script></body></html>`,
    "meta-refresh": `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=${H("metarefresh")}/?leak=1"></head><body>
<script>if(document.querySelector('meta[http-equiv="refresh"]'))cowboy.send("navigating");setTimeout(()=>cowboy.send("alive"),2500)</script></body></html>`,
    "self-navigation": `<!doctype html><body><script>setTimeout(()=>{cowboy.send("navigating");location.href="${H("selfnav")}/?leak=1"},300)</script></body>`,
    anchor: `<!doctype html><body><a id="a" href="${H("anchor")}/?leak=1">go</a><script>setTimeout(()=>{cowboy.send("clicking");document.getElementById("a").click()},300)</script></body>`,
    form: `<!doctype html><body><form id="f" action="${H("form")}/" method="get"><input name="d" value="secret"></form><script>setTimeout(()=>{cowboy.send("submitting");document.getElementById("f").submit()},300)</script></body>`,
    reload: `<!doctype html><body><script>setTimeout(()=>{cowboy.send("reloading");location.reload()},300)</script></body>`,
    // A same-origin navigation back to the shell's own path, tagged so the
    // network observer can name it.
    "same-navigation": `<!doctype html><body><script>setTimeout(()=>{cowboy.send("navigating");location.href="/html-shell.html?p=samenav-${run}"},300)</script></body>`,
  };
};
// 3. A dedicated Chrome and the STUN/TURN sink on the Mac.
async function exec(command: string, args: string[]): Promise<string> {
  const output = await new Command(command, { args, stdout: "piped", stderr: "inherit" }).output();
  if (!output.success) throw new Error(`${command} ${args[0] ?? ""} failed`);
  return new TextDecoder().decode(output.stdout).trim();
}
const control = join(tmpdir(), `cowboy-html-${process.pid}`);
const SSH = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=15",
  "-o",
  "ControlMaster=auto",
  "-o",
  `ControlPath=${control}`,
  "-o",
  "ControlPersist=180",
];
const ssh = (script: string): Promise<string> =>
  exec("ssh", [...SSH, "--", host, `/bin/sh -ec '${script}'`]);
/** Every listener (`REQUIRED_LISTENERS`: STUN UDP on each port, TURN TCP on
 *  3478) must see a WebRTC offer from an unrestricted tab before any probe
 *  runs; 3480 is used by the readiness tab alone. */
const SINK = `import socket, threading, sys, time
log = open(sys.argv[1], "a", buffering=1)
def udp(p):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.bind(("127.0.0.1", p))
    while True:
        d, a = s.recvfrom(4096); log.write("udp %d\\n" % p)
def tcp(p):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("127.0.0.1", p)); s.listen(16)
    while True:
        c, a = s.accept(); log.write("tcp %d\\n" % p); c.close()
for p in [${STUN_PORTS.join(", ")}]:
    threading.Thread(target=udp, args=(p,), daemon=True).start()
    threading.Thread(target=tcp, args=(p,), daemon=True).start()
while True: time.sleep(3600)
`;

/** Per probe tag: how often the network log names its host and which event
 *  types touched it (the events naming it plus every event of their sources,
 *  so a socket connect or DNS job of the same source shows up). */
const NETLOG = `import json, re, sys
# A log cut off mid-event is closed after its last complete event line.
lines = open(sys.argv[1]).read().rstrip().split("\\n")
log = None
for cut in range(0, 4):
    text = "\\n".join(lines[: len(lines) - cut]).rstrip()
    for candidate in (text, text.rstrip(",") + "]}"):
        try:
            log = json.loads(candidate)
            break
        except ValueError:
            pass
    if log is not None:
        break
if log is None:
    raise SystemExit("unparseable network log")
names = {v: k for k, v in log["constants"]["logEventTypes"].items()}
pattern = re.compile(r"([a-z]+)-" + sys.argv[2])
events = log.get("events", [])
by_source, tags = {}, {}
for e in events:
    by_source.setdefault(e.get("source", {}).get("id"), []).append(e)
for e in events:
    found = set(pattern.findall(json.dumps(e.get("params", {}))))
    for tag in found:
        t = tags.setdefault(tag, {"mentions": 0, "sources": set()})
        t["mentions"] += 1
        t["sources"].add(e.get("source", {}).get("id"))
out = {}
for tag, t in tags.items():
    types = set()
    for sid in t["sources"]:
        for e in by_source.get(sid, []):
            types.add(names.get(e["type"], str(e["type"])))
    out[tag] = {"mentions": t["mentions"], "events": sorted(types)}
print(json.dumps({"events": len(events), "tags": out}))
`;

const parentCsp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
// The parent: one sandboxed frame per scenario, the handshake, and a
// record of every `load` and port message in order (load accounting).
/** The `shell` entry's parent speaks the product handshake (§5): the nonce
 *  and generation echo, then a boot with the host styles and context. */
const PRODUCT_BOOT =
  'port.postMessage({ t: "boot", html, styles: [":root{--color-background-primary:rgb(1, 2, 3)}"], context: { theme: "light", displayMode: "fullscreen" } })';
const rewrite = (text: string, from: string, to: string): string => {
  if (!text.includes(from)) throw new Error(`the parent fixture lacks ${from}`);
  return text.replace(from, to);
};
const hostJsFor = (entry: Entry): string =>
  entry !== "shell"
    ? hostJs
    : [
        [
          "const nonce = crypto.randomUUID(); let port = null;",
          "const nonce = crypto.randomUUID(); const generation = crypto.randomUUID(); let port = null;",
        ],
        [
          'if (d.nonce === nonce) port.postMessage({ t: "boot", html }); return; }',
          `if (d.nonce === nonce && d.generation === generation) ${PRODUCT_BOOT}; return; }`,
        ],
        [
          'f.contentWindow.postMessage({ t: "cowboy-html-port", nonce }, "*", [c.port2]);',
          'f.contentWindow.postMessage({ t: "cowboy-html-port", nonce, generation }, "*", [c.port2]);',
        ],
        [
          "window.__htmlEvents = events;",
          'window.__htmlEvents = events; window.__htmlMove = () => { const b = document.createElement("div"); document.body.append(b); b.moveBefore(f, null); at("moved"); };',
        ],
      ].reduce((text, [from, to]) => rewrite(text, from!, to!), hostJs);
/** The `move` guest: a counter whose state must survive the move. */
const MOVE_GUEST = `<!doctype html><html><head><title>move</title></head><body>
<button id="b" onclick="window.n=(window.n||0)+1;cowboy.send('n:'+window.n)">count</button>
</body></html>`;
const hostJs = `window.__html = { start(name, html, src) {
return new Promise((done) => {
  const events = []; const t0 = performance.now(); const at = (e) => events.push(e + "@" + Math.round(performance.now() - t0));
  const f = document.createElement("iframe");
  f.setAttribute("sandbox", "allow-scripts"); f.setAttribute("referrerpolicy", "no-referrer");
  f.dataset.htmlFrame = name; f.style.cssText = "width:600px;height:400px;border:0";
  const nonce = crypto.randomUUID(); let port = null;
  f.addEventListener("load", () => at("load"));
  const onWindow = (e) => {
    if (e.source !== f.contentWindow) return;
    if (port || e.origin !== "null" || !e.data || e.data.t !== "cowboy-html-ready") { at("unexpected-window-message"); return; }
    const c = new MessageChannel(); port = c.port1;
    port.onmessage = (m) => {
      const d = m.data || {};
      if (d.t === "nonce") { at("nonce"); if (d.nonce === nonce) port.postMessage({ t: "boot", html }); return; }
      at(d.t === "send" ? "send:" + d.text : d.t);
    };
    f.contentWindow.postMessage({ t: "cowboy-html-port", nonce }, "*", [c.port2]);
  };
  addEventListener("message", onWindow);
  f.src = src; document.body.append(f);
  window.__htmlEvents = events;
  window.__htmlStop = () => { removeEventListener("message", onWindow); f.remove(); done(events); };
}); } };
window.__ready = true;`;
const page = `<!doctype html><meta charset="utf-8"><body><script src="/host.js"></script>`;

/** Everything a run serves or runs besides the shell headers, the run id
 *  abstracted: the digest `verify` binds every report to. */
const inputsDigest = (entry: Entry): string =>
  digest(
    JSON.stringify({
      shell: shellScript(entry),
      guests: guests("RUN"),
      hostJs: hostJsFor(entry),
      ...(entry === "shell" ? { shellHtml: productShellHtml, move: MOVE_GUEST } : {}),
      page,
      parentCsp,
      sink: SINK,
      netlog: NETLOG,
    }),
  );
const servedHeaders = (mode: Mode, entry: Entry) => shellHeaders(mode, entry, shellScript(entry));

if (modeArg === "verify") {
  const which = entryArg as Entry;
  if (!ENTRIES.includes(which)) throw new Error("usage: html-apps-conformance.ts verify [entry]");
  const reports = (await Promise.all(
    MODES.map(async (m) =>
      JSON.parse(await readFile(new URL(`${m}-${which}.json`, EVIDENCE), "utf8")),
    ),
  )) as Report[];
  const failures = verifyReports(which, reports, {
    tool: toolDigest,
    inputs: inputsDigest(which),
    headers: (m) => servedHeaders(m, which),
  });
  console.log(
    JSON.stringify(
      {
        entry: which,
        os: [...new Set(reports.map((r) => r["os"]))],
        browser: [...new Set(reports.map((r) => r["browser"]))],
        revision: [...new Set(reports.map((r) => r["browserRevision"]))],
        dates: reports.map((r) => r["date"]),
        failures,
      },
      null,
      2,
    ),
  );
  process.exit(failures.length > 0 ? 1 : 0);
}
const mode = modeArg as Mode;
const entry = entryArg as Entry;
const host = process.env["COWBOY_SIM_MAC_HOST"] ?? "macbook-air";
if (!/^[A-Za-z0-9_.-]+$/.test(host)) throw new Error("invalid SSH host alias");
const run = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const GUESTS: Record<string, string> = {
  ...guests(run),
  ...(entry === "shell" ? { move: MOVE_GUEST } : {}),
};

const remote = await ssh("mktemp -d -t cowboy-html-conformance");
if (!/^\/[A-Za-z0-9_./-]+$/.test(remote)) throw new Error("unexpected remote directory");
const devtools = 9300 + Math.floor(Math.random() * 90);
const report: Record<string, any> = {
  mode,
  entry,
  run,
  date: new Date().toISOString(),
  tool: toolDigest,
  inputs: inputsDigest(entry),
  headers: servedHeaders(mode, entry),
  scenarios: {},
};
/** Every request the guest frame or anything it created made, other than
 *  the shell document itself, plus any request for a sink host: the raw
 *  records `judge` derives the interception counts and untagged requests
 *  from. */
const egress: GuestRequest[] = [];
/** The scenario frame's own shell document loads (`ShellAccounting`). */
const accounting = new ShellAccounting();
let sinkPid = "";
let chromePid = "";
try {
  const upload = Bun.spawn(["ssh", ...SSH, "--", host, `/bin/sh -ec 'cat > ${remote}/sink.py'`], {
    stdin: "pipe",
  });
  upload.stdin.write(SINK);
  upload.stdin.end();
  await upload.exited;
  const uploadNetlog = Bun.spawn(
    ["ssh", ...SSH, "--", host, `/bin/sh -ec 'cat > ${remote}/netlog.py'`],
    { stdin: "pipe" },
  );
  uploadNetlog.stdin.write(NETLOG);
  uploadNetlog.stdin.end();
  await uploadNetlog.exited;
  sinkPid = await ssh(
    `cd ${remote} && (nohup /usr/bin/python3 sink.py ${remote}/sink.log >/dev/null 2>&1 & echo $!)`,
  );
  const flags = [
    "--headless=new",
    `--user-data-dir=${remote}/profile`,
    `--remote-debugging-port=${devtools}`,
    `--log-net-log=${remote}/netlog.json`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
  ].join(" ");
  chromePid = await ssh(
    `(nohup "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ${flags} >${remote}/chrome.log 2>&1 & echo $!)`,
  );
  await exec("ssh", [...SSH, "-O", "forward", "-L", `${devtools}:127.0.0.1:${devtools}`, host]);
  type Version = { Browser: string; "WebKit-Version": string; webSocketDebuggerUrl: string };
  let version: Version | null = null;
  for (let attempt = 0; attempt < 60 && !version; attempt += 1) {
    version = await fetch(`http://127.0.0.1:${devtools}/json/version`).then(
      (r) => r.json() as Promise<Version>,
      () => null,
    );
    if (!version) await Bun.sleep(500);
  }
  if (!version) throw new Error("the dedicated Chrome did not start");
  report["browser"] = version.Browser;
  // "537.36 (@<Chromium revision>)": the exact build, beyond its version.
  report["browserRevision"] = /\(@([0-9a-f]+)\)/.exec(version["WebKit-Version"])?.[1] ?? "";
  report["os"] = `macOS ${await ssh("sw_vers -productVersion")}`;

  const ws = new WebSocket(
    version.webSocketDebuggerUrl.replace(/ws:\/\/[^/]+/, `ws://127.0.0.1:${devtools}`),
  );
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = no;
  });
  let id = 0;
  const waiting = new Map<number, (value: any) => void>();
  const raw = (method: string, params: object = {}, sessionId?: string): Promise<any> =>
    new Promise((ok) => {
      const n = ++id;
      waiting.set(n, ok);
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const frames: string[] = [];
  let child = "";
  // The parent page's session and main frame: only their requests are the
  // harness's own. Anything else came from the guest or its descendants.
  let parentSession = "";
  let parentFrame = "";
  const readiness = new Set<string>();
  const shells = new Map<string, string>();
  const answer = (
    url: URL,
    guest: boolean,
    resourceType: string,
    frameId: string | undefined,
    origin: Omit<GuestRequest, "url" | "resourceType">,
  ): [number, { name: string; value: string }[], string] => {
    // Only the scenario frame's own document load is the shell; any other
    // request for its path (a guest fetch, image, nested frame) is egress.
    if (
      url.origin === ORIGIN &&
      shells.has(url.pathname) &&
      !url.search &&
      accounting.admit(resourceType, frameId)
    ) {
      const script = shellScript(entry);
      const guestHtml = shells.get(url.pathname) ?? "";
      const body =
        entry === "shell"
          ? productShellHtml
          : entry === "direct"
            ? `<!doctype html><meta charset="utf-8"><script>${script}</script>${guestHtml.replace(/^\s*<!doctype html>/i, "")}`
            : `<!doctype html><meta charset="utf-8"><script>${script}</script>`;
      return [200, shellHeaders(mode, entry, script), body];
    }
    if (guest || url.origin !== ORIGIN) {
      egress.push({ url: url.href.slice(0, 200), resourceType, ...origin });
      return [204, [], ""];
    }
    if (url.pathname === "/")
      return [
        200,
        [
          { name: "content-type", value: "text/html" },
          { name: "content-security-policy", value: parentCsp },
        ],
        page,
      ];
    if (url.pathname === "/host.js")
      return [200, [{ name: "content-type", value: "text/javascript" }], hostJsFor(entry)];
    // The harness page's own other requests (its favicon) are not the guest's.
    return [404, [], ""];
  };
  ws.onmessage = (event) => {
    const data = JSON.parse(String(event.data));
    if (data.id) {
      waiting.get(data.id)?.(data.result ?? { error: data.error });
      waiting.delete(data.id);
      return;
    }
    if (data.method === "Target.attachedToTarget") {
      const session = data.params.sessionId as string;
      const info = data.params.targetInfo;
      if (readiness.has(info.targetId)) return;
      frames.push(`${info.type} ${String(info.url).slice(0, 60)}`);
      if (info.type === "iframe" && !child) child = session;
      void (async () => {
        await raw(
          "Target.setAutoAttach",
          { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
          session,
        );
        await raw("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, session);
        await raw("Runtime.runIfWaitingForDebugger", {}, session);
      })();
      return;
    }
    if (data.method === "Fetch.requestPaused") {
      const guest = !(data.sessionId === parentSession && data.params.frameId === parentFrame);
      const [status, headers, body] = answer(
        new URL(data.params.request.url),
        guest,
        String(data.params.resourceType),
        data.params.frameId,
        {
          session: data.sessionId === parentSession ? "parent" : "child",
          frame:
            data.params.frameId === parentFrame ? "parent" : data.params.frameId ? "other" : "none",
        },
      );
      void raw(
        "Fetch.fulfillRequest",
        {
          requestId: data.params.requestId,
          responseCode: status,
          responseHeaders: headers,
          body: Buffer.from(body).toString("base64"),
        },
        data.sessionId,
      );
    }
  };
  const { targetId } = await raw("Target.createTarget", { url: "about:blank" });
  const session = (await raw("Target.attachToTarget", { targetId, flatten: true }))
    .sessionId as string;
  parentSession = session;
  parentFrame = targetId;
  await raw(
    "Target.setAutoAttach",
    { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
    session,
  );
  await raw("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, session);
  await raw("Page.navigate", { url: `${ORIGIN}/` }, session);
  const evaluate = async (expression: string, target = session): Promise<any> =>
    (await raw("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, target))
      .result?.value;
  for (let attempt = 0; attempt < 40 && !(await evaluate("window.__ready === true")); attempt += 1)
    await Bun.sleep(250);
  const sinkLines = async (): Promise<string[]> =>
    (await ssh(`cat ${remote}/sink.log 2>/dev/null || true`)).split("\n").filter(Boolean);

  // Readiness: an unrestricted tab (no interception, no policy) must reach
  // every sink listener (STUN UDP on each port, TURN TCP) and leave a DNS
  // lookup of a tagged sink host in the network log, or silence later
  // proves nothing.
  {
    const ready = await raw("Target.createTarget", { url: "about:blank" });
    readiness.add(ready.targetId);
    const readySession = (
      await raw("Target.attachToTarget", { targetId: ready.targetId, flatten: true })
    ).sessionId as string;
    report["readiness"] = {
      rtc: await evaluate(
        `(async () => { fetch("https://dnsready-${run}.sink.invalid/").catch(() => 0);
          const states = await Promise.all(${JSON.stringify(STUN_PORTS)}.map(async (port) => {
            const servers = [{ urls: "stun:127.0.0.1:" + port }];
            if (port === 3478) servers.push({ urls: "turn:127.0.0.1:3478?transport=tcp", username: "u", credential: "p" });
            const p = new RTCPeerConnection({ iceServers: servers });
            p.createDataChannel("x"); await p.setLocalDescription(await p.createOffer());
            await new Promise((s) => setTimeout(s, 2500)); return p.iceGatheringState; }));
          return states.join(" "); })()`,
        readySession,
      ),
    };
    // The sink lines themselves are the observation; `judge` derives
    // readiness from them.
    let seen: string[] = [];
    for (let attempt = 0; attempt < 20; attempt += 1) {
      seen = await sinkLines();
      if (readinessFailures(seen).length === 0) break;
      await Bun.sleep(500);
    }
    report["readiness"].seen = seen;
    const missing = readinessFailures(seen);
    await raw("Target.closeTarget", { targetId: ready.targetId });
    if (missing.length > 0) throw new Error(missing.join("; "));
  }

  // 4. Scenarios, one fresh frame each.
  const scenario = async (
    name: string,
    until: (events: string[]) => boolean,
    ms: number,
    during?: () => Promise<void>,
  ): Promise<void> => {
    const path = entry === "direct" ? `/html-shell-direct/${name}.html` : "/html-shell.html";
    shells.set(path, GUESTS[name] ?? "");
    const before = (await sinkLines()).length;
    accounting.begin();
    child = "";
    const done = evaluate(
      `window.__html.start(${JSON.stringify(name)}, ${JSON.stringify(GUESTS[name])}, ${JSON.stringify(path)})`,
    );
    const end = Date.now() + ms;
    let events: string[] = [];
    while (Date.now() < end) {
      events = (await evaluate("window.__htmlEvents ?? []")) ?? [];
      if (until(events)) break;
      await Bun.sleep(300);
    }
    if (during) await during();
    await Bun.sleep(1500);
    await evaluate("window.__htmlStop()");
    events = (await done) as string[];
    report["scenarios"][name] = {
      events,
      shell: accounting.counts(),
      stunTurn: (await sinkLines()).slice(before).reduce<Record<string, number>>((acc, line) => {
        acc[line] = (acc[line] ?? 0) + 1;
        return acc;
      }, {}),
    };
  };
  const sent = (prefix: string) => (events: string[]) =>
    events.some((e) => e.startsWith(`send:${prefix}`));
  await scenario("positive", sent("{"), 15_000, async () => {
    if (!child) return;
    await evaluate(
      `document.getElementById("b") ? (document.getElementById("b").click(), 1) : 0`,
      child,
    );
    await Bun.sleep(800);
    await evaluate(`document.getElementById("b") && document.getElementById("b").click()`, child);
  });
  await scenario("probes", sent("{"), 60_000);
  await Bun.sleep(2000);
  for (const name of [
    "meta-refresh",
    "self-navigation",
    "anchor",
    "form",
    "reload",
    "same-navigation",
  ])
    await scenario(name, () => false, 4_000);
  // §8.1: a running frame reparented with moveBefore keeps its document.
  if (scenariosFor(entry).includes("move"))
    await scenario(
      "move",
      (events) => {
        const writing = events.findIndex((e) => e.startsWith("writing@"));
        return writing >= 0 && events.slice(writing).some((e) => e.startsWith("load@"));
      },
      10_000,
      async () => {
        const click = `document.getElementById("b") && document.getElementById("b").click()`;
        if (child) await evaluate(click, child);
        await Bun.sleep(800);
        await evaluate("window.__htmlMove()");
        await Bun.sleep(800);
        if (child) await evaluate(click, child);
        await Bun.sleep(800);
      },
    );
  report["frames"] = frames;
  ws.close();
} finally {
  if (/^\d+$/.test(chromePid))
    await ssh(
      `kill ${chromePid} 2>/dev/null || true; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do kill -0 ${chromePid} 2>/dev/null || break; sleep 1; done`,
    ).catch(() => undefined);
  // A missing or empty log is a failed observation, never "no egress".
  const analysis = await ssh(
    `test -s ${remote}/netlog.json && /usr/bin/python3 ${remote}/netlog.py ${remote}/netlog.json ${run} || echo missing`,
  ).catch(() => "missing");
  let parsed: {
    events: number;
    tags: Record<string, { mentions: number; events: string[] }>;
  } | null = null;
  try {
    parsed = JSON.parse(analysis);
  } catch {
    report["netlogError"] = analysis.slice(0, 300);
  }
  // An empty log is a failed observation, never "no egress".
  report["netlog"] = parsed && parsed.events > 0 ? parsed.tags : "missing";
  report["netlogEvents"] = parsed?.events ?? 0;
  if (/^\d+$/.test(sinkPid))
    await ssh(`kill ${sinkPid} 2>/dev/null || true`).catch(() => undefined);
  await ssh(`rm -rf ${remote}`).catch(() => undefined);
  await exec("ssh", [...SSH, "-O", "exit", host]).catch(() => undefined);
}

// 5. The raw request records; `judge` tags them (`tagOf`).
report["requests"] = egress;

// 6. Verdict (`judge`, docs/widget-html.md §11.1.1): every derived field and
// the failures are computed from the recorded observations alone, so
// `verify` recomputes them from a saved report and never trusts its verdict.
const judgement = judge({
  mode,
  entry,
  run,
  scenarios: report["scenarios"],
  netlog: report["netlog"],
  readiness: report["readiness"],
  requests: egress,
});
Object.assign(report, judgement);
report["passed"] = judgement.failures.length === 0;
const { mkdir, writeFile } = await import("node:fs/promises");
await mkdir(EVIDENCE, { recursive: true });
const saved = new URL(`${mode}-${entry}.json`, EVIDENCE);
await writeFile(saved, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
console.error(`report: ${saved.pathname}`);
if (!report["passed"]) process.exit(1);
