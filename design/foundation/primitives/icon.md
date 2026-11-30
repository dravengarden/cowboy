---
id: icon
title: Icon
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
props:
  name: { type: enum, values: [menu, chevron-right, expand-more, check-circle, close, add, send, attach, code, terminal, lightbulb, tune, arrow-back, error, info, warning, stop, open-in-full, widgets, image, schedule, more, refresh, edit-note, arrow-downward, folder, play-arrow, chevron-left, content-copy, download, close-fullscreen, smartphone, tablet, desktop, fit-screen, light-mode, dark-mode, keyboard, link, history, lock, view-sidebar], default: menu }
  size: { type: enum, values: [md, sm, xs], default: md }
states: [default]
tokens: ["{semantic.size.icon}", "{semantic.size.icon-sm}", "{semantic.size.icon-xs}"]
a11y:
  role: img (decorative, aria-hidden)
  keyboard: []
  readingOrder: Hidden from assistive technology; the owning control carries the name.
responsive:
  desktop: 24px in icon buttons, 18px in buttons and status rows, 16px in dense rows.
  mobile: Same glyphs; sizes are rem-based so they follow the global font scale.
implementation: [web/src/theme.ts, web/src/TranscriptItems.tsx]
review: draft
---
# Icon

## Usage

Cowboy renders `@mui/icons-material` SVGs. The kit inlines the glyphs it needs
as CSS masks (`cb-icon--<name>`), painted with `currentColor`, so prototypes
need no network and inherit the owning control's color. Add a glyph to
`kit/01-icons.css` from the same MUI path when a design needs one
(P-SYSTEM-001).

## Do / Don't

- Do mark icons `aria-hidden="true"` and name the control instead.
- Do use the MUI shape the real component uses (Menu, Send, ExpandMore).
- Don't draw look-alike glyphs or emoji in their place.

```html example
<div class="cb-root" style="display: flex; flex-wrap: wrap; gap: var(--cb-space-md); padding: var(--cb-space-md); color: var(--cb-color-fg-muted)">
  <span class="cb-icon cb-icon--menu" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--send" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--attach" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--terminal" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--code" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--lightbulb" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--check-circle" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--widgets" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--image" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--sm cb-icon--chevron-right" aria-hidden="true"></span>
  <span class="cb-icon cb-icon--xs cb-icon--expand-more" aria-hidden="true"></span>
</div>
```
