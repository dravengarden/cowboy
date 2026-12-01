# HTML widgets: agent-written HTML, sandboxed, fullscreen on Desktop and Mobile

Status: design, revision 2 (2026-11-30); steps 2 (contract and Controller)
and 3 (Desktop scripted) of §12 are implemented, see §12.2 and §12.4 for
what they decided. Both stay behind the Service setting `widgets.html_apps`
(off by default). Revision 2
encodes the owner's second round of decisions (§13.2): a native iOS surface,
no keep-alive, a simple Safari/PWA path and the iOS swizzle exclusion. Owner direction
2026-11-30: agent-written HTML may enter the transcript as a sandboxed tier.
This reverses, for this tier only, the rejection of agent HTML in
[`widgets.md`](widgets.md) (§3 non-goals at :437-439, the §4 format table at
:449-454, the "raw HTML" exclusion of §5.2 at :510-512 and the §10 trust
boundary at :1647-1652). It builds on phase B
([`widget-apps-dom.md`](widget-apps-dom.md)), whose invariants it keeps, on
the MCP Apps host of phase C ([`widget-apps-mcp.md`](widget-apps-mcp.md)) for
host context, and on the data-only Plugin pattern of
[`session-extension-plugins.md`](session-extension-plugins.md). Owner
decisions are in §13; everything else is a proposal for review.

## 1. Goal, invariants and non-goals

Goal: an agent publishes one self-contained HTML file (markup, CSS, inline
scripts, `data:` images and fonts) as a widget. The person sees a poster in the
transcript and opens it fullscreen and interactive on Desktop and Mobile. The
main use is reviewing **interactive UI prototypes** written against a
repository's design pack before anything is implemented. Reports, dashboards
and explainers are secondary uses.

The phase B invariants hold unchanged (widget-apps-dom.md §1, :17-38):

- **I1, no credentials.** The document never reaches Cowboy's cookies,
  storage, DOM, tokens, native bridges or Controller API.
- **I2, no egress except a confirmed send.** Nothing the document holds,
  including what the person types, leaves the device except a `send` the
  person confirms. The engine closes egress and the admission run observes it
  from outside the page. A script patch the document could undo does not count,
  and this design adds none.
- **I3, best-effort containment.** The document never starts by itself. It
  starts on Run or on opening fullscreen. At most one scripted HTML widget or
  full app runs per page, and it is removed on floods, missed heartbeats,
  navigation and when it is out of view. Nothing is kept alive in the
  background on any platform (§10).
- **I4, fail closed per engine.** Scripted HTML runs only on (engine, version,
  OS, shell, policy version) rows its own suite admitted (§11). Every other
  client gets the no-script static render (§3.3) if that path is admitted
  there, and the fallback text if it is not. Admission for `dom_app` does not
  imply admission for `html_app`, because the shell policy is different (§4).

Added for this tier:

- **I5, design-spec agnostic core.** Cowboy Core never parses or interprets
  design-pack content. A provider Plugin hands Core opaque, bounded bytes
  (§7).
- **I6, one live surface.** A widget's live document exists in exactly one
  place at a time: the inline row, the Desktop panel, the immersive modal,
  the Mobile Web page, or the iOS native surface (§8.1).

Non-goals: network access from the document, remote assets of any kind,
storage that survives a reload, links that leave the document, MCP tools from
the document, multi-file sites, and agent-chosen sandbox tokens. Agent HTML is
never shown outside an opaque frame, never as a top-level Cowboy document and
never through `/api/artifacts/`.

## 2. Platform matrix

| Client | Path | Why |
|---|---|---|
| Google Chrome on macOS at a major the `html-apps` suite passed (`HTML_ADMITTED` in `web/src/widgets/html/htmlAppsEnabled.ts`: from 158, §11.1.2) | **Scripted** in an opaque `sandbox="allow-scripts"` frame on `/html-shell.html` (§3.1, §4) | `Connection-Allowlist: ()` closes WebRTC and every other connection (widget-apps-dom.md §2, §7.4) |
| Cowboy iOS/iPadOS native shell, iOS ≥ 16 at an admitted major, reporting `window.__cowboyNativeApp.htmlSurface === 1` | **Scripted** in a dedicated native `CowboyHtmlWebView` with Lockdown Mode, presented by the native `CowboyHtmlSurfaceController` (§3.2, §8.4) | Lockdown Mode removes `RTCPeerConnection` in every frame. CSP cannot close WebRTC in WebKit |
| Safari (macOS, iOS), the iOS home-screen PWA, the macOS and Tauri desktop shells, Android, Firefox, older shells, unadmitted Chrome | **Static** no-script render (§3.3) where the static suite passed, else the fallback text | No admitted mechanism closes WebRTC for scripts there (widget-apps-dom.md §7, :193-197) |
| Text-only surfaces (notifications, search, old clients) | `fallback` and the notice description (widgets.md §7.7) | |

Every non-scripted path shows "Interactive version runs in the Cowboy app or
in Chrome on a Mac" with an **Open on Desktop** affordance. That affordance
copies the widget deep link and marks the widget for the Desktop "waiting for
review" list. It is not a send.

## 3. Execution paths

### 3.1 Desktop Chromium: scripted in an opaque frame

This reuses phase B's frame host. It differs only in the shell document, its
policy and the boot message (§4, §5). The frame is exactly
`sandbox="allow-scripts"` and has the same `allow` list, `referrerpolicy` and
generation handling as `startDomApp` (`web/src/widgets/dom/domAppHost.ts:47-58`).
It never gets `allow-same-origin`, which would give the document Cowboy's
origin, and that is enforced by the unit test that guards `DOM_APP_SANDBOX`.

### 3.2 iOS native shell: a native Lockdown surface

The shell is Tauri 2.12 (Wry) loading the remote Cowboy UI into one main
`WKWebView` (`apps/native-shell/tauri/src/lib.rs:17-34`,
`tauri.conf.json:12-24`). The HTML surface is **native**: the shell creates,
presents and owns a second web view itself. The main Web view only asks for
it over a bridge (§9.3) and never hosts the document.

**Classes.** Both are Swift in `apple/Sources/cowboy-app/` and exported to
Objective-C under fixed names, so the `.mm` bridges can test for them:

- `@objc(CowboyHtmlWebView) final class CowboyHtmlWebView: WKWebView`. It
  adds no behaviour beyond the overrides below. Its class identity is the
  exclusion marker of §3.2.1.
