---
id: tab-strip
title: Desktop tab strip
status: stable
since: 0.1.0
platforms: [desktop-web]
anatomy:
  - part: tab
  - part: close
  - part: overflow
props:
  preview: { type: boolean, default: false }
states: [default, selected, preview, hover]
tokens: ["{semantic.size.pane-header}", "{component.mix.tab-chip}", "{semantic.shadow.chip}"]
a11y:
  role: tablist / tab
  keyboard: ["Space T", "Ctrl+Tab", "g t"]
  readingOrder: Tabs left to right, then the overflow button.
responsive:
  desktop: 38px strip over the workspace with 29px tab chips (radius 7, 13px semibold); the active chip is canvas with a hairline in light and accent-tinted in dark; a preview tab is italic.
  mobile: Not rendered; Mobile switches sessions from the navbar title and the Sessions rail.
implementation: [web/src/desktop/DesktopTabStrip.tsx, web/src/desktop/desktopTabWorkingSet.ts, web/src/desktop/DesktopTabOverflowButton.tsx]
review: draft
---
# Desktop tab strip

## Usage

The working set of open sessions on Desktop. A preview tab (opened by a
single click) is italic until it is pinned by interaction.

## Do / Don't

- Do keep tab titles short; they ellipsize at 224px.
- Don't use the accent fill for the active tab in light mode.

```html example
<div class="cb-root" style="max-width: 720px">
  <div class="cb-tab-strip" role="tablist" aria-label="Open sessions">
    <button type="button" class="cb-tab-chip cb-tab-chip--preview" role="tab" aria-selected="true"><span class="cb-spinner" aria-hidden="true"></span><span class="cb-tab-chip__title">Design pack for Cowboy</span><span class="cb-icon cb-icon--xs cb-icon--close" aria-hidden="true"></span></button>
    <button type="button" class="cb-tab-chip" role="tab" aria-selected="false"><span class="cb-tab-chip__title">Fix composer caret</span></button>
  </div>
</div>
```
