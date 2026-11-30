---
id: html-stage
title: HTML widget stage
status: experimental
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: toolbar
  - part: title
  - part: version
  - part: viewports
  - part: scale
  - part: actions
  - part: notice
  - part: viewport
  - part: canvas
  - part: splitter
    presentIn: [placement=panel]
props:
  placement: { type: enum, values: [panel, immersive, page], default: panel }
  mode: { type: enum, values: [scripted, static], default: scripted }
  viewport: { type: enum, values: [phone, tablet, desktop, fit], default: fit }
states: [loading, live, static, restarted, annotating]
tokens: ["{semantic.size.pane-header}", "{semantic.size.row-dense}", "{semantic.color.divider}", "{semantic.shadow.row}", "{semantic.motion.shortest}"]
a11y:
  role: region "HTML widget" holding a toolbar and the titled frame
  keyboard: ["[", "]", "1", "2", "3", "0", t, r, y, f, i, Enter, Escape]
  readingOrder: Title and version, viewport presets, frame theme, reload, source, close, then the frame.
responsive:
  desktop: Side panel inside the Conversation pane (transcript | splitter | stage, minimum 320px and 360px; the Prompt column keeps its width) or the fill modal (immersive). 38px toolbar with 28px controls; the canvas has the preset width and scales down by transform with the scale shown; Fit fills the viewport.
  mobile: Safari and the PWA show the static render on a pushed page (`page-bar` above, `followup-bar` below) at Fit; the iOS shell uses `html-surface` instead.
implementation: [docs/widget-html.md]
review: draft
---
# HTML widget stage

## Usage

The fullscreen home of an agent-written HTML widget (docs/widget-html.md
section 8.2). One stage owns the page's single live frame and moves it
between slots (row, panel, modal, page). The toolbar sits outside the frame:
title and version switcher (a `menu`), viewport presets (`segmented-tabs`
with glyphs), the frame-only light/dark toggle, Reload, View source, Close.
The notice strip under the toolbar carries the static-mode `alert` or the
"state was discarded" line. `cb-splitter` divides transcript and stage.
`cb-source` renders the source view with line numbers.

## Do / Don't

- Do keep keys in the stage region (`[data-desktop-keys='own']`) and show
  them in the status line while the stage owns focus.
- Do scale with `transform` only, so the document sees the real preset width.
- Don't start the document before Run, Fullscreen or opening the page.
- Don't put Cowboy controls inside the frame.

```html example
<div class="cb-root" style="height: 360px; display: flex">
  <div class="cb-stage" role="region" aria-label="HTML widget" style="flex: 1">
    <div class="cb-stage__toolbar" role="toolbar" aria-label="Stage">
      <span class="cb-stage__title">Background task bar</span>
      <button type="button" class="cb-button cb-button--neutral" aria-haspopup="menu">v3<span class="cb-icon cb-icon--xs cb-icon--expand-more" aria-hidden="true"></span></button>
      <span class="cb-stage__spacer"></span>
      <div class="cb-tabs" role="tablist" aria-label="Viewport"><button type="button" class="cb-tab" role="tab" aria-selected="false"><span class="cb-icon cb-icon--smartphone" aria-hidden="true"></span>390</button><button type="button" class="cb-tab" role="tab" aria-selected="true"><span class="cb-icon cb-icon--fit-screen" aria-hidden="true"></span>Fit</button></div>
      <span class="cb-stage__scale">100%</span>
      <span class="cb-stage__sep"></span>
      <button type="button" class="cb-icon-button" aria-label="Frame theme: dark"><span class="cb-icon cb-icon--dark-mode" aria-hidden="true"></span></button>
      <button type="button" class="cb-icon-button" aria-label="Reload"><span class="cb-icon cb-icon--refresh" aria-hidden="true"></span></button>
      <button type="button" class="cb-icon-button" aria-label="View source"><span class="cb-icon cb-icon--code" aria-hidden="true"></span></button>
      <button type="button" class="cb-icon-button" aria-label="Close"><span class="cb-icon cb-icon--close" aria-hidden="true"></span></button>
    </div>
    <div class="cb-stage__viewport"><div class="cb-stage__canvas cb-stage__canvas--fit" style="width: 100%; height: 100%"><div class="cb-stage__loading"><span class="cb-spinner cb-spinner--lg" role="img" aria-label="Starting"></span></div></div></div>
  </div>
</div>
```