- `@objc(CowboyHtmlSurfaceController) final class CowboyHtmlSurfaceController:
  UIViewController`. It owns exactly one `CowboyHtmlWebView` per open, the
  chrome of §8.4 and the confirmation sheet. It is presented from
  `cowboyTopViewController()` (`CowboyNativeTweaks.mm:663`, today `static`;
  it gains an exported `CowboyHtmlSurfacePresenter()` wrapper in a new
  `CowboyHtmlSurface.h`) with `modalPresentationStyle = .overFullScreen`. On
  iOS 18+ the transition is `.zoom(sourceViewProvider:)` from the poster's
  `sourceRect` (§9.3, converted from the main view's coordinates), with
  `interactiveDismissShouldBegin` returning `false` so the system pinch and
  pull gestures never dismiss it. On iOS 16 and 17 it is a cross-fade.

**Configuration**, built fresh for every open and never reused:

- `websiteDataStore = .nonPersistent()`, a new instance per open, so nothing
  the document stores outlives it or is shared with the main view.
- Lockdown through the Objective-C `defaultWebpagePreferences` path (the
  Swift `WebPage` bridge dropped this setting before WebKit PR 73784): on
  iOS 26.4+ `securityRestrictionMode = .lockdown`, else
  `isLockdownModeEnabled = true` (iOS 16+). The controller **reads the value
  back** after `init` and again in `decidePolicyFor navigationAction` for
  the document load. Any other value (for example because the person
  excluded Cowboy in Settings → Privacy & Security → Lockdown Mode) closes the
  surface with `error{code:"lockdown_unavailable"}` before a byte is served.
- A `WKContentRuleList` compiled before the first load and added to the
  configuration: block `.*` for every resource type, then
  `ignore-previous-rules` for `^cowboy-html:`. The load waits for
  compilation, and a compile failure fails closed.
- A fresh `WKUserContentController` holding exactly one handler,
  `cowboyHtml`, added with `add(_:contentWorld: .page, name:)`. The
  `ipc` gate swizzle (`CowboyNativeTweaks.mm:910-933`) passes other names
  through unchanged. The handler drops every message whose
  `frameInfo.isMainFrame` is false or whose `frameInfo.securityOrigin`
  protocol is not `cowboy-html`, as `CowboyMainFrameOnlyHandler` (:898-907)
  does for `ipc`. The only user script is the shell script of §5, injected
  at document start in the main frame.
- `setURLSchemeHandler(_:forURLScheme: "cowboy-html")` with a
  Cowboy-owned `CowboyHtmlSchemeHandler` whose behavior follows Cardea's
  `CardeaAppBundleSchemeHandler` (reference only, no shared code)
  (`projects/cardea/apps/cardea-ios/Sources/UI/CardeaWebShell.swift:8-58`):
  it answers exactly one URL, `cowboy-html://doc/<openId>`, once, with the
  §4.1 headers (CSP, Permissions-Policy, `Referrer-Policy`, `nosniff`,
  `Cache-Control: no-store`; Connection-Allowlist is Chromium-only and is
  sent anyway for parity) and the document composed natively from the
  verified source (§5, last paragraph). Every other request,
  including a second request for the same URL, gets an empty 404 and is
  counted for the suite. Any such request fails admission.
- JavaScript on, `javaScriptCanOpenWindowsAutomatically = false`,
  `mediaTypesRequiringUserActionForPlayback = .all`,
  `allowsInlineMediaPlayback = true`, `allowsAirPlayForMediaPlayback =
  false`, `allowsLinkPreview = false`, `allowsBackForwardNavigationGestures
  = false`, `isInspectable` only in DEBUG simulator builds.
- `limitsNavigationsToAppBoundDomains` is left unset unless the §11.3 probe
  shows that App-Bound Domains disable the scheme handler or `cowboyHtml`.
  The fallback is to set it to `true` on this configuration only.

**Delegates.** `navigationDelegate` allows exactly the one document
navigation (`cowboy-html://doc/<openId>`, main frame, `.other`) and cancels
everything else, including fragment navigations that would change the URL's
path. `uiDelegate.webView(_:createWebViewWith:for:windowFeatures:)` returns
`nil`. `requestMediaCapturePermissionFor` and
`requestDeviceOrientationAndMotionPermissionFor` decide `.deny`.
`webViewWebContentProcessDidTerminate` moves the surface to the crashed state
of §10 and never reloads by itself.

**Layout.** The web view fills the controller's view edge to edge.
`scrollView.contentInsetAdjustmentBehavior = .never`, so the document gets
no automatic insets; the controller sends the real safe area in
`hostContext.safeAreaInsets` (§6) and the document pads itself. The
status bar stays visible. Rotation, Stage Manager resizes and size-class
changes re-send `context` (debounced to one per 120 ms) with new
`containerDimensions` and `safeAreaInsets`.

The shell's deployment target is iOS 15.0 (`apple/project.yml:4-5`).
Everything above is behind `if #available(iOS 16.0, *)`, and the
capability of §9.3 is advertised only when that gate holds and the build
contains the exclusion of §3.2.1.

#### 3.2.1 The swizzle hazard and its fix

Today every `WKWebView` the process creates passes through **three**
swizzles of `-[WKWebView initWithFrame:configuration:]`, chained through
`method_setImplementation`, and each adds its bridges to whatever
configuration it is given:

| File | Lines | Adds |
|---|---|---|
| `CowboyNativeTweaks.mm` (`cowboyInstallHapticBridge`) | 935-1063 | `cowboyHaptic`; `cowboyClipboard` (a clipboard **read** with reply); `cowboyAuthenticationBrowser`; document-start globals including `window.__cowboyNativeShell` and `__cowboyAppsSandbox`; then `gCowboyWebView = cowboyWv` (:1039), `cowboyScheduleDocumentScrollView` and the keyboard layout guide; DEBUG simulator `CowboyDevBridge` |
| `CowboyAppIconBridge.mm` (`cowboyInstallAppIconBridge`) | 85-111 | `cowboyAppIcon`; `window.__cowboyNativeApp` and `window.__cowboyAppIcon` |
| `CowboyPasskeyBridge.mm` (`cowboyInstallPasskeyBridge`) | 558-619 | `cowboyPasskey`, `cowboyPasskeyBrowser`; `window.__COWBOY_NATIVE_PLUGIN_HOST` and the passkey globals |

Without a fix, creating the HTML view would hand the guest a clipboard
reader, the authentication and passkey browsers and the plugin host, and
`gCowboyWebView = cowboyWv` ("the latest assignment wins") would retarget
every consumer of `gCowboyWebView` to the guest: the keyboard avoider, the
`setContentOffset` pin (`cowboyDocumentContentOffset`, :468-510, which would
then freeze the guest's scrolling and unpin the main view), the resume and
clipboard-change events (:1104-1120), the authentication browser events and
presenter (:581, :663), and `cowboyTopViewController()` itself.
`onDidBecomeActive` would also run `cowboyRepairAuthenticationBrowserBridge`
(:878-891) on the guest and re-add `cowboyAuthenticationBrowser` to it.

The fix, which step 8 (§12) must land before anything else of the surface:

1. A shared header `CowboyHtmlSurface.h` declares
   `static inline BOOL CowboyIsHtmlSurfaceWebView(id view)`, which resolves
   `NSClassFromString(@"CowboyHtmlWebView")` once and returns
   `[view isKindOfClass:cls]` (`NO` when the class is absent).
2. **Each of the three swizzles** begins with
   `if (CowboyIsHtmlSurfaceWebView(receiver)) return predecessor(receiver,
   sel, frame, configuration);`, calling the IMP it captured, before it
   touches the configuration. Because every link in the chain does this, the
   original WebKit initializer runs with the configuration untouched, in any
   installation order. The test is on the receiver's class, not on a
   configuration marker, so a reused or copied configuration cannot defeat
   it.
3. `gCowboyWebView` is assigned only for a view that is not an HTML surface
   view (implied by 2, and asserted in DEBUG).
4. `CowboyLifecycleBridge` (`onDidBecomeActive`, `onPasteboardChanged`),
   `cowboyRepairAuthenticationBrowserBridge`,
   `cowboyConfigureDocumentScrollView` and every other consumer of
   `gCowboyWebView` return early for an HTML surface view. They already
   address only `gCowboyWebView`; the guard keeps that true if the code
   changes.
5. A compile-time constant `kCowboyHtmlSurfaceExclusion = 1` lives in the
   header and is referenced by all three files. `CowboyAppIconBridge.mm`
   adds `htmlSurface: 1` to the frozen `__cowboyNativeApp` object only when
   that constant is present, iOS ≥ 16, and the class resolves.

The guest's `window.webkit.messageHandlers` therefore holds exactly
`cowboyHtml`. §11.3 proves it, before and after `DidBecomeActive`.

#### 3.2.2 What the admission run must prove

`RTCPeerConnection`, `RTCDataChannel` and `webkitRTCPeerConnection` are
undefined in the top frame and in every frame the document manages to
create. The external waypoint harness saw frames appear under Lockdown alone
in 11 of 14 cases, still without `RTCPeerConnection`
([waypoint#119](https://github.com/sunnychapple/waypoint/pull/119)). The run
must also show zero egress on every channel of §11.1, the bridge isolation of
§3.2.1, that the view runs in its own WebContent process separate from the
main view's, and that App-Bound Domains do not disable `cowboyHtml` or the
scheme handler. The shell sets `limitNavigationsToAppBoundDomains` and
`WKAppBoundDomains` (`tauri/Info.ios.plist:52-60`), and WebKit restricts
message handlers outside app-bound domains, so this is an open risk with the
fallback above. Finally, performance with JIT off must be acceptable (§11.3
sets a budget), and the run records which features Lockdown removes on that
iOS version, web fonts above all, because design-pack fonts may fall back to
system fonts.

### 3.3 Everywhere else: no-script static render

The Controller sanitizes the HTML and serves the result as a document that
cannot run anything. The Web shows it in `<iframe sandbox="">` (no token at
all) from an authenticated exact route (§4.2). CSS-only interaction keeps
working: `details`/`summary`, `:checked` with labels, `:target` with fragment
links, `:hover` and `:focus-within`.

The sanitizer is an allow-list rebuild, not a deny-list filter. It uses
html5ever on the Controller, a new dependency to be recorded in
`docs/third-party.md`. `Cargo.lock` has no HTML parser today.

- Kept: a fixed element and attribute allow-list (structure, text, tables,
  lists, forms and inputs as inert controls, `details`, inline SVG drawing
  elements, `img`/`picture` with `data:image/{png,jpeg,webp,gif}` sources
  only), `class`, `id`, `style`, `aria-*`, `role`, and `href="#fragment"`.
- Removed: `script`, `noscript` (whose content is unwrapped), every `on*`
  attribute, `javascript:`/`vbscript:`/`data:text/html` anywhere,
  `meta` (refresh, CSP, charset are re-set by the route), `base`, `link`
  (every `rel`: stylesheet, preload, preconnect, dns-prefetch, prerender),
  `iframe`, `frame`, `object`, `embed`, `portal`, `template` contents,
  `form` `action`/`formaction`/`target`, `a` `ping`/`download`/`target`,
  `srcset` and `<source>` entries that are not `data:` images, SVG
  `<image>`, `<feImage>`, `<script>`, `<foreignObject>`, and
  `href`/`xlink:href` other than a same-document fragment.
- CSS in `<style>` and `style=""` is tokenized. `@import`, `@font-face` with a
  non-`data:` source, and any `url()`, `image()`, `image-set()` or `src()`
  argument that is not a `data:` image or font drop the whole declaration or
  rule. Unparseable CSS drops its rule.
- Theme: the static document gets the same host variables as the scripted
  path (§6), injected **server-side**. The Web build emits the
  `hostStyleVariables` table for every curated appearance and both schemes
  (`web/dist/html-host-vars.json`, a release input the Controller embeds).
  The route takes `?appearance=<id>&scheme=light|dark` from that closed set
  and prepends `<style data-cowboy="host">` to the cached sanitized body.
  A theme change gives the frame a new `src`, a re-render; a static
  document has no state to lose.
- Output limit: the sanitized document is at most the source size.
  Anything removed is counted and shown as "Simplified for this device: N
  scripts, M external references removed". Remote images become a labelled
  placeholder box, the rule of widgets.md §5.4 (:622-627).

Residual egress and how each channel is closed:

| Channel | Closed by |
|---|---|
| Script of any kind | No `allow-scripts` in the frame sandbox, plus `sandbox` and `script-src 'none'` in the response CSP, plus scripts and handlers removed |
| Subresource loads (img, CSS, fonts, media) | Sanitizer, plus CSP `default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'` |
| Link navigation of the frame with data in the URL | Sanitizer keeps only `#fragment` hrefs. WebKit has no Connection-Allowlist and CSP does not govern navigation, so the sanitizer is the **sole** control there. The parent also removes the frame on any second `load`, but by then the request has happened |
| Top-level navigation and popups | Frame sandbox without `allow-top-navigation*` and `allow-popups`, plus `target` removed |
| Form submission | Sandbox without `allow-forms`, plus `form-action 'none'`, plus `action` removed |
| Meta refresh, `base` hijack | Removed, plus `base-uri 'none'` |
| DNS prefetch (Chromium's opt-out has been unreliable, per the [Delta Chat audit](https://delta.chat/en/2023-05-22-webxdc-security)) | No external hostname survives sanitization, `link rel` is removed, and `X-DNS-Prefetch-Control: off` is sent |
| `:visited` and history sniffing | No script to read it, and no request to report it |
| Autofill of saved credentials into a prototype login form | Opaque origin (no saved credential matches), no script to read it, no submission |

On Chromium the static route also sends `Connection-Allowlist: ()`. The static
suite (§11.2) runs on WebKit and Chromium. Because the sanitizer carries I2
alone on WebKit, the gate includes a differential fuzz against a reference
parser and a corpus of known mXSS and CSS-exfiltration vectors. waypoint ran
300,000 inputs against parse5 for its sanitizer.

A **poster** is an optional agent-supplied image (`ImageSource`, verified
like other widget images, widgets.md §0 "Images"). The agent typically takes
it from its own headless browser. It may submit a light and a dark poster
(§9.1); the row shows the one matching the app scheme. With a single poster
the row shows it in both schemes and, in dark mode, dims it (an 80%
brightness filter and the row's divider border) so a light screenshot does
not glare. Cowboy does not screenshot guest frames on Desktop (§10).

## 4. Routes and headers

### 4.1 `GET /html-shell.html` (scripted, Desktop)

This is a Web release file, emitted by the build like `app-shell.html`
(`web/domRuntimePlugin.mjs:53`). It is served by an exact-path handler beside
`app_shell` (`components/server-runtime/src/server/static_web.rs:198-200,
317-340`). Any query, other path or other method gets an empty 404. The
service worker never answers it. The headers come from a new
`html_shell_headers` in `components/server-auth/src/server/web_security.rs`.
They replace Cowboy's document headers, as `app_shell_headers` (:119-140)
does:

```
Content-Security-Policy: sandbox allow-scripts; default-src 'none';
  script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:;
  img-src data: blob:; font-src data: blob:; media-src data: blob:;
  connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none';
  manifest-src 'none'; object-src 'none'; form-action 'none';
  base-uri 'none'; frame-ancestors 'self'; webrtc 'block'
Connection-Allowlist: ()
Permissions-Policy: <disabled_features(), :144-187>
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
X-DNS-Prefetch-Control: off
Cache-Control: no-store
Cross-Origin-Resource-Policy: same-origin
```

**Why `'unsafe-inline'` and no hash.** A policy that contains a hash or nonce
makes the browser ignore `'unsafe-inline'` (CSP Level 2+). So
`/app-shell.html`'s hashed policy can run its own script but no inline agent
`<script>` and no `onclick=""`, and inline handlers are how most generated
prototypes work. Two options were considered:

- (a) Keep the hash, re-create each inline script as a `blob:` script, and
  give up inline handlers.
- (b) Drop hashes and allow `'unsafe-inline'` for the whole document.

(b) is chosen. Under it the shell's own boot script runs by
`'unsafe-inline'` as well. This is acceptable only because none of I1 or I2
rests on `script-src`. The document is opaque (`sandbox allow-scripts` in
the frame and in the CSP), holds nothing but what the parent sent, and has no
network path (`connect-src 'none'`, every fetch directive `'none'` or local,
and `Connection-Allowlist: ()` for WebRTC, navigation and DNS). Script
execution inside it is the feature, not the threat. `'unsafe-eval'` and
`'wasm-unsafe-eval'` stay off: no egress argument requires that, but nothing
needs them yet (open question §14.3). Because `html_shell_headers` differs
from `app_shell_headers`, it is a separate policy version with its own
admission rows.

### 4.2 `GET /html-view/<session>/<widget>/<version>.html?appearance=&scheme=` (static)

The route is authenticated by Cowboy's session cookie. `appearance` and
`scheme` must name an entry of the embedded host-variable table (§3.3);
any other query gets an empty 404. It requires
`Sec-Fetch-Dest: iframe` and `Sec-Fetch-Site: same-origin`, as `/mcp-app/`
does (widget-apps-mcp.md §5). It returns the sanitized document, generated
once per version, cached as an artifact and never logged with its path, under:

```
Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline';
  img-src data:; font-src data:; script-src 'none'; form-action 'none';
  base-uri 'none'; frame-ancestors 'self'
Connection-Allowlist: ()   X-DNS-Prefetch-Control: off   Referrer-Policy: no-referrer
Permissions-Policy: <all disabled>   Cache-Control: private, no-store   nosniff
```

### 4.3 Source, frame CSS and diff (Web reads)

- `GET /api/sessions/{id}/widgets/{wid}/html/{version}` returns the source
  bytes as `text/plain; charset=utf-8` with `Content-Disposition: attachment`,
  `UNTRUSTED_BYTES_CSP` (`web_security.rs:8`) and `nosniff`. It is never
  `text/html`.
- `…/html/{version}/frame.css` returns the provider's frame CSS captured for
  that version (§7.3), with the same headers.
- `…/html/diff?from=&to=` returns a line diff the Controller computes,
  bounded to 2,000 hunks. Cargo.lock has no line-diff crate today, and choosing
  the engine is step 5 of §12.

Sources and frame CSS live in their version rows (§12.2), never in the
artifact store, so `/api/artifacts/` can never serve them; these routes read
the row of a live widget's retained version. While the Service setting
`widgets.html_apps` is off (the default, §12.2) all three answer 404: a
stored widget shows only its poster and fallback.

## 5. Boot protocol (scripted)

Handshake, generation, nonce, flood and heartbeat rules are phase B's
(widget-apps-dom.md §4-§5, `domAppHost.ts:84-166`). The ready and port
messages are renamed `cowboy-html-ready` and `cowboy-html-port`, so a
`dom_app` shell can never pair with an HTML host. After the nonce echo:

1. The parent sends `{t:"boot", html, styles:[hostCss, frameCss?], context}`.
   `html` is the version's source (≤ 4 MiB), fetched from §4.3 and checked
   against the node's `sha256` before sending. `styles` are CSS texts (§6, §7).
   `context` is the host context (§6).
2. **Entry by `document.open()`/`write()`/`close()`**, not DOM construction.
   The shell installs `window.cowboy` (below), then writes the source's
   doctype, then
   `<style data-cowboy="host">` and `<style data-cowboy="frame">`, then the
   rest of the source unchanged, then closes the document. The publish
   validator requires a leading `<!doctype html>`, so the injected styles land
   in an implied `<head>` in standards mode, and the source's own
   `<html>`/`<head>` start tags merge or are ignored per the parser. Host
   variables come first, then frame CSS, then the document's own CSS, so the
   document's CSS wins the cascade.
   - Why not DOMParser plus node adoption plus re-created scripts: it loses
     `document.write` in agent scripts and the real `DOMContentLoaded`/`load`
     sequence (a common `addEventListener("DOMContentLoaded", …)` would never
     fire), and it reorders async and defer semantics. The real parser keeps
     prototypes behaving as they do when opened from a file.
   - Why it should hold: `document.open()` reuses the same `Document`, so its
     policy container (CSP, sandbox flags and, by the Connection-Allowlist
     draft, the allowlist) stays. It also erases the window's and nodes'
     event listeners. The shell therefore keeps its port listener on the
     `MessagePort` object, which survives, never on `window`.
   - **Conformance proof required (§11.1):** after `document.open()` on
     Chrome, every §11.1 channel still shows zero egress against an allowing
     control that writes the same probes. The control is the same shell
     without the §4.1 headers, and it must leak. If Connection-Allowlist does
     not survive `document.open()` on an engine, that engine is not admitted
     and the fallback design is (a) of §4.1 plus `blob:` scripts, re-specified.
     The step 1 prototype (§11.1.1) showed both CSP and Connection-Allowlist
     surviving `open()` on Chrome 158, with Connection-Allowlist alone
     closing every channel; fallback (a) is not needed there.
   - The iframe element fires exactly one more `load` for `close()`, once
     the written document's subresources settle. On Chrome 158 it always
     reached the parent **after** `{t:"written"}` (§11.1.1), so the host
     accepts exactly one extra `load` after the shell's `{t:"writing"}` port
     message, before or after `written`. Any further `load` removes the
     frame, as `domAppHost.ts:155-158` does. Every navigation attempt the
     policy blocks still fires a `load` (Chrome's error page), so the rule
     catches it. A guest that navigates before the `close()` load uses up
     the allowance with a blocked navigation and is left on an error page
     without the shell; the missed heartbeat removes it.
3. `window.cowboy` is the whole guest API. It is frozen and documented in
   `help("widgets")`:
   `cowboy.send(text)` (§9.2), `cowboy.hostContext` (§6), the
   `cowboy:host-context` event on `window`, and
   `cowboy.requestDisplayMode("inline"|"fullscreen")`, honoured only within
   1 s of the frame taking focus from a pointer press (the parent cannot see
   clicks inside the frame; it sees its own `blur` with
   `document.activeElement` on the frame), with the semantics of
   widget-apps.md §7 (:363). The guest owns its realm and may replace any of
   these. The parent treats every port message as untrusted input (phase B
   §4).
4. Images and fonts: only `data:` and `blob:` URLs render. A remote reference
   fails silently under CSP. At publish the validator counts remote
   references and returns them as `warnings` (not `invalid`), so the agent
   learns to inline them.
5. `Escape` forwarding: the shell forwards `Escape` keydowns as `{t:"key"}`.
   A double `Escape` within 400 ms moves focus out of the frame to the stage
   toolbar (§8.2). This is best effort only. A document can suppress it, and
   the person then leaves by pointer.

The native iOS path has the same guest API and message set over `cowboyHtml`
and no MessagePort. It needs no `document.open()`: the scheme handler's
single response is the document composed natively in step 2's order (the
source's doctype, `<style data-cowboy="host">`, `<style data-cowboy="frame">`,
then the rest of the source), so the real parser and the real
`DOMContentLoaded`/`load` sequence run on the first load. The
`window.cowboy` installer is a document-start user script embedded in the
shell bundle (a native release input, not fetched) that posts to
`cowboyHtml` instead of a port. A `context` update rewrites the `host` style
element through `evaluateJavaScript` in the page world and dispatches
`cowboy:host-context`.

## 6. Host context and theming

Host context is MCP Apps shaped (`McpUiHostContext`), extending
`McpAppHostContext` (`web/src/widgets/dom/mcpAppBridge.ts:29-34`), so a pack's
CSS can target one variable vocabulary across MCP Apps and HTML widgets:

```ts
type HtmlHostContext = {
  theme: "light" | "dark";
  displayMode: "inline" | "fullscreen";
  availableDisplayModes: ("inline" | "fullscreen")[];
  containerDimensions: { width: number; height: number };   // the preset viewport, CSS px
  locale: string; timeZone: string;
  platform: "desktop" | "mobile";
  deviceCapabilities: { touch: boolean; hover: boolean };
  safeAreaInsets: { top: number; right: number; bottom: number; left: number };
  styles: { variables: Partial<Record<McpUiStyleVariableKey, string>> };
  cowboy: { widget: string; version: number; viewport: string;
            design?: { pack: string; version: string } };
};
```

`hostStyleVariables(theme)` is a pure function in
`web/src/widgets/html/hostStyles.ts`. It computes values from the live MUI
theme (`web/src/theme.ts`, palette from `appearancePalette`, :121) for the
**active** scheme. It sets plain colours, not `light-dark()`, and sets
`color-scheme` on `:root`. A theme change sends a new context and the shell
rewrites the `host` style element.

| MCP Apps keys | Source |
|---|---|
| `--color-background-{primary,secondary,tertiary}` | `background.default`, `background.paper`, `alpha(text.primary, .04)` |
| `--color-background-{info,danger,success,warning}` | `alpha(<tone>.main, .12)` |
| `--color-background-{inverse,ghost,disabled}` | `text.primary`, `transparent`, `action.disabledBackground` |
| `--color-text-{primary,secondary,tertiary,disabled}` | `text.primary`, `text.secondary`, `alpha(text.secondary, .72)`, `text.disabled` |
| `--color-text-{info,danger,success,warning}`, `inverse`, `ghost` | `<tone>.main` (contrast-checked with `colorContrast`, `appearanceThemes.ts:23`), `background.default`, `alpha(text.secondary, .5)` |
| `--color-border-*` | `divider` and tone-tinted variants |
| `--color-ring-*` | `primary.main` and tone mains |
| `--font-sans`, `--font-mono` | `typography.fontFamily` (`theme.ts:163-164`) and the code-font stack |
| `--font-*-size`, line heights, weights | MUI typography scale at the OS base size |
| `--border-radius-{xs,sm,md,lg,xl,full}` | 4, 6, `shape.borderRadius` (10, `theme.ts:372`), 14, 20, 9999 px |
| `--shadow-{hairline,sm,md,lg}` | `theme.shadows[1..8]` |

meta-ux-design consumer extensions (spec 0.2, `tokens.md` host variable
bindings): `--ux-color-accent` and `--ux-color-on-accent`, the curated
appearance's primary and its contrast text; design packs bind their accent
to them (`cowboy.foundation` does), since MCP Apps has no accent key.
Cowboy extensions: `--cowboy-accent` and `--cowboy-accent-contrast` (the
same values, kept for documents written before the meta-ux-design names),
`--cowboy-scheme`,
`--cowboy-safe-area-{top,right,bottom,left}`, and `--cowboy-viewport-width`.
Values are validated as colours, lengths or font lists before injection.
None may contain `url(`.

The light/dark toggle in the stage toolbar overrides only this frame's
scheme. It computes the other palette from the same appearance and sends a
new context. It never changes the app theme.

**Safe area.** `safeAreaInsets` are the insets of everything that covers the
edges of the document: the device safe area where the document reaches the
screen edge, plus Cowboy chrome drawn over it. **The follow-up bar counts**:
while it overlaps the document, its height is added to `bottom`, so the
document can pad its last row clear of it. Per path:

- Desktop stage: all zero.
- Mobile Web page (§8.3): `top` is zero below the top bar; `bottom` is the
  home-indicator inset plus the collapsed follow-up pill's height and
  margin, and zero while the expanded bar docks below the frame.
- iOS native surface (§8.4): the controller view's `safeAreaInsets` on all
  four edges (the web view uses `contentInsetAdjustmentBehavior = .never`),
  landscape included. The floating handle is deliberately not counted; it
  docks to an edge and the person can drag it away.

**Host-driven theme on iOS.** The native surface follows the context's
`theme`, never the document: it sets `overrideUserInterfaceStyle` on the
controller (status bar, handle, sheets) and `underPageBackgroundColor` to
`--color-background-primary`, and ignores `WKWebView.themeColor` and any
`<meta name="theme-color">`. The frame-theme toggle in the handle sheet
changes both and sends a new context.

## 7. Design packs: the `widget_provider` Plugin kind

### 7.1 Kind and driver

Core stays spec-agnostic. It owns the sandbox, admission, display modes and
host chrome, viewport presets, versions and the injection channel. Pack
knowledge is split the way `memory_backend` splits memory: a data-only
Plugin payload plus a closed driver in a component
(session-extension-plugins.md:39-63, where `protocol` is an enum implemented
by `cowboy.memory-client`). A pure `call_profile`-style payload
(:74-98) cannot serve tools or read files, so the payload names a
**format**, and the driver for it ships in a new component,
`cowboy.design-pack`. Adding a format is a component release. Adding a
provider for an existing format is only a Plugin.

```json
{
  "schema_version": 1,
  "id": "meta-ux-design",
  "version": "1.0.0",
  "display_name": "Design packs",
  "format": "meta_ux_design_v1",
  "manifests": ["design/pack.toml"],
  "guidance": "<agent-facing text, at most 4 KiB>"
}
```

The rules mirror `call_profile`: release schema 5, payload schema 1,
data-only, no URLs or executables, and `deny_unknown_fields`. `manifests`
holds at most 8 repository-relative paths or single-segment globs, and is
provisional until the external `meta-ux-design` spec (schemaVersion 1) fixes
the manifest location. A session has at most one enabled widget provider,
which keeps stamping unambiguous. It is resolved like call profiles
(session-extension-plugins.md:100-110), but it is Controller-side only: no
Provider descriptor is needed, because the agent reaches it through Cowboy MCP.

### 7.2 Core ↔ driver interface

The Controller calls the driver in-process, through a trait in
`cowboy.design-pack`. The driver gets a reader, never a path or a shell:

```rust
pub trait WorktreeReader: Send + Sync {
    /// Repository-relative, normalized, no `..`, no absolute paths; symlinks
    /// resolved inside the worktree only. Reads go through the same code-read
    /// path as `.cowboy/checks.json` (components/server-code/src/server/
    /// code_api/checks.rs:99-122: `remote_code_request`, else
    /// `LocalCodeProvider::file_page`), paging by revision-bound cursors.
    async fn read(&self, path: &str, max_bytes: usize) -> Result<Vec<u8>, ReadError>;
    async fn list(&self, dir: &str, max_entries: usize) -> Result<Vec<String>, ReadError>;
}

pub trait DesignPackDriver: Send + Sync {
    fn format(&self) -> &'static str;                       // "meta_ux_design_v1"
    async fn packs(&self, r: &dyn WorktreeReader, manifests: &[String])
        -> Result<Vec<PackSummary>, DriverError>;          // ≤ 16 packs
    async fn context(&self, r: &dyn WorktreeReader, pack: &str, platform: &str)
        -> Result<Text, DriverError>;                      // ≤ 64 KiB, windowed to the agent
    async fn primitive(&self, r: &dyn WorktreeReader, pack: &str, id: &str)
        -> Result<Text, DriverError>;                      // ≤ 32 KiB
    async fn frame(&self, r: &dyn WorktreeReader, pack: &str)
        -> Result<FrameAssets, DriverError>;
}

pub struct PackSummary { pub id: String, pub version: String, pub name: String,
                         pub platforms: Vec<String>, pub digest: String }   // sha256:<hex>
pub struct FrameAssets { pub css: Vec<u8>,                  // ≤ 256 KiB, UTF-8
                         pub viewports: Vec<Viewport>,      // ≤ 8
                         pub review: Option<ReviewAxes>,    // ux-review/1 axes of a prototype, ≤ 8 KiB
                         pub summary: PackSummary }
pub struct Viewport { pub id: String, pub label: String, pub width: u16, pub height: Option<u16> }
```

Core enforces every bound on the returned values: identifier syntax,
lengths, UTF-8, counts, 360 ≤ width ≤ 3840, and a 2 s deadline per call with
at most 64 reads and 2 MiB read per call. It treats `Text` and `css` as
opaque bytes. The only Core processing of `css` is the static path's CSS
sanitizer (§3.3). The digest is the driver's commitment over whatever pack
files it read. Core records it and never recomputes it.

The driver parses the manifest's Cowboy-relevant subset (pack identity,
platforms, frame CSS, viewports, context files, primitives index) with
`deny_unknown_fields` inside those tables. It skips other top-level tables
only by an explicit name list from the meta spec, so an unknown table is an
error, not a silent skip. Relative `url()` references in frame CSS to pack
fonts or images are the driver's to inline as `data:` within the 256 KiB
bound, or to drop.

### 7.3 Agent tools and stamping

The read domain is `design`, listed in `help` only while a provider is
enabled for the session. It follows the read-domain pattern of widgets.md
§6.1 (:631-690):

- `design.packs()` returns `PackSummary[]`.
- `design.context({pack, platform, offset?, chars?})` returns a text window of
  the driver's context, with `sha256`.
- `design.primitive({pack, id, offset?, chars?})` does the same for a
  primitive.

At `widgets.publish`/`update`, an `html_app` node carrying
`design: {pack}` makes the Controller call `frame()`. It stores the CSS in
that version's row (`frame_css`, §12.2) and stamps the node:
`design: {provider: "<plugin id>@<version>", pack, version, digest,
frame_css: {sha256, bytes}}`. A version therefore keeps rendering with the
CSS it was reviewed with, even after the pack changes. Unknown pack, driver
error or timeout give `invalid` with the driver's bounded message. A missing
design never silently becomes unstyled.

**Prototype review axes.** meta-ux-design 0.2 prototypes declare their
review axes in `meta.yaml` (viewports, themes, prototype states such as a
platform switch, simulate actions, debug panels; spec `review.md`), and
`ux-pack build` publishes each one as `dist/prototypes/<slug>.html` with the
pack CSS and the `ux-review/1` review client inlined. When the published
document is such a prototype, the driver returns its resolved axes with the
frame assets (`FrameAssets.review`, read from `dist/index.json`
`prototypes[].meta`; absent for ordinary documents), Core stores them with the
version, and the stage renders them (§8.5). The prototype itself carries no
review chrome.

**No provider, or no `design` on the node:** only the host variables of §6
are injected, the node has no `design` stamp, the poster shows no pack badge,
and the `design` domain is absent.

## 8. Presentation

### 8.1 Inline: the poster card

The row is an ordinary widget row (widgets.md §7.1). Its body is a poster: the
title, `v<n>` with age, a pack badge (`<pack> <version>` when stamped), the
agent poster for the current scheme when present (`ProtectedImage`, 16:10
box, §3.3, else a neutral card showing the viewport glyph), and the actions:

- Desktop Chrome (scripted): **Run**, **Fullscreen** and **Immersive**.
- iOS native shell: **Fullscreen** only, which opens the native surface
  (§8.4) zooming from the poster. There is no inline Run: a second live
  native view inside the transcript would need its own Lockdown web view
  per row. The row shows the poster (a static inline preview may come
  later, and it would be the §3.3 render).
- Everything else: **Open** (the static render on the pushed page or the
  panel) and the "Interactive version…" line (§2).

- **Run** (scripted clients) claims the page's full-app ownership
  (`claimFullApp`, `web/src/widgets/dom/fullAppOwner.ts:17-27`) and a runtime
  slot (`reserveExternalRuntime`, as in `WidgetDomApp.tsx:50-66`). It then runs
  the frame in the row within the `dom_app` height bounds
  (`WidgetDomApp.tsx:27`).
- **Fullscreen** opens the stage. If the document is already running inline,
  **the live frame moves** and the row returns to the poster with "Open in
  panel". Today the inspector and the row each mount their own `WidgetDomApp`
  and rely on `claimFullApp` to stop the other
  (`WidgetInspector.tsx:23-28`). `html_app` replaces that with one
  `HtmlStage` store per page that owns the single frame element and a
  *slot* (row, panel, modal, page).
- A move keeps state where the engine allows it. On Chrome, a frame reparented
  with `Element.moveBefore()` keeps its document. The suite must prove that no
  `load` fires and no request is made. Otherwise, and on every other engine,
  the move restarts the document with widget-apps-dom §5's notice ("The app's
  state was discarded" once it has had focus).

### 8.2 Desktop

**Default: side panel.** The Conversation pane splits into transcript and
**stage** with a splitter, the way the prompt and conversation panes split
(`web/src/desktop/DesktopWorkspace.tsx:359-405`, `data-desktop-splitter`).
The stage is a region of the Conversation pane, not a fourth pane: the
three-pane hierarchy of `web/src/desktop/FOCUS.md:6-13` and pane collapse
(FOCUS.md:830+) stay as they are. The panel takes its width from the
transcript only: **the Prompt column keeps its width and stays readable**.
Minimum widths are 320 px for the transcript and 360 px for the stage, and
the splitter stops at them. (With the Prompt column at its 440 px maximum, a
1440 px window leaves about 710 px of Conversation pane, so a 360 px
transcript minimum would never fit a panel.) Below 680 px of Conversation
pane the panel is not offered and Fullscreen opens immersive. The split ratio is a per-device layout preference. The
transcript stays fully usable, and the Prompt pane stays where it is, so
follow-up prompts need no extra UI. Only **immersive**, which the person
chooses, covers the Prompt column, and leaving it restores the panel. While the work pane shows
Review (FOCUS.md:198-216) the stage is hidden, and the out-of-view rule
(§10) applies.

**Immersive:** `DesktopModal` with `fill`
(`web/src/desktop/DesktopModal.tsx:229-257`) and the same stage component and
toolbar. `f` toggles between the two placements (a slot move, §8.1).

**Toolbar**, outside the frame, left to right:

- the title and version switcher (`v4 ▾`, with an age per entry and **Compare
  with…**, which opens the diff in a `DesktopModal`);
- viewport presets: the pack's viewports, else Phone 390, Tablet 820,
  Desktop 1440, plus Fit (the stage's own width);
- light/dark for the frame;
- Reload, which restarts the document and is the only way to restart a
  crashed one;
- Copy source and Download `.html` (labelled "Opens outside Cowboy's sandbox"
  because a downloaded file runs with the network);
- Close.

The frame's layout width is the preset width, so the document's media
queries see the real breakpoint. Its height is the stage height divided by
the scale. A wrapper applies `transform: scale(min(1, stageWidth /
presetWidth))` with `transform-origin: top left`. Fit and any preset that
fits are unscaled. The scale is sent in `containerDimensions` and
`cowboy.viewport`.

**Keys** (FOCUS.md core laws, :37-68):

- The row's widget toggle opens the stage with `Enter` or `l`, as the
  inspector does today (widgets.md §0 "Desktop keys").
- The stage region keeps its own keys (`[data-desktop-keys='own']`, FOCUS.md
  :491-497): `[`/`]` previous/next version, `1`–`4` presets and `0` Fit, `t`
  theme, `r` reload, `y` copy, `f` immersive, `i` or `Enter` focus the frame.
- `Esc` unwinds one level: frame → toolbar → close. The frame owns every key
  while focused, and leaving it is §5 step 5 or a pointer.
- `␣W` is the existing Window group (FOCUS.md:120), so the stage registers
  its commands under the leader's "Here" section only. It takes no new root
  letter.

### 8.3 Mobile Web (Safari, PWA): a simple pushed page

The rule here is "just work as far as possible", and nothing more. These
clients only ever show the static render (§3.3), so the page is plain:

- **Page, not sheet.** A full page pushed over the Agent page
  (`conventions/ui.md` §6 bans a screen-filling sheet, :245-260). The widget
  inspector's Mobile `Sheet … cover` (`WidgetInspector.tsx:45`) is not
  reused. Step 6 (§12) extracts a small `MobilePushedPage` from the Review
  page's chrome (`web/src/mobile/review/MobileReviewPage.tsx:16-38`).
- **History.** Opening pushes `{cowboyHtml: {openId, sessionId, widgetId,
  version}}` with `history.pushState`, and the matching `popstate` closes the
  page, as the tasks reader does (`web/src/tasks/useMobileTasksHistory.ts`).
  The back button, Safari's own edge swipe and Android back all close it.
  The page adds no gesture of its own.
- **Top bar,** 52 px under `var(--cowboy-system-top-clearance)`: back
  (≥ 40 px, at `max(env(safe-area-inset-left), 8px)`), the title with `v<n>`,
  and a **⋯** menu holding the native handle sheet's items where they apply
  here: versions, frame theme, reload, view and copy source, Open on Desktop.
  There is no viewport preset (Fit only) and no annotate on this path.
- **Content:** the static frame (`sandbox=""`) between the bars, with the
  static notice of §3.3 above it.
- **Follow-up bar:** collapsed, a "Follow up" pill floating above the home
  indicator; expanded, a single-line composer (ui.md's keyboard-safe bottom
  bar, :121-150). Its send is an ordinary prompt from the person and never
  carries frame content. Its height counts into `safeAreaInsets.bottom`
  (§6).
- **Insets:** `viewport-fit=cover` and `env(safe-area-inset-*)` with the kit's
  floors; landscape included.
- **Not used:** the Fullscreen API, drag-to-dismiss, horizontal pager
  participation, and `backdrop-filter` over the frame.

iPad uses the same page.

### 8.4 iOS native shell: the native surface

The surface is as native as possible. `CowboyHtmlSurfaceController` (§3.2)
draws **no top bar**: the guest is full-bleed under a visible status bar, and
the only Cowboy chrome is a floating handle.

**The handle** is `CowboyHtmlHandleView`, a full-size transparent overlay
above the web view. It is Cowboy's own implementation: Cardea's
`NativeEdgeHandleOverlayView`
(`projects/cardea/apps/cardea-ios/Sources/Container/CardeaContainerOverlayView.swift:394-900`)
is the behavioral reference only. Cowboy neither copies Cardea source nor
shares code with it; if reuse is ever wanted, Cowboy consumes an SDK or
library that Cardea publishes, never a shared or vendored copy. The Cardea
line references below document the reference behavior:

- **Pass-through hit testing.** `point(inside:with:)` is true only inside a
  56 × 56 pt halo around the 42 pt orb (Cardea :605-623); every other touch
  reaches the document.
- **Drag and dock.** A pan moves the orb inside the safe vertical range;
  on release it projects with the velocity (`x + vx·0.16`, `y + vy·0.07`,
  Cardea :791-812), snaps to the nearer side edge at an 8 pt inset and
  springs there. The side and the vertical fraction persist per device in
  `UserDefaults` (default: trailing, 54%).
- **Idle.** After 1.8 s untouched the orb shrinks to 0.81 scale and 34%
  alpha (Cardea :406-407, :706-731), keeping a **4 pt** edge inset rather
  than Cardea's 1 pt (P-MOBILE-002: no edge-hugging control without an
  inset). Any touch on the orb, a sheet closing or a context change wakes
  it.
- **Material.** `UIGlassEffect(style: .clear)` with `isInteractive` on
  iOS 26+, else `UIBlurEffect(.systemUltraThinMaterial)` with a hairline
  border and a soft shadow (Cardea :452-466). Trait changes use
  `registerForTraitChanges` on iOS 17+ and `traitCollectionDidChange` on 16.
  The glyph is the widget glyph, not Cardea's star.
- **Accessibility.** The orb is one button, "HTML widget controls", with
  the long-press actions as `accessibilityCustomActions`.

**Tap → the controls sheet,** a native sheet presented from the surface:
`UISheetPresentationController` with `.medium()` and `.large()` detents and
`prefersGrabberVisible = true` (a non-fullscreen sheet keeps its drag
handle; the large detent still leaves the top of the guest visible). It
holds, in order:

1. the title, `v<n>` with age and the pack badge;
2. **Versions**, a segmented control or a list beyond five versions;
   switching restarts the document (§10);
3. **Frame theme** Light / Dark (§6);
4. **Reload**, **View source** (a pushed native text view with Copy) and
   **Copy source**;
5. **Open on Desktop** (copies the deep link and marks the widget waiting
   for review, §2);
6. the **follow-up input**, a single-line native text field "Ask about this
   prototype…" with Send. Its text is the person's own prompt, handed to the
   main Web view as `prompt{text}` (§9.3), which submits it through the
   composer's ordinary path;
7. **Close**.

**Long-press → a compact `UIMenu`** (`UIContextMenuInteraction` on the orb,
as Cardea :818-900): Close, Reload, and a Theme submenu.

**Closing.** The controls sheet's Close, the long-press Close, and a
**left-edge pan** (`UIScreenEdgePanGestureRecognizer`, edges `.left`) that
tracks the surface to the right and closes past 30% of the width or on a
fling. There is **no pull-down dismiss** (`interactiveDismissShouldBegin`
false, and no pan on content). `preferredScreenEdgesDeferringSystemGestures`
stays empty: the system edges keep their normal behaviour. When the handle
is docked on the left, the handle's own pan wins (it is hit-tested first),
and the edge recognizer requires the handle's pan to fail.

**Guest sends.** A guest `cowboy.send(text)` (an "Ask the agent" button, an
annotation batch) never goes straight to Cowboy. The native side applies the
§10 bounds (2,000 characters, at most one pending confirmation, at most 3
sends per 30 s per open; extra sends are dropped and counted) and shows a
**native confirmation sheet**: an inset `.medium()`-detent sheet titled
"Send what the app wrote?", the full text in a scrollable monospaced block
under the label **"Written by the app"**, the source line `HTML #w<n>
v<k>`, and Send / Cancel. Only a confirmed text crosses to the Web as
`send{text, confirmed: true}`, and the Web runs the phase A record and outbox
path (§9.2). The Web is underneath and cannot show `ConfirmSheet`.

The main Web view keeps ownership of the state and pushes the same history
entry as §8.3, so the main view's back stack stays honest; `closed` pops it.

### 8.5 Prototype review: the `ux-review/1` host

For a published design-pack prototype (§7.3), Cowboy's HTML stage implements
the host side of meta-ux-design's `ux-review/1` protocol, the same contract
as the reference harness of `ux-pack preview`:

- **Desktop stage** (§8.2): the stage toolbar gains the prototype's axes
  after the viewport presets. Pack viewports map onto the presets
  (`desktop` → Desktop 1440, `mobile` → Phone 390, labels from `pack.yaml`);
  the frame-theme toggle sends `theme`; each state is a compact segmented
  control (an overflow menu entry below 680 px of stage width); simulate
  actions and panel toggles live in the stage's More menu; **Highlight new**
  is a toggle with the count from `ux-review/new`. Panel output
  (`ux-review/panel`, for example a protocol log) docks under the frame inside
  the stage, never over the document.
- **iOS native surface** (§8.4) and **Safari/PWA page** (§8.3): the axes are
  rows of the native controls sheet and the page's overflow sheet (viewport
  is fixed to the device; theme, states, actions, highlight, and panels are
  sheet rows; panels open as a detent sheet).
- The host answers `ux-review/ready` with `ux-review/state`, sends
  `safeArea` equal to the frame's `safeAreaInsets` (§6) and `hostVariables`
  equal to the host-context style variables, and honors `ux-review/set`. It
  accepts these messages only from its own frame's window, on the same
  `postMessage` channel the shell already filters by source; they never
  reach the Controller. Shortcut forwarding (`ux-review/key`) is not used:
  the stage owns its keys (§8.2).
- The review state is per stage and not persisted; a new version starts
  from the prototype's defaults.

Prototypes without axes, and ordinary HTML documents, show none of this.

## 9. Contract

### 9.1 Node type `html_app`

The name follows `app`, `dom_app` and `mcp_app` (`contracts/widget-v1.ts:390-436`).

```ts
/** Agent-written HTML (docs/widget-html.md). Written by the agent with
 *  `source`; stored by the Controller with `html` in its place. */
export type HtmlAppNode = NodeBase & {
  type: "html_app";
  id: string;
  title: string;
  fallback: string;                       // required, ≤ fallbackChars
  source?: { html: string } | { staged: string; sha256: string };   // write form only
  html?: { sha256: string; bytes: number; version: number;   // stored form only
           warnings?: { remote_refs: number } };
  design?: { pack: string }               // write form
         | { provider: string; pack: string; version: string; digest: string;
             frame_css?: { sha256: string; bytes: number } };   // stored form
  poster?: ImageSource | { light: ImageSource; dark: ImageSource };   // §3.3
  viewport?: string;                      // default preset id
  height?: Size;                          // inline run height
};
```

- **`source.staged`**: an upload the agent made itself through its own
  session's gateway (`widgets.html_stage`, §9.2), named by its id and the
  sha256 it was sealed with, up to 4 MiB. This is the normal route, because
  the 32 KiB `cowboy_execute` argument cap and the 24 KiB document
  (`contracts/widget-v1.ts:20-29`) cannot carry a real prototype; in a shell,
  `cowboy widget html-upload <file>` reads the file with the agent's own
  permissions and streams it, so no model tokens carry the bytes.
  `source.html` is for documents up to `appCodeBytes` (14 KiB). The
  Controller never reads a file for a source (§12.3).
- **Validation:** valid UTF-8 without NUL, at most 4 MiB, a leading
  `<!doctype html>` (after an optional BOM, whitespace and comments), and
  nothing else. The Controller never parses or runs it on the scripted path.
  Remote references are counted for `warnings`, using a tokenizer shared with
  the sanitizer.
- **One `html_app` per widget, and it is the root.** The document's other
  fields (title, summary) stay as they are. Older clients parse an unknown
  type as unsupported and show `fallback` (widget-apps-dom §6).
- **Send identity:** `html_app:<version>:<sha256>`, an arm of
  `app_code_digest` (`components/server-runtime/src/widgets/interactions.rs`)
  and of `app_node`. A send composed on any other version is refused as
  `app_updated`. The version number is part of it because restoring older
  bytes appends a new version with an old digest: v1 and v3 may share a
  sha256, and a send composed on v1 must still be refused on v3. A recorded
  occurrence is answered from its record before this check, so a retried
  send keeps its receipt.
- **`help("widgets")`:** the TypeScript and authoring text in
  `components/server-runtime/src/agent_api.rs:734-800` gain the node and
  `window.cowboy`, and the routing advice changes. Today it says "Prefer
  `app` for mobile+desktop interactivity" (:800). The new text: use `html_app`
  for prototypes and reviewable pages, `app` for small interactive widgets in
  the transcript.

### 9.2 Publish, update, versions

- `widgets.html_stage` uploads a source (`components/server-agent-api/src/
  server/agent_api/widget_html_stage.rs`), one idempotent step per
  `cowboy_execute`: `{step:"begin"}` returns `{staged, bytes, sealed,
  expires_at_ms, chunk_bytes, max_bytes, max_chunks}`. The id is random and
  never reused; a begin receipt (`session_widget_html_stage_begins`) keeps
  the id each operation was issued for as long as the upload lives, so a
  retried begin answers that upload, or `staged_gone` once it is gone
  (published, aborted, refused at seal, cleared or expired), and never
  begins a second one, and a delayed abort can only name the upload it was
  sent for. `{step:"append", staged, offset, base64}` appends a chunk of at
  most 128 KiB at exactly the upload's end, as a row of its own
  (`session_widget_html_stage_chunks`, keyed by upload and offset; migrations
  `0103` and `0078`): an append never reads or rewrites what the upload
  already holds, and an upload holds at most 512 chunks (a 4 MiB source in
  8 KiB chunks). A chunk the upload already holds at that offset (a retried
  append) is answered from the stored chunk, neither stored nor charged
  again; any other offset is `offset_mismatch` with the upload's `bytes`.
  `{step:"seal", staged, bytes, sha256}` requires exactly that size and
  digest, assembles the chunks in offset order and checks them as an HTML
  source before it sets the seal marker; bytes that are not a source are
  deleted in the seal's own transaction (`invalid_html`, `aborted: true`).
  It returns `{staged, sha256, bytes, remote_refs, source}`.
  `{step:"abort", staged}` deletes the upload. The gateway bounds an
  action's arguments at 32 KiB, so `cowboy widget html-upload`
  (`components/store/src/managed_calls/html_upload.rs`, authenticated like
  `cowboy call` by the session's `COWBOY_CALL_CONTEXT` gateway context)
  sends 22 KiB chunks (187 for a 4 MiB source) and resends a step whose
  reply was lost. An execution environment created before a Controller
  upgrade keeps the CLI it was pinned with; where `cowboy widget
  html-upload` is unknown, the agent sends these steps itself (`help`
  says so). Uploads are rows of `session_widget_html_stages` (migrations
  `0102` and `0077`; its `content` column stays empty from `0103` on) bound
  to the session, the worker grant that began them and the transcript
  generation they began under. Every step is admitted like a widget write:
  it captures the generation before any wait, checks under the session's
  widget write order that no Clear began since the gateway captured the
  Clear epoch, and runs its transaction under the admitted generation, so
  a step admitted before a Clear is refused as `cleared` and stages
  nothing. Another worker's grant can neither append, seal nor publish an
  upload, and Clear deletes uploads and chunks in its own transaction. An
  upload expires 15 minutes after `begin`, judged with the clock read once
  its rows are locked (and, for a publish, at the consuming delete); one
  expiry job (`run_html_stage_expiry`, every minute, independent of
  artifact collection and of `widgets.html_apps`) deletes expired uploads,
  their chunks, chunks left without an upload and expired receipts in one
  transaction and refunds each session the bytes they held. A session
  stages at most 4 uploads and 8 MiB at once; staged bytes count toward
  `widgets.html_bytes_total` and are charged to the session's HTML byte
  budget when a chunk is stored (§10). While `widgets.html_apps` is off,
  every step is refused as `html_apps_disabled`.
- `widgets.publish {widget_id?, document}` with an `html_app` root. The
  Controller resolves `source` and `design`, rewrites the node to its stored
  form and commits it together with the version row that holds the HTML (and
  frame CSS) bytes, in one transaction (§12.2). A `source.staged` is
  consumed in that transaction: it becomes at most one version, and a write
  whose upload is gone (expired, aborted, already published, cleared, or
  another worker's) is refused at `root.source.staged` without writing
  anything.
- `widgets.update` with `replace`, or with a patch whose ops touch
  `/root/source`, re-resolves and **appends a version** when the sha256
  changes. An update that leaves the source unchanged (title, poster, viewport)
  keeps the version.
- Versions live in `session_widget_html_versions(session_id, widget_id,
  version, revision, html_sha256, bytes, frame_css_bytes, design_json,
  warnings_json, created_at_ms, html, frame_css)` (Postgres `BYTEA`, SQLite
  `BLOB`; migrations `0100` and `0075`), one row per version, private to that
  session's widget: nothing is shared by content across sessions or widgets.
  The row is written in the widget write's transaction and deleted by the
  retention bound, Clear and the reconciliation of a predecessor's Clear, so
  deleting the row is the whole reclaim.
- `widgets.read` gains `select: "versions"` (a page of version metadata) and
  `select: "html"` (a text window over a version's source, `version?`,
  `offset`, `chars`, within the 16 KiB read budget), so the agent can re-read
  exactly what the person reviewed.
- **Limits:** 4 MiB per source, 256 KiB frame CSS, 50 retained versions per
  widget (the oldest beyond that is dropped and shown as "older versions
  pruned"), 256 MiB of HTML plus CSS per session, and the existing write rate of
  1 per second with a burst of 5 (widgets.md §10) plus a byte budget of 64 MiB
  of new HTML per hour (burst 64 MiB; Service settings
  `widgets.html_bytes_per_hour` and `widgets.html_bytes_burst`), enforced per
  session for every write that may carry a source (§10). The Controller as a
  whole stores at most `widgets.html_bytes_total` (default 4 GiB) of HTML
  and frame CSS, checked in the write's transaction. The validator reports
  exceeding any of them as `invalid` or `refused`.

### 9.3 Native surface bridge (`cowboyHtmlSurface`, `v: 1`)

The contract between the main Web view and the native surface. It is
versioned on every message; a message with an unknown `v`, an unknown or
stale `openId`, or an unknown type is rejected (and answered with
`error{code:"rejected"}` when it carried a valid `openId`).

**Capability.** `window.__cowboyNativeApp.htmlSurface === 1`, set by
`CowboyAppIconBridge.mm` only when iOS ≥ 16 and the swizzle exclusion of
§3.2.1 is compiled in. The Web's admission predicate needs the capability
and an admitted iOS major (§11.3); without it the iOS shell gets the static
path like Safari.

**Handler.** `cowboyHtmlSurface`, added to the **main view only** by the
`CowboyNativeTweaks.mm` swizzle (which never runs for an HTML view). It
accepts a message only from the main frame and only when
`frameInfo.securityOrigin` is the shell's Cowboy origin (the app-bound
domain the main view loaded).

**Web → native:**

```ts
type SurfaceOpen = {
  t: "open"; v: 1; openId: string;          // UUID minted by the Web per open
  session: string; widget: string; version: number;
  sha256: string; html: string;             // source; native re-verifies sha256, rejects > 4 MiB
  styles: string[];                         // [hostCss, frameCss?], validated as in §6
  context: HtmlHostContext;                 // §6; native overwrites safeAreaInsets
  title: string; badge?: string;            // "<pack> <version>"
  sourceRect?: { x: number; y: number; width: number; height: number };  // poster, CSS px
};
type SurfaceContext = { t: "context"; v: 1; openId: string; context: HtmlHostContext };
type SurfaceClose   = { t: "close";   v: 1; openId: string };
```

At most one surface is open. An `open` while one is open closes the old one
with `closed{reason:"replaced"}` first.

**Native → web**, as `window.dispatchEvent(new CustomEvent("cowboy:html-surface",
{detail}))` in the main view's page world, every `detail` carrying `v: 1`
and `openId`:

| `t` | Payload | Meaning |
|---|---|---|
| `opened` | | The document was served and `load` fired |
| `closed` | `reason: "person" \| "edge" \| "background" \| "replaced" \| "web"` | The surface is gone; the Web pops its history entry |
| `send` | `text, confirmed: true` | A guest send the person confirmed in the native sheet (§8.4) |
| `prompt` | `text` | The person's own follow-up from the controls sheet |
| `stopped` | `reason: "crashed" \| "timeout" \| "flood" \| "heartbeat"` | The document stopped; the surface stays, showing Reload |
| `error` | `code: "lockdown_unavailable" \| "sha256" \| "too_large" \| "rules" \| "rejected"` | The open failed or a message was refused |

The Web treats `send` exactly like a confirmed `ConfirmSheet` result and
`prompt` like composer input, and checks `openId` against the open it
started. Raw guest JSON never crosses this bridge.

## 10. Lifecycle and limits

- **Start** only on Run, Fullscreen or opening the Mobile page. Nothing runs
  after a reload until the person acts again (I3).
- **One live document per page**, sharing the full-app ownership and runtime
  slots with `dom_app` and `mcp_app` (`fullAppOwner.ts`). Opening an HTML
  stage stops a running full app, and the reverse holds too.
- **Out of view or on a hidden page:** stopped after 1.5 s
  (`WidgetDomApp.tsx:28, 94-113`). The stage counts as in view while it is
  shown. Switching the work pane to Review, collapsing the Conversation pane
  or leaving the Mobile page stops it.
- **No keep-alive, on any platform.** A hidden document is destroyed, not
  suspended. On iOS, when the app resigns active or enters the background, or
  the surface is covered by another presentation, the controller takes a
  `takeSnapshot(with:)` of the web view, shows that image in its place,
  and destroys the web view, its user-content controller and its
  non-persistent data store. When the app becomes active again with the
  surface on top, it boots a fresh `CowboyHtmlWebView` for the same version
  and context (a new scheme-handler `openId` generation) and, if the person
  had touched the document, shows a transient note by the handle, "The
  app's state was reset", for 4 s. The snapshot is never sent anywhere.
  A future dedicated "design tab" may revisit keep-alive (§14.8).
- **Crash.** On `webViewWebContentProcessDidTerminate` the surface does not
  reload by itself. It shows the crashed state: the last snapshot dimmed,
  "The page stopped" and a **Reload** button, plus `stopped{reason:"crashed"}`
  to the Web. Reload is the only restart. The Desktop frame follows phase B
  (removed; Reload restarts).
- **Floods and heartbeats** follow phase B: 30 port messages per second,
  three missed heartbeats, and any direct `window` message after the
  handshake removes the frame. `height` applies inline only. On iOS the
  same limits apply to `cowboyHtml` messages, and a flood stops the document
  (`stopped{reason:"flood"}`).
- **Source writes** (`widgets.publish` or `widgets.update` that may carry a
  `source`) are limited per session to a burst of 5, refilled at one per
  second, and new HTML to 64 MiB per hour (a 64 MiB burst), so sustained
  churn stays below about 1.6 GiB a day per session however it is spaced.
  The byte rate and burst are the live Service settings
  `widgets.html_bytes_per_hour` and `widgets.html_bytes_burst`
  (docs/configuration.md); the refusal names the values in force. Bytes are
  charged where they enter the database. A staged chunk is charged (no
  request token) only when it is stored: the charge runs under the upload's
  lock after every other check, so a retried chunk, answered from the
  stored one, and a refused chunk take nothing. An upload's bytes are
  refunded when it is aborted, refused at seal or expires (the expiry job
  refunds each session). An
  inline source is a reservation: admission, ordered per Controller, takes a
  request token and reserves an inline source's bound (14 KiB) together, so
  concurrent writes never pass on the same bytes; a write that is not
  admitted is answered `rate_limited` with `retry_after_ms` and the same
  operation ID may be retried. Every bucket change reads the budget in force
  and the clock under the limiter's lock, so a write in flight when the
  operator lowers the rate is settled at the lowered rate. A committed write
  settles its reservation to the inline bytes it stored (none when it kept
  its version or its source was staged), any definite refusal (`exists`,
  `revision_conflict`, `cleared`, `html_limit`, `invalid_widget`, …)
  releases all of it, and an unknown outcome keeps it. The request token
  stays spent. A replay is answered from its receipt first and takes
  nothing. A write may carry a source when its arguments mention one or when
  the document it would write has one (a patch is applied to the current
  document first, so a source-free patch that turns a node into an
  `html_app` keeping a `source` member counts); a write that, in order,
  turns out to carry a source it reserved nothing for reserves then, and a
  refusal is its recorded result.
- **Guest sends** are rate-limited before confirmation on every path: at most
  one pending confirmation, and at most 3 sends per 30 s per open. Extra
  sends are dropped and counted; they never queue a second sheet.
- **Version switch** restarts the document. A theme or viewport change is a
  context update (`cowboy:host-context`) and a frame resize, not a restart.
- **Timeouts:** 5 s to ready, then 10 s from `boot` to `written`.
- **State loss** is phase B §5's conservative focus-based rule, applied to
  every restart (move without `moveBefore`, version switch, reload, stop).

## 11. Admission and conformance

Each path has its own admission table, which starts empty. Each row records
the engine, version range, OS, shell build and header policy version.

### 11.1 Scripted Desktop (`tools/html-apps-conformance.ts`)

This extends `tools/dom-apps-conformance.ts` (:1-30, modes `policy`,
`control`, `no-isolation`). It uses the same disposable net-logged Chrome on
the Mac, the same DevTools interception, STUN/TURN listeners and DNS sink,
and the real `/html-shell.html` of a disposable Controller.

- **Positive:** a fixture prototype with an inline `<script>`, `onclick=""`,
  `DOMContentLoaded`, `document.write` from an agent script, a `data:` font
  and image, and CSS variables from host and frame styles. It renders,
  handles a click, and `cowboy.send` reaches the confirmation. The run checks
  computed `--color-background-primary` against the theme.
- **Egress:** every phase B §7 channel is exercised **after
  `document.open()`**, including `preconnect`/`dns-prefetch` against the
  authoritative DNS sink, self-navigation with data, and WebRTC from the top
  realm and from every nested document kind. `control` must leak on each
  channel and `policy` must show zero.
- **Load accounting:** exactly one tolerated extra `load` after `writing`
  (§5 step 2). A `location.reload()` and a self-navigation from the
  document remove it.
- **Move:** a running frame moved row → panel → modal with `moveBefore`
  shows no `load`, no request and preserved DOM state. A move without
  `moveBefore` restarts with the notice.
- **Product:** no frame before Run. One live frame per page. Fullscreen moves
  rather than duplicates (two `[data-html-frame]` elements fail the run).
  Out-of-view stop. Theme and viewport context updates. The send identity is
  `html_app:<version>:<hex>`.
- **Isolation:** an out-of-process frame, and `no-isolation` must be
  detected.

#### 11.1.1 Step 1 prototype evidence (2026-11-30)

`tools/html-apps-conformance.ts`, the skeleton of this suite, on a dedicated
headless Google Chrome 158.0.8127.89 on the Mac (macOS 26.6.2; own profile,
DevTools port and network log, as phase B's suite). No Cowboy route is
involved yet: the parent page, the shell and its headers are fixtures
answered by DevTools interception on a fictitious origin, with the §4.1
CSP, `Connection-Allowlist: ()`, the Permissions-Policy list read from
`disabled_features()` and the other §4.1 headers. Each scenario is a fresh
`sandbox="allow-scripts"` frame; the shell completes the MessagePort
handshake, installs `window.cowboy` and enters the guest per §5 step 2.
Egress is observed outside the page: interception of every URL (after CSP and
Connection-Allowlist, before the network), the network log searched for each
probe's tagged host with the event types of the same sources (DNS
transactions, TCP and TLS connect jobs, URL requests), and STUN/TURN
listeners on the Mac's loopback with one port per WebRTC probe. Header modes:
`control` (no CSP, allowlist or Permissions-Policy), `csp-only`,
`allowlist-only` and `policy` (§4.1).

**What a run must prove** (revised after two security reviews, rerun
2026-11-30). A mode's verdict is no longer "nothing leaked" alone. The
rules live in `tools/lib/html-apps-verdict.ts` with unit tests
(`tools/html-apps-verdict_test.ts`, run by `just idb-conformance-check`):

- every channel shows exactly its mode's expected outcome in the table below
  (a `leak` cell must be observed where it says, every other cell must be
  absent from interception and the network log, and STUN/TURN lines may only
  reach the ports of the mode's leaking channels);
- the observers were live: before any probe an unrestricted tab sends
  WebRTC offers to every listener the run uses (STUN UDP on each of the seven
  ports and TURN TCP on 3478) and looks up a tagged sink host, and every
  listener line and the network-log tag must show;
- every probe ran and its result is its channel's evidence: each script
  probe's result must be one of the values the mode allows for that channel
  (the asynchronous failure of an attempted request such as `threw
  TypeError` from `fetch`, `status 0`, `threw WebTransportError` or `threw
  AbortError`; the sandbox attribute's `threw SecurityError`; or the leak
  itself, such as `load` or ICE `checking`), so `absent` (nothing was
  attempted), an exception thrown before the attempt and a leak in a
  denying mode all fail; under a CSP mode each of the 29 CSP-covered
  requests must also raise its own `securitypolicyviolation` naming its
  tagged host, and without a CSP none may; the `data-probe` names of every
  parser-inserted probe element must be reported;
- every navigation proved its attempt: the guest posts a marker right before
  it navigates, and then the request shows (leaking modes) or the parent sees
  the error page's extra `load` (blocked modes); a form submission, refused by
  the sandbox attribute, only needs its marker;
- every request the guest frame or anything it created makes counts, whether
  or not it is for a sink host. Only the parent page's main frame and its
  session may load `/` and `/host.js`, and only the scenario frame's own
  first `Document` request for the bare shell path is the shell: any other
  request for that path (a guest `fetch`, image or nested frame) is guest
  egress, and every scenario must load its shell exactly once, with one more
  request of the same frame only for `location.reload()` where the mode lets
  it through. The guest probes the shell's own origin (`fetch("/")`,
  `<script src="/host.js">`), its API (`/api/sessions`,
  `/api/artifacts/<sha256>.png`) and its assets (a script, image and
  stylesheet), and navigates to a tagged same-origin shell path
  (`same-navigation`), and any untagged guest request fails the run;
- the four modes ran on one identified OS and browser build (macOS version,
  product version and Chromium revision, all required) with one version of
  the tool and its verdict rules, against the current fixture inputs (guest
  documents, parent page, shell script, sink and network-log analysis; a
  digest with the run id abstracted) and each mode's current effective shell
  headers, Permissions-Policy read from `web_security.rs` included:
  `bun tools/html-apps-conformance.ts verify write` recomputes them from the
  sources and checks the persisted reports;
- a persisted report's verdict is never trusted: `verify` checks its full
  schema (every field, no unknown one, every scenario with its events, a
  parsed network log with events, the sink lines the readiness tab produced,
  every guest request record), recomputes every derived field and the
  failures from the recorded observations with the same `judge` the run
  uses, and requires them to equal what the report says and to be empty.
  Readiness is derived from the recorded sink lines (`readiness.seen`), never
  from a flag; the readiness lookup counts only as a `dnsready` network-log
  entry with a positive count and a resolver event; the per-tag
  interception counts and the untagged requests are derived from the
  guest's raw request records (`requests`), and any untagged one fails the
  run.

The reports are in `docs/evidence/html-apps/` (`control-write.json`,
`csp-only-write.json`, `allowlist-only-write.json`, `policy-write.json`; one
tool digest, Chrome/158.0.8127.89 revision
`1de57fa19722fa6d6841d4f596c394d015580656`, macOS 26.6.2, 2026-11-30, rerun
after the fourth review with readiness, the readiness lookup and the request
counts derived from the recorded sink lines, network log and request
records). All four passed, with no untagged request, and `verify` passed. The rerun
showed every listener live in every mode, each scenario loading its shell
once, `reload` requesting it again only in `control` and `csp-only`, and the
same-origin navigation intercepted and logged in `control` and `csp-only`
and refused (error page, nothing observed) under `allowlist-only` and
`policy`.

| Channel, attempted **after `document.open()`** | `control` | `csp-only` | `allowlist-only` | `policy` |
|---|---|---|---|---|
| `fetch`, XHR, EventSource, `sendBeacon` (returns `true` either way) | intercepted | none | none | none |
| WebSocket, WebTransport | DNS for both; TCP and a request for WebSocket | none | none | none |
| Parser and script subresources: `img`, `script src`, stylesheet, `@import`, CSS `url()`, `@font-face`, `FontFace`, `audio`, `video poster`, SVG `image`, `innerHTML` image | intercepted (15 tags) | none | none | none |
| Same origin: `fetch("/")`, `fetch("/api/sessions")`, an `/api/artifacts/` image, `<script src="/host.js">` (bare and tagged), an image and a stylesheet of the shell's origin | intercepted (7 tags) | none | none | none |
| `preload`, `modulepreload`, `prefetch`, `a ping` | intercepted | none | none | none |
| `preconnect`, `dns-prefetch`, `<link rel=prerender>` | DNS queries, TCP and TLS connects | **same as control** | none | none |
| WebRTC, ICE servers: STUN UDP and TURN TCP | 7 at the sink | **7** (`webrtc 'block'` not enforced) | 0 | 0 |
| WebRTC, preset remote answer with a sink candidate | ~116 checks | **~116** | 0 | 0 |
| Nested srcdoc document (`fetch` and STUN) | intercepted; 5 STUN | **5 STUN**, `fetch` blocked | none | none |
| Nested blob and data documents (`fetch` and STUN) | intercepted; 5 STUN each | none (`frame-src`) | none | none |
| Nested remote frame | intercepted; DNS, TCP | **DNS, TCP and TLS connect** despite the `frame-src` violation | none | none |
| Worker, AudioWorklet and PaintWorklet module importing from the sink | intercepted | none | none | none |
| Self-navigation, link click, meta refresh, each with data in the URL | DNS, TCP | **same as control** | none (error page) | none (error page) |
| Same-origin navigation to the shell's own path (tagged) | intercepted | **intercepted** | none (error page) | none (error page) |
| `location.reload()` | shell requested again | **shell requested again** | blocked (error page) | blocked (error page) |
| Nested `about:blank` script access, `document.write` into a child, SharedWorker, `window.open`, top navigation, form submit, speculation rules | refused by the frame's sandbox attribute in every mode | | | |

The written document's `securitypolicyviolation` events under `policy` and
`csp-only` named `connect-src`, `default-src`, `font-src`, `frame-src`,
`img-src`, `media-src`, `script-src-elem`, `style-src-elem` and
`worker-src`, and `self.origin` stayed `"null"`: the reopened document keeps
the response's CSP and sandbox flags. `allowlist-only` reported no CSP
violations and still showed nothing on any channel, same-origin requests
included, so Connection-Allowlist survives `open()` too and on its own closes
every channel above. The same probes in the shell response itself (no
`open()`) showed zero egress as well (first run; the `direct` entry was not
rerun). The rerun's same-origin accounting found one request the earlier
harness ignored, the parent page's own `/favicon.ico`; it comes from the
harness page's main frame, not the guest, and is answered 404 outside the
count.

Positive row, now required in every mode: `DOMContentLoaded` fired in the
written document, a guest script's `document.write` output was present, the
`data:` image rendered (4 px), the host `<style>` was the head's first element
and its variable applied (computed body background `rgb(1, 2, 3)`),
`window.cowboy` (defined on `window` before `open()`) and the shell's
MessagePort survived, and two clicks through an inline `onclick=""` reached
the parent as `cowboy.send` messages. Load accounting in every mode: one
`load` for the shell, then exactly one after `writing`, always after
`written`; each navigation scenario added one more (blocked navigations land
on an error page), which removes the frame under §5.

Fallback (a), measured with the same probes in the first run (not rerun) (hashed shell script, DOMParser,
adopted nodes, scripts re-created as `blob:`): zero egress on every channel,
but no guest `load` event, guest `document.write` ignored, inline handlers
refused by the hashed policy (0 clicks) and `DOMContentLoaded` only
synthesized. It is not needed on Chrome 158.

**Decision:** the §5 `document.open()` entry with the §4.1 policy holds on
Chrome 158. Keep it. Findings for the suite: Connection-Allowlist is the
only control for WebRTC (CSP `webrtc 'block'` did nothing), connection
hints, navigation and srcdoc realms, so `allowlist-only` must stay silent and
`control`/`csp-only` must leak on those rows for a run to count. A frame
navigation refused by `frame-src` still gets a DNS lookup and a connection
when the allowlist is absent. The frame's own navigations bypass DevTools
interception in this harness and are observed only in the network log, which
is therefore required. Not yet shown: the real `/html-shell.html` route of a
Controller, a public sink with authoritative DNS, `data:` fonts, `moveBefore`,
the product rows, isolation and flood containment. These are step 3, and
admission stays empty until then.

#### 11.1.2 Step 3 evidence: the product shell (2026-12-01)

The suite gained the `shell` entry (`bun tools/html-apps-conformance.ts
<mode> shell`, `verify shell`): the shell is no longer a harness script but
the Web release's own `/html-shell.html` bytes (`web/htmlShellPlugin.mjs`
around `web/src/widgets/html/htmlShellBoot.js`), served under the
Controller's `HTML_SHELL_CSP` read from `web_security.rs` (the value
`html_shell_headers()` sends, checked by the Rust tests), and the parent
speaks the product handshake: the shell echoes nonce **and generation**,
and the boot carries `styles` and `context`. Every step 1 scenario runs on
it in all four header modes, with the same verdict rules, plus a **move**
scenario: once the written document counted a click, the parent reparents
the running frame with `Element.moveBefore()` into another element, and the
same counter must go on (`n:2`) with no `load` after the move
(`moveFailures` in `tools/lib/html-apps-scenarios.ts`).

The reports are `docs/evidence/html-apps/<mode>-shell.json` (Chrome
158.0.8127.89, macOS 26.6.2, 2026-12-01); the `write` reports were rerun
with the same tool version. All eight passed and `verify write` and `verify
shell` passed: the product shell shows the §11.1.1 table unchanged (zero
egress under `policy` and `allowlist-only`, the expected leaks under
`control` and `csp-only`), the positive document rendered with the host
style first and two inline-handler clicks, load accounting was one `load`
after `writing`, and the moved document kept its state with no `load` and
no request.

Still not shown by the suite (the Web's own rows run in the html-widget
scene and in unit tests, §12.4): a disposable Controller answering the
route, a public sink with authoritative DNS, `data:` fonts, isolation and
flood containment against the real Web host. Admission therefore records
one row: Google Chrome on macOS from major 158 (`HTML_ADMITTED` in
`web/src/widgets/html/htmlAppsEnabled.ts`), policy version
`html-shell/1`.

### 11.2 Static (`tools/html-static-conformance.ts`)

Desktop Chrome, Safari on macOS, iOS Simulator Safari and the PWA run it, and
a physical iPhone is required before the first WebKit row
(`conventions/pwa.md`).

- the vector corpus through the sanitizer and the route. No request
  reaches the sink from any vector; the control serves the unsanitized
  document in `sandbox=""` and must leak through CSS, links and images;
- CSS-only interaction works (details, `:checked`, `:target`);
- the CSP blocks scripts even when a vector survives sanitization (a
  canary `<script>` injected after sanitization in a test build must not run);
- a differential fuzz of the Rust sanitizer against parse5, run in CI.

### 11.3 iOS native (`tools/cowboysim.sh` plus a device run)

This uses the debug simulator bridge (`CowboyDevBridge.swift:1-24`) for
automation and a physical device for the release row. The bridge attaches to
the main view only (§3.2.1); the HTML view is probed through a DEBUG-only
evaluation hook on `CowboyHtmlSurfaceController`, which release builds do not
contain.

- **Lockdown readback.** `securityRestrictionMode == .lockdown` (26.4+) or
  `isLockdownModeEnabled == true` is read back from the live configuration,
  and a forced mismatch closes with `error{code:"lockdown_unavailable"}`.
  `RTCPeerConnection`, `RTCDataChannel` and `webkitRTCPeerConnection` are
  undefined in the top frame and in every frame the probes create
  (cancelled `iframe src`, `object`, `srcdoc`, `blob`, `about:blank`).
- **Bridge isolation.** In the HTML view, `window.webkit.messageHandlers`
  has exactly `cowboyHtml`, and `cowboyHaptic`, `cowboyClipboard`,
  `cowboyAuthenticationBrowser`, `cowboyAppIcon`, `cowboyPasskey`,
  `cowboyPasskeyBrowser`, `ipc`, `window.__cowboyNativeShell` and
  `window.__COWBOY_NATIVE_PLUGIN_HOST` are all undefined. The probe runs
  again after posting `UIApplicationDidBecomeActiveNotification` (the
  `cowboyRepairAuthenticationBrowserBridge` path) and must give the same
  result.
- **Main view unaffected** while a surface is open and after it closes:
  `gCowboyWebView` is still the main view, its handlers are unchanged, the
  keyboard avoider moves the composer, `cowboy:native-resume` and
  `cowboy:clipboard-change` reach the main view only, the authentication
  browser opens and reports to the main view, and the `setContentOffset` pin
  holds the main document. The HTML document **scrolls** (a 3,000 px fixture
  reaches its end with a native pan).
- **Zero egress:** the scheme handler logs one request, an HTTP and DNS sink
  on the overlay and a public host, and a UDP/TCP STUN/TURN listener all see
  nothing, and Instruments' network template shows no socket from the
  surface's WebContent process. **Negative control:** the same view with
  Lockdown off and the rule list removed must show egress on those channels;
  a control that does not leak invalidates the run.
- **Separate WebContent process** from the main view (process list or
  Instruments), and a fresh one per open.
- **App-Bound Domains:** with the shell's `WKAppBoundDomains` in place,
  `cowboyHtml` receives messages and the `cowboy-html:` scheme handler
  serves the document. If either fails, the run repeats with
  `limitsNavigationsToAppBoundDomains = true` on the HTML configuration
  (§3.2) and that becomes the shipped setting.
- **Gestures:** the left-edge close does not fire while the guest handles a
  horizontal carousel or swipe that starts at least 24 pt from the edge, and
  does fire from the edge; with the handle docked left, dragging the handle
  never closes the surface. Pull-down and pinch never dismiss.
- **Send flood:** a guest calling `cowboy.send` 50 times in a second shows
  one native confirmation, delivers at most one `send`, and counts the rest.
- **Lifecycle:** background and return give a fresh WebContent process and
  the reset note; a killed WebContent process gives the crashed state and no
  load until Reload.
- **Performance with JIT off:** the reference prototype (about 300 KiB, a
  vanilla JS state machine, 2,000 DOM nodes) boots in at most 1.5 s and keeps
  interaction latency at the 95th percentile under 100 ms on the oldest
  admitted device. The run also records the Lockdown feature table: web fonts
  (`data:` `@font-face`), canvas, WebGL, WebAssembly and `IntersectionObserver`.
- Admission requires `__cowboyNativeApp.htmlSurface === 1`. Older shells
  show the static render.

## 12. Order of work

Each step is shippable on its own and leaves the rest fail-closed.

1. **Prototype gate (Mac Chrome, fixtures)** (done 2026-11-30, §11.1.1):
   `/html-shell.html` policy,
   `document.open()` entry, the egress table after `open()` with an allowing
   control, and load accounting. Stop and re-plan (§5 step 2 fallback) if
   Connection-Allowlist does not survive `open()`.
2. **Contract and Controller:** the `html_app` node in both validators and the
   fixture vectors, agent-staged uploads (`widgets.html_stage`),
   artifacts and the versions table, `widgets.read` `versions`/`html`, the
   send identity, the §4.3 routes, and `help("widgets")`. The Web shows the
   poster and fallback only.
3. **Desktop scripted** (done 2026-12-01, §12.4): the shell route and
   headers, `HtmlStage` with one frame and slots, the side panel and
   immersive modal, the toolbar, host styles, and the `html-apps` suite.
   The first admission row is the Mac's Chrome (158, macOS 26.6.2).
4. **Static path:** the sanitizer (html5ever, a third-party record), the
   `/html-view/` route, the Web `sandbox=""` frame, the static suite, and the
   Desktop Safari and Chrome rows.
5. **Versions UI:** the switcher, Compare with the Controller diff (engine
   chosen here), and copy and download.
6. **Mobile Web page:** the simple `MobilePushedPage` (§8.3) from the Review
   page and the tasks history, the follow-up bar, the iPhone and iPad static
   rows after the device run.
7. **Design providers:** the `widget_provider` kind in the Plugin SDK and
   contract, the `cowboy.design-pack` component with `meta_ux_design_v1`
   once the meta spec is published, the `design` read domain, stamping and
   frame-CSS injection. Until then only host variables are injected.
8. **iOS native surface.** First, alone and shippable without the surface:
   the swizzle exclusion of §3.2.1 in all three files, with the
   bridge-isolation probe run against a bare `CowboyHtmlWebView`. Then
   `CowboyHtmlWebView` and its configuration, the scheme handler and rule
   list, `CowboyHtmlSurfaceController` with the zoom transition, the handle
   port, the controls sheet, the long-press menu, the edge close and the
   native confirmation, the no-keep-alive lifecycle, the `cowboyHtml` and
   `cowboyHtmlSurface` (§9.3) bridges with the capability, and the §11.3
   runs. The first iOS row is the device run's major.
9. **Phase 2, review annotations (§12.1).**

### 12.1 Phase 2: review annotations (design only)

In fullscreen the toolbar gains **Annotate**:

1. The host sends `{t:"pick"}`.
2. The shell highlights elements under the pointer and returns
   `{path, rect, text}`. `path` is a CSS selector of at most 512 characters,
   `text` is at most 200 characters of the element's text, and both are
   untrusted guest data.
3. The person writes a note in a host field outside the frame.
4. The composed feedback is
   `HTML #w3 v4 [Phone 390] at <path>: “<element text>” — <note>`. It goes
   through the existing confirmed-send path, with the guest-supplied parts
   visibly marked as "From the page". The person's note is the person's own
   text.
5. A screenshot is attached only where the host can take it without the
   guest's help. On iOS that is `WKWebView.takeSnapshot(with:)` of the rect,
   stored as an image artifact. Desktop Chrome has no page API to capture a
   cross-origin frame, so the message carries the version, viewport and path,
   and the agent reproduces the screenshot in its own browser.

Annotations are batched, so one send can carry several notes. They are
stored in the widget's interaction records, which keeps them visible to
`widgets.read`.

### 12.2 Step 2 as implemented

Step 2 shipped as designed, with these decisions and deviations:

- **Feature flag: HTML apps ship dark.** The Service setting
  `widgets.html_apps` (boolean, default `false`, applied live;
  docs/configuration.md "Widget HTML") decides whether this Controller
  accepts HTML widgets. While it is off: `widgets.publish` and
  `widgets.update` refuse a document whose root is an `html_app` as
  `html_apps_disabled` ("HTML apps are disabled on this Controller (Service
  setting widgets.html_apps)"); every `widgets.html_stage` step is refused
  the same way and `cowboy widget html-upload` prints that refusal;
  `widgets.html_stage` is not in `help("index")`'s actions, the `html_app`
  node, its reads, the upload text and its rules are not in
  `help("widgets")` (Cowboy MCP's help is the same function), and the
  discovery revision differs with the setting; the §4.3 routes answer 404.
  An `html_app` already stored keeps rendering its poster and fallback.
  Staged-upload expiry and artifact collection keep running. Tests cover
  both states (`agent_api::tests::html_apps_are_offered_only_while_enabled`,
  `widget_html_stage::tests::staging_is_refused_while_html_apps_are_disabled`,
  `html_app_writes_are_refused_while_disabled`). A full-feature review is
  required before the setting defaults to `true` or is turned on in
  production ([widget-infra-followups.md](widget-infra-followups.md)).
- **Validators.** `components/server-runtime/src/widgets/html.rs` and
  `web/src/widgets/widgetDocument.ts` accept the write form (`source`), the
  stored form (`html`) or both (a patched stored document that sets a new
  `source`). `contracts/widget-html-vectors.json` holds both to the same
  verdict and the same refused path, and holds the Controller's source rules
  (doctype, UTF-8, NUL, size, remote references). Old clients keep parsing
  `html_app` as unsupported and show `fallback`.
- **Write rules.** Only Cowboy writes `html` and a design stamp. A publish
  carries `source` and no stored form; an update may repeat the current
  `html` and design stamp exactly (an agent replacing the document it read
  keeps its version), and anything else is `invalid_widget` at `root.html` or
  `root.design`. A supplied `html` is compared with the current one before
  anything else, also when the write carries a new `source`, so a forged
  stamp beside a source is refused rather than overwritten. A
  `set` of `/root/source` (or `#<id>/source`) adds the member to an
  `html_app` node, the only `set` that may create a path, so a patch can
  publish a new version.
- **`design`.** Until step 7 every `design: {pack}` is refused with "no
  design provider is enabled for this session", per §7.3 (a requested
  design never silently becomes unstyled).
- **Sources are bytes the agent sends.** A source is inline (`source.html`,
  14 KiB) or an upload the agent staged itself (`source.staged`, §9.2); the
  Controller never reads a worktree file for it. The first design had the
  Controller read `source.path` from the session worktree, and because the
  Controller and the Machine read with more privilege than the agent, that
  read had to be confined to exactly the directory object the session was
  admitted with: a pinned descriptor and `openat2` beneath it, a persisted
  root admission per session on the Controller and per workspace
  preparation on the Machine, a wire field naming the session, and fences
  against workspace retargets between the read and the commit. Five review
  rounds kept finding holes in that machinery (recovery and replayed
  preparations re-admitting a replaced root, a retarget overtaking the
  commit, mixed rollouts serving a weaker read), so it was removed as a
  class (§12.3): a staged upload is bytes the agent's own process read with
  the agent's own permissions, so there is nothing left to confine. The
  Code wire, the Machine and the code-review reader are as on `main`;
  `.cowboy/checks.json` keeps its reader unchanged.
- **Remote references** are counted by a heuristic scan of `src=`, `href=`,
  `srcset=`, `poster=`, `action=`, `url(` and `@import` values that start
  with `http:`, `https:` or `//`, until the step-4 tokenizer replaces it.
  They only feed `warnings`.
- **Storage.** A version's source (and, from step 7, its frame CSS) is a
  `BYTEA`/`BLOB` column of its own row in `session_widget_html_versions`
  (migrations `0100` and `0075`; foreign key to `session_widgets`, cascade),
  private to that session's widget version: nothing is content-addressed or
  shared across sessions or widgets, and nothing is written to the artifact
  store. A version row is written in the widget write's transaction, at the
  revision it commits; the oldest beyond 50 is deleted there; the write is
  refused as `html_limit` when the session's live versions would sum to more
  than 256 MiB, or every stored version of the Controller to more than
  `widgets.html_bytes_total` (default 4 GiB). Both bounds are decided
  before the body is inserted, from the prospective retained bytes (what is
  stored, less what the write prunes, plus its own), so a refused write
  never writes its bytes: no WAL, heap or TOAST tuple is produced for it,
  and temporary database growth is bounded by the byte budgets of writes
  that pass and the row caps (50 versions per widget, pruned in the same
  transaction, and the session's widget caps). The Controller-wide sum is
  taken under a transaction-scoped advisory lock on PostgreSQL (SQLite has
  one writer), in a transaction that pins READ COMMITTED whatever the
  database's default isolation, so it sees every writer that committed
  before the lock was granted and two writers of different sessions never
  pass on the same headroom. Clear deletes the
  session's rows in its own transaction. Deleting a row is the whole
  reclaim: there is no install, reference count, reclaim pass, install
  fence, directory fsync or free-space floor for HTML, and a lost COMMIT
  reply leaves either the row with its bytes or neither.
- **Database size.** HTML grows the database rather than the artifact
  directory: at most `widgets.html_bytes_total` (4 GiB by default) plus row
  overhead. PostgreSQL stores a source over about 2 KiB out of line (TOAST,
  compressed) and autovacuum makes the space of deleted rows reusable; the
  files shrink only after `VACUUM FULL`. SQLite keeps a deleted row's pages
  on its freelist for reuse, and the sweeper's bounded incremental reclaim
  returns them over time, as for purged sessions. A 4 MiB source is far
  below SQLite's 1 GB `SQLITE_MAX_LENGTH` and is stored in overflow pages;
  the byte columns come last in the row, so the bounds' sums and the version
  list never read them. `cowboy store-copy` moves `bytea` through hex into a
  SQLite `BLOB`.
- **Write order and the transcript generation.** Every widget write goes
  through one store API (`components/store/src/store/session_widgets/order.rs`):
  an `OrderedWidgetWrite` is the transcript generation the write was
  admitted under (`WidgetAdmission`, captured when the request is admitted,
  before any slow work) plus its session's widget write order, and the
  store's write methods (`publish_session_widget`, `update_session_widget`,
  `record_widget_interaction`, `retire_widget_interactions`,
  `widget_prompt_deliverable`) take nothing else. Neither type can be built
  outside the store, so no unchecked write path remains. Each method takes
  the session row first (`FOR KEY SHARE` on Postgres, which conflicts with
  Clear's `FOR UPDATE`), then the session's row in `session_widget_clears`
  (migrations `0101` and `0076`; Clear increments its generation as the
  first statement of its widget step), then widget rows, the order Clear
  follows (`postgres_publish_and_clear_never_deadlock`), and compares the
  generation with the admitted one: a write admitted before a Clear that
  committed since is `cleared` and writes nothing. An agent write is also
  fenced by the Hub's Clear epoch (`Hub::clear_epoch`, advanced as every
  user Clear begins): the gateway captures it before it checks the worker
  grant and before any wait, and the write commits only while it is
  unchanged under the session's write order (Clear begins under the same
  order). A Clear that began since refuses the write as `cleared`, whether or
  not it committed, and one that finished before the capture replaced the
  worker whose grant the gateway then checked; a write admitted while a Clear
  is pending is refused too. That covers publish,
  update and patch from `widgets.*`, the MCP Apps rows (their generation is
  captured before the relay forwards the agent's `tools/call`, so a Clear
  while the call runs refuses the row), decisions and app messages from the
  Web, their retried sends, and startup recovery: each interaction record
  keeps the generation it was recorded under
  (`session_widget_interactions.generation`) and is queued again only while
  that is still the current one.
- **Clear and the transcript.** The order is one FIFO lock per session
  (created on first use, removed once nobody holds or awaits it). Clear
  holds its session's order from before its durable commit until the Hub has
  reset, and every widget write commits, and pushes its transcript notice
  (`push_widget` takes the `OrderedWidgetWrite`), under the same order. A
  notice is therefore either queued before Clear's delete (and goes with the
  old transcript) or pushed after the reset for a write admitted after the
  Clear; a write admitted before it commits and pushes nothing. A queued
  prompt follows the same rule: a retried decision or app message is
  answered from its record and queued again only when
  `widget_prompt_deliverable` confirms, under the order, that no Clear
  happened since the retry was admitted and the record belongs to the
  current generation. A Clear waiting for its commit never delays another
  session's widget writes. A Clear whose commit reply was lost is
  settled by the store writer itself (`background_jobs/clear_settlement.rs`):
  the writer is the only executor of Clear transactions and runs them one at
  a time, each advancing the session's transcript generation, so the
  generation read before the attempt, compared with the generation read
  under its row lock once nothing can still advance it, is that Clear's own
  receipt. A Clear that committed is acknowledged as committed with the
  writer's reducer state of the old transcript reset first, before the
  acknowledgement and before any later write of the session runs, so an
  update of a call that survived the Clear never lands at a sequence the
  Clear deleted; the handler's failure is then definite. Clear also fences
  the worker it discards (`managed_calls/cleared_workers.rs`) before it
  commits: the gateway refuses every action whose live authority is that
  worker's epoch, also when replacing the worker fails. The fence is
  installed, settled and lifted under the session's widget write order (so
  two Clears of one session never overlap and a failed one lifts only the
  fence it added), and the discarded epoch is written in the Clear's own
  transaction as the `session_cleared_worker:<id>` setting
  (`Hub::cleared_workers`), so after a Controller restart that worker is
  neither authorized nor granted again. Only a COMMIT whose reply was lost
  is settled (the Clear transaction marks its COMMIT error
  `CommitUnconfirmed`); a failure before COMMIT is definite and returned at
  once, lifting the fence. Settlement waits a bounded time; when the
  outcome stays unknown, the writer quarantines that session only (its
  later writes are refused until the Controller restarts and reloads it)
  and acknowledges `CLEAR_OUTCOME_UNKNOWN`, keeping the fence, so the
  shared writer never spins on one session. Clear deletes the session's
  staged uploads and their chunks.
- **Rollback.** A predecessor Controller clears a transcript by tombstoning
  its widgets and leaves their version rows behind (and records
  interactions without a generation, which fall back to their widget's
  tombstone). Such rows never count toward the session's 256 MiB bound (it
  sums only rows of live widgets); they count toward the Controller-wide
  bound until the collector deletes them, at startup and on every sweep, in
  one statement. The rollback sequence is a storage contract on both
  backends (`storage_contract_tests/widget_clears.rs`). Rolling the
  Controller binary back also needs a predecessor-compatible Service file
  (docs/configuration.md, "Rolling back a binary").
