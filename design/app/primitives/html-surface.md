---
id: html-surface
title: Native HTML surface and floating handle
status: experimental
since: 0.1.0
platforms: [native-ios]
anatomy:
  - part: surface
  - part: frame
  - part: handle
  - part: edge
  - part: state
    presentIn: [state=crashed, state=background]
  - part: note
  - part: menu
    presentIn: [state=menu]
  - part: sheet
    presentIn: [state=controls, state=confirm]
props:
  transition: { type: enum, values: [zoom, fade], default: zoom }
  dock: { type: enum, values: [leading, trailing], default: trailing }
states: [opening, live, idle, dragging, controls, menu, confirm, background, crashed]
tokens: ["{semantic.size.target}", "{semantic.color.surface}", "{semantic.color.divider}", "{semantic.shadow.overlay}", "{semantic.motion.standard}"]
a11y:
  role: the surface is a modal view titled after the widget; the handle is one button "HTML widget controls" with Close, Reload and Theme as custom actions
  keyboard: [Escape]
  readingOrder: Handle, then the document. The controls sheet reads title, version, versions, theme, actions, follow-up, Close.
responsive:
  desktop: Not applicable; Desktop uses `html-stage`.
  mobile-web: Not applicable; Safari and the PWA use `page-bar` with the static render.
  native-ios: Full-bleed document under a visible status bar with no top bar; a 42px floating handle (56px hit halo, every other touch passes through) docked to a side edge at an 8px inset, shrinking to 0.81 scale and 34% opacity at a 4px inset after 1.8s idle. Tap opens the native controls sheet (medium/large detents, grabber); long-press opens a compact menu; a left-edge swipe closes. No pull-down dismiss. Safe areas reach the document through hostContext.safeAreaInsets on all four edges.
implementation: [docs/widget-html.md]
review: draft
---
# Native HTML surface and floating handle

## Usage

The iOS shell's fullscreen home for an agent-written HTML widget
(docs/widget-html.md sections 3.2 and 8.4): `CowboyHtmlSurfaceController`
presents a dedicated Lockdown web view edge to edge. Cowboy's only chrome is
the Cowboy-owned floating handle (its behavior follows Cardea's edge handle; no code is shared). Everything else lives
in native sheets: the controls sheet (title, `v<n>`, pack badge, versions,
frame theme, reload, source, Open on Desktop, follow-up input, Close) and the
inset confirmation for a guest send ("Written by the app").

The Safari and PWA path does not use this primitive; it is the simple
`mobile-page` frame variant with a `page-bar`.

## Do / Don't

- Do keep the handle the only Cowboy control over the document, and let every
  other touch reach the document.
- Do keep a visible inset from the side edge, awake and idle (P-MOBILE-002).
- Do confirm every guest send in the native sheet with the full text.
- Don't add a top bar, a pull-down dismiss or deferred system edges.
- Don't take the document's `theme-color`; the host theme drives the chrome.

```html example
<div class="cb-root cb-touch" style="position: relative; height: 420px; max-width: 390px; overflow: hidden; border: 1px solid var(--cb-color-divider)">
  <section class="cb-surface" data-open aria-label="HTML widget">
    <div class="cb-surface__state"><span class="cb-muted cb-text-sm">The document fills the surface edge to edge.</span></div>
    <div class="cb-surface__edge" aria-hidden="true"></div>
    <div class="cb-surface-handle">
      <button type="button" class="cb-surface-handle__orb" aria-label="HTML widget controls" style="left: 354px; top: 220px"><span class="cb-icon cb-icon--widgets" aria-hidden="true"></span></button>
    </div>
  </section>
</div>
```

```html example
<div class="cb-root cb-touch" style="position: relative; height: 560px; max-width: 390px; overflow: hidden">
  <div class="cb-sheet-host">
    <div class="cb-sheet cb-sheet--native" data-detent="large" role="dialog" aria-modal="true" aria-labelledby="hs-t">
      <span class="cb-sheet__grabber" aria-hidden="true"></span>
      <div class="cb-sheet__header"><h2 class="cb-sheet__title" id="hs-t">Background task bar redesign</h2><button type="button" class="cb-icon-button" aria-label="Close controls"><span class="cb-icon cb-icon--close" aria-hidden="true"></span></button></div>
      <div class="cb-sheet__subtitle"><span>v3 · 2m ago</span><span class="cb-chip cb-chip--meta">cowboy.app 0.2.0</span></div>
      <div class="cb-sheet__body">
        <div class="cb-group cb-list" role="list"><button type="button" class="cb-list-row"><span class="cb-icon cb-icon--sm cb-icon--refresh" aria-hidden="true"></span><span class="cb-list-row__text">Reload</span></button><button type="button" class="cb-list-row"><span class="cb-icon cb-icon--sm cb-icon--code" aria-hidden="true"></span><span class="cb-list-row__text">View source</span></button></div>
      </div>
    </div>
  </div>
</div>
```