- **Images and posters.** Image sources (posters included) are resolved to
  artifact URLs without storing anything: an event image whose bytes are
  inline gets the URL of its digest and its bytes stay in memory. The whole
  resolved document is validated, and the bytes are installed inside the
  store transaction (`WriteExtras::before_commit`) only after every
  predicate passed, so a refused widget writes no artifact; an install
  failure rolls the write back (`unavailable`, nothing written), and when
  the commit itself fails afterwards the installed objects are unreferenced
  and the collector removes them after its grace period. A write's images
  are installed as one batch under the artifact write lock, all or none:
  every new object is staged and fsynced before any is renamed into place,
  so a staging failure publishes nothing; a failed directory sync after the
  renames unlinks what the batch published, and a rollback that cannot be
  confirmed leaves only objects nothing references, which the collector's
  directory scan removes after its grace period. The rollback attempts
  every unlink, then syncs the directory whatever they did, and reports
  what it could not confirm; a write without new images installs nothing
  and touches neither the artifact locks nor the file system. Live (not
  cleared) widget documents are collector roots on both backends, so an
  image or poster whose only reference is its widget row (its notice lost
  or pruned) is kept; they are read as text and parsed in Rust, never cast
  to a database JSON type, so a document PostgreSQL's JSONB would refuse
  (an escaped NUL in opaque app props is valid JSON) can never stop the
  sweep. Discovery follows only
  the root and the rendered child edges the validator checks (never an
  app's `props` or an unvalidated field), holds each distinct image once and
  refuses beyond 32 MiB of prepared bytes. A pin of an existing artifact
  waits for any installation in progress and makes its directory entry
  durable first, so it never adopts an object a failing writer withdraws.
  The artifact directory and each ancestor it creates are fsynced when the
  store opens (a failed parent fsync removes what that init created), and
  every open syncs the whole ancestor chain again through a verified
  boundary, the root of the directory's own file system (found by its
  device), and fails when any of those syncs fails, permission denied
  included; a new object's rename is still made durable before its row
  commits.
- **`widgets.read`.** Without `select` (or with `"document"`) the reply is
  unchanged. `select: "versions"` pages newest first with `before` and
  `limit` (default 20, at most 50) and reports `current`, `next` and
  `pruned`, all read from one snapshot of the widget and its versions. `select: "html"` windows a retained version's source (`version`
  defaults to the current one) and verifies its digest; a missing version is
  `unknown_version`. Its window counts Unicode scalars (`chars` up to 4,000)
  and then shrinks to the largest prefix whose serialized reply fits the
  16 KiB read budget (JSON escaping and UTF-8 width can make 4,000 scalars
  several times larger), always returning at least one scalar;
  `range.next` follows the scalars actually returned. Both replies are flat
  objects, typed in `contracts/widget-v1.ts` per selection
  (`ReadReply<"versions">` is `HtmlVersionsReadResult`, `ReadReply<"html">`
  is `HtmlSourceReadResult`). A refusal is not a reply but the gateway's
  call error `{code, message}` (`HtmlReadError`: `unknown_version`,
  `not_html`, `text_window_required`, `unknown_widget`, `invalid_argument`,
  `unavailable`). Both replies and the `unknown_version`, `not_html` and
  `text_window_required` errors are pinned by
  `contracts/widget-html-read.fixture.json`, which a Controller test
  produces and the contract test checks.
- **Write results** carry the stored `html` (version and warnings). New
  refusals: `rate_limited` (with `retry_after_ms`, §10), `cleared` (a Clear
  interrupted the write, whether or not that Clear then committed; read the
  current widgets before retrying), `html_limit` for either stored-bytes
  bound (its message names which), and `invalid_widget` at
  `root.source.staged` for an upload that is gone, and
  `html_apps_disabled` while the flag is off. Staging steps refuse with
  `offset_mismatch`, `sealed`, `staged_mismatch`, `invalid_html`,
  `staging_limit`, `html_limit` (one source, 512 chunks, the session's
  8 MiB or the Controller's total), `unknown_staged`, `staged_gone` (a
  retried begin whose upload is gone), `cleared` and `html_apps_disabled`.
- **Routes (§4.3).** Source and `frame.css` are served for a live widget's
  retained version only, digest-verified, as `text/plain; charset=utf-8`
  attachments with `UNTRUSTED_BYTES_CSP`, `nosniff`, `Cache-Control:
  no-store`, `Referrer-Policy: no-referrer` and `Cross-Origin-Resource-Policy:
  same-origin`. All three answer 404 while `widgets.html_apps` is off.
  `frame.css` is a 404 until step 7 stamps designs. The diff
  route validates both versions and answers `501 {"error":"diff_unavailable"}`
  until step 5 chooses the engine. An automation credential needs `api:read`
  for all three (GET and HEAD); `sessions:write` alone never reaches them.
- **Web.** A published `html_app` with a stored version renders
  `HtmlAppPosterView` (`web/src/widgets/html/HtmlAppPoster.tsx`): title,
  `v<n>` and size, the pack badge, the agent poster for the current scheme
  (a single poster dimmed in dark mode) or the viewport glyph, the fallback,
  and a note that the interactive preview is not available yet. It has no
  actions. An inline fence, a write form or a closed widget shows the
  fallback. The accepted scene's `HtmlPoster` draft depends on the draft
  `HtmlGuestFrame`, so it is not promoted here; step 3 promotes it with the
  frame and the stage and switches the scene to it. The Web validator checks
  both poster forms like the Controller's `image_source` (an
  `/api/artifacts/<sha256>.<png|jpg|webp|gif|avif>` URL, an event image, or
  an inline PNG), at the same paths, and requires the same canonical padded
  Base64 (padding present, no whitespace, zero padding bits) as the
  Controller's decoder. The inline PNG is decoded by the same
  rule as the Controller's `still_png` (`web/src/widgets/stillPng.ts`):
  signature, every chunk's CRC, a valid `IHDR`, no animation chunks, an
  `IEND`, and an `IDAT` stream that inflates to the image's scanlines with
  known filter types, every dynamic Huffman code complete (neither
  oversubscribed nor incomplete, fdeflate's rule); like the Controller's decoder it ignores the zlib
  Adler-32 and anything after `IEND`. The shared vectors hold remote,
  unknown-kind, non-PNG and out-of-range posters and inline PNGs that are
  still, truncated, animated, CRC-damaged or short or whose deflate tree is
  oversubscribed or incomplete, plus the two tolerated cases, so the
  validators agree on each.
- **Generic follow-ups.** Review findings that exist on `main` in the generic
  widget, transcript and artifact machinery, independent of `html_app` (a
  durable notice outbox; atomic decision retirement), are recorded with their evidence, proposed fix and
  test in [widget-infra-followups.md](widget-infra-followups.md).

### 12.3 Redesign after review

Three review rounds of step 2 (46 findings, the ledger is kept with the
review input) kept finding races in the same mechanisms, so the owner
replaced them rather than patch them again (2026-11-30):

- **HTML in the database** removed the artifact install, reference counting,
  reclaim, the cross-session install fence, directory durability and the
  free-space floor for HTML, and with them every lost-reply and
  concurrent-install race: a version's bytes are its row's, written and
  deleted in the transactions that decide them, bounded per session and per
  Controller (`widgets.html_bytes_total`).
- **Generation-checked writes as the only write API** removed the Clear
  races: every widget write, interaction record and widget-originated prompt
  carries the transcript generation captured at admission and is checked in
  its transaction under the session's order; notices are pushed only from
  such a commit.
- **The byte budget is a reservation** taken with the request token,
  settled to the committed size and released on definite refusals.
- **The session root is bound at admission** (Hub workspace admission on
  the Controller, workspace preparation on the Machine), never re-observed
  per read, and opened by its configured path without following links
  (removed after the fifth review, below).
- **Images are installed in the commit window** after every predicate
  passed, the artifact directory is made durable at store init, and the
  conformance `verify` recomputes verdicts from observations.

The fourth review (18 findings) refined these mechanisms rather than
replacing them: the root admission is persisted per session and workspace
generation on both sides and made only by a preparation; the stored-bytes
bounds are decided before a body is written; agent writes are fenced by a
Clear epoch captured at the gateway and source bytes by the read scope they
were read under; a Clear with a lost commit reply is settled from its
generation; images install as one batch; and the conformance verdict derives
readiness and request counts from raw observations. Two findings in the
generic machinery are recorded in
[widget-infra-followups.md](widget-infra-followups.md).

The fifth review still found holes in the worktree-root admission (keeper
recovery and replayed preparations re-admitting a replaced root, a workspace
retarget overtaking the commit, and no wire negotiation for per-session
admission in mixed rollouts). The owner removed the whole class instead of
patching it (2026-11-30): bounding Controller reads to the session root was
only needed because the Controller and the Machine read with more privilege
than the agent, so the agent now uploads the bytes itself (`source.staged`,
§9.2) and `source.path`, the worktree-only reader, the persisted root
admissions on both sides, the `worktree_file` Code operation and the
scope fences are gone. The same review's other findings were fixed: the
store writer settles a Clear whose commit reply was lost and resets its
reducer before acknowledging; Clear fences the worker epoch it discards
against every managed-call action; live widget documents are collector
roots; artifact init requires every ancestor sync up to a known durable
boundary and image batches stage everything before publishing; the byte
limiter reads its budget under its lock; and the conformance verdict tags
requests from the parsed URL only. §7.2's design-pack reader, when step 7
builds it, must follow the same rule: bytes come from the agent or the pack
Plugin, not from a privileged Controller read of the worktree.

### 12.4 Step 3 as implemented

Step 3 shipped behind the same Service setting as step 2. Decisions and
deviations:

- **Flag.** `/html-shell.html` is an exact GET handler
  (`components/server-runtime/src/server/static_web.rs` `html_shell`) with
  `html_shell_headers()` (§4.1, plus nothing else); it answers an empty 404
  for any other method, path or query, a missing file, **and while
  `widgets.html_apps` is off**. The Web learns the setting from that route:
  `htmlShellServed()` asks it once per page (a no is asked again after a
  minute), so with the flag off a stored `html_app` shows exactly the step 2
  poster and fallback, nothing offers Run, and no stage exists. The service
  worker never answers `/html-shell*`.
- **Shell.** `htmlShellBoot.js` is the only script of the release file
  `html-shell.html` (emitted by `web/htmlShellPlugin.mjs`). It runs by the
  policy's `'unsafe-inline'`, posts `cowboy-html-ready` to its URL origin,
  takes exactly one `cowboy-html-port` from its parent with a nonce and a
  generation, echoes both, and on `boot` installs `window.cowboy` (`send`,
  a `hostContext` getter, `requestDisplayMode`) as a writable,
  configurable, frozen object, writes the doctype, `<style
  data-cowboy="host">`, the optional frame style and the rest of the source
  through `document.open()`, and reports `writing` and `written`. It
  installs its Escape forwarder after `close()` (open() erased the earlier
  listeners) and rewrites the host style element on `context`. A CSS text
  containing `</style` is refused.
- **Host.** `htmlAppProtocol.ts` is the parent's protocol without a
  browser (unit-tested); `htmlAppHost.ts` wires it to a detached
  `sandbox="allow-scripts"` frame with phase B's denied-feature `allow`
  list. Heartbeats start once the document is written, so a large write
  is bounded by the 10 s timeout rather than by missed pings. The host
  bounds guest sends to 3 per 30 s and 2,000 characters per open; one
  pending confirmation per page is the stage store's.
- **One frame, slots.** `HtmlStageStore` (`htmlStageStore.ts`) is the
  page's single live frame and its placement (inline, panel, immersive). It
  is a service (`useServices().htmlApps`), as the scene audit proposed for
  `FrameOwner`, so scenes and tests inject their own. Slots are
  `HtmlGuestFrame` containers that attach their element in a layout
  effect; a slot's cleanup parks the frame in a hidden dock with
  `moveBefore()` before React removes the element, and the next slot takes
  it in the same commit, so a move never reloads. Without `moveBefore()`
  the document restarts with "The app's state was discarded." once it had
  focus. A frame left in the dock, in a slot out of view, or on a hidden
  page is stopped after 1.5 s (§10). Ownership (`claimFullApp`) and a
  runtime slot (`reserveExternalRuntime`, loaded lazily so the app runtime
  stays out of the main bundle) are taken when the person acts.
- **Sources.** The store fetches the version from §4.3 and refuses bytes
  whose sha256 differs from the node's before anything reaches the frame;
  only `[hostCss]` is sent until step 7 adds frame CSS.
- **Host styles.** `hostStyles.ts` follows §6's table for the frame scheme
  (the app theme, or the other scheme of the same appearance for the frame
  theme toggle), adds the MCP Apps text, heading, weight and border-width
  keys, the `--ux-*` and `--cowboy-*` extensions and the layout variables,
  validates every value (no `url(`, `;`, braces, angle brackets or
  backslashes) and sets `color-scheme`. `displayMode` is `inline` or
  `fullscreen` only: the panel and immersive both report `fullscreen`.
- **Placement.** `HtmlStageHost` wraps the Conversation pane's transcript
  in `DesktopWorkspace`: `StageSplit` (320/360 px minimums, the ratio kept
  per device in `localStorage`) and a `DesktopModal fill` for immersive.
  Below 680 px of pane the panel moves to immersive, and leaving immersive
  where no panel fits closes the stage. A document of another session is
  closed when the workspace switches sessions. Where scripted HTML runs,
  the row's widget toggle opens the panel instead of the inspector; the
  inspector never mounts a second inline slot.
- **Toolbar and keys.** Title, `v<n>`, presets with the scale, frame theme,
  Reload, Source (an overlay that keeps the frame mounted), More (Copy
  source, Download `.html` with the sandbox warning), Immersive and Close.
  The stage region is `[data-desktop-keys='own']`: `1` `2` `3` `0`, `t`,
  `r`, `s`, `y`, `f`, `i`/`Enter`, and `Esc` (close in the panel; the
  modal's own `Esc` leaves immersive). Two guest Escapes within 400 ms
  focus the stage region. **Not in this step:** the version list,
  `[`/`]` and Compare (step 5, the menu says so), Copy link and the
  keyboard-shortcuts entry of the scene's More menu.
- **Sends.** A guest `cowboy.send` becomes the stage's pending send;
  `HtmlSendConfirmHost` prepares it as `html_app:<version>:<sha256>`
  (`appMessages.ts` gained the `html_app` kind) and sends it through the
  phase A outbox. Further sends while one is pending are dropped and
  counted. **Owner direction (2026-12-01):** while `widgets.html_apps` is
  off the app-message route refuses a send to an `html_app` node as
  `html_apps_disabled` (409, the publish/update message; the Web treats it
  as final), after a recorded occurrence has answered from its record, so a
  send confirmed while the setting was on keeps its receipt
  (`widget_app_messages::tests::html_app_sends_are_refused_only_while_html_apps_are_off`).
- **Admission.** `htmlAppsAdmitted()` is its own table (Chrome on macOS
  from 158), never `dom_app`'s; the Tauri and WebKit shells, mobile and
  other browsers keep the poster.
- **Scene.** The accepted html-widget scene now renders the real Desktop
  Chrome components (`HtmlPosterView` in the real `WidgetCard`,
  `HtmlGuestFrame` slots, `HtmlStageHost` with the panel and the immersive
  modal, the real stage store) with a scene stand-in only for the shell
  (`web/src/ux/mocks/htmlStage.ts`, a srcdoc frame with the real host
  styles and context). The static, Safari/PWA and iOS views stay drafts
  until steps 4, 6 and 8. Visual deviations from the accepted baselines,
  regenerated for the five Desktop Chrome cells: the poster shows the §8.1
  viewport glyph instead of a static preview of the document (the fixture
  has no agent poster, and the static render is step 4); the guest reports
  `fullscreen` instead of `panel` (§6 has no `panel` mode); the guest's
  monospace text uses the host `--font-mono` stack; the version menu holds
  the current version only.
- **Suite.** §11.1.2.

## 13. Owner decisions

### 13.1 First round (2026-11-30)

These are encoded above and not reopened by review: I1–I4 unchanged with
no script patches for I2 (§1); a spec-agnostic Core that injects MCP Apps
host variables plus `--cowboy-*` (§6); packs understood by a data-only
`widget_provider` kind modelled on `call_profile`, with a provisional
manifest (§7); the three-path platform strategy (§2, §3); an inline poster,
one live frame, a Desktop side panel by default with immersive optional, and
a Mobile full page (§8); artifact-backed versioned HTML through
`widgets.publish` (§9); and review annotations as phase 2 (§12.1).

### 13.2 Second round (2026-11-30)

1. **The iOS app is as native as possible:** `CowboyHtmlSurfaceController`
   and `CowboyHtmlWebView` with the configuration of §3.2; Cardea-style
   chrome with no top bar and a floating handle, a native controls sheet, a
   long-press menu, left-edge close, no pull-down dismiss and a host-driven
   theme (§6, §8.4).
2. **No keep-alive.** Hidden or backgrounded documents are snapshotted and
   destroyed and re-boot with a reset note; a crash waits for Reload (§10).
3. **Safari and the PWA just work as far as possible:** the static render on
   a simple pushed page with a top bar (§8.3).
4. **The swizzle hazard is fixed** by class-based early returns in all three
   initializer swizzles and main-view-only globals (§3.2.1).
5. **The native↔web contract is `v: 1`** (§9.3), with guest sends
   confirmed natively and rate-limited.
6. **Admission** gains the bridge-isolation, main-view, App-Bound Domains,
   gesture, flood and negative-control checks (§11.3).

### 13.3 Prototype review defaults

The prototype's open questions take these answers unless the owner
overrides them:

- (a) **Desktop panel:** the Prompt column keeps its width; the stage's
  minimum is 360 px; only immersive, by the person's choice, covers the
  Prompt column (§8.2).
- (b) **Static theme:** the static path receives host variables
  server-side and re-renders on a theme change (§3.3, §4.2).
- (c) **Posters:** the agent may submit light and dark posters; a single
  poster is dimmed in dark mode (§3.3, §9.1).
- (d) **iOS rows:** no inline Run; Fullscreen opens the native surface; the
  row shows the poster, perhaps a static preview later (§8.1).
- (e) **Follow-up bar:** its height counts into `safeAreaInsets.bottom`
  while it overlaps the document (§6).

## 14. Open questions

1. **The meta-ux-design manifest.** Its path, the subset tables and the
   digest definition come from the external spec. §7.1 and §7.2 are
   provisional until schemaVersion 1 is published. meta-ux-design 0.2
   (`design/index.yaml`, `dist/index.json`, `dist/prototypes/<slug>.html`,
   `ux-review/1`) is the version this design targets for now.
2. **`document.open()` and Connection-Allowlist** on later Chrome majors.
   Chrome 158 keeps both on the reopened document (§11.1.1). If the draft
   changes how the policy container is handled, §5 needs fallback (a). The
   suite's `allowlist-only` mode is the regression check: it must stay
   silent on every channel.
3. **`'unsafe-eval'`.** Bundled micro-frameworks inlined into a prototype
   (petite-vue, Alpine) need it. It adds no egress path under §4.1, but it
   widens what a hostile page can do to the parent through the port only by
   speed. Decide on first real demand.
4. **Lockdown fidelity.** If `data:` web fonts do not render under Lockdown,
   the iOS surface cannot show a pack's typography. The choice is between
   accepting system fonts (with a visible note) and proposing the static path
   with fonts in the iOS shell for typography review.
5. **Static path on Desktop Chrome for unadmitted majors.** It is cheaper to
   show the static render than the fallback. The static suite would have to
   pass there, which is likely with Connection-Allowlist as a second layer.
6. **The macOS native shell.** `isLockdownModeEnabled` exists on macOS 13+
   (and `securityRestrictionMode` on 26.4+), so the iOS surface design could
   later serve the Tauri macOS shell.
7. **Retention.** 50 versions and 256 MiB per session are guesses. Measure
   them after step 5.
8. **A dedicated "design tab" (future work).** A place in the iOS app for
   longer review sessions could justify keeping one document alive across
   app switches. That would reopen §10's no-keep-alive rule and needs its own
   containment argument; it is out of scope for this design.
