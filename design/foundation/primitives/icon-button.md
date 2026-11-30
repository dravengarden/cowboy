---
id: icon-button
title: Icon button
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: glyph
props:
  tone: { type: enum, values: [default, muted, accent, danger], default: default }
  pressed: { type: boolean, default: false }
  label: { type: string }
states: [default, hover, focus-visible, active, pressed, disabled]
tokens: ["{semantic.size.target}", "{semantic.size.icon}", "{semantic.color.icon}", "{semantic.color.hover}", "{semantic.color.selected}"]
a11y:
  role: button
  keyboard: [Enter, Space]
  readingOrder: The aria-label is the only name; never title= on a button.
responsive:
  desktop: 44px box, 24px glyph, hover fill action.hover, tooltip with shortcut on hover.
  mobile: Same 44px box (P-TOUCH-001); no hover or focus latch after a tap, pressed shows action.selected. No tooltip.
implementation: [web/src/theme.ts, web/src/surface/desktopSize.ts]
review: draft
---
# Icon button

## Usage

Every unlabeled control in Cowboy is an MUI `IconButton` normalized by the
theme to a 44px circle with a 1.5rem glyph. Use `accent` for an active mode
(auto-scroll on, paste), `danger` for Stop, `muted` for composer format
actions. `aria-pressed="true"` marks a toggled state with an accent glyph and
an 8% accent fill.

## Do / Don't

- Do give every icon button an `aria-label`.
- Do keep the 44px box even where the glyph is small.
- Don't reveal icon buttons only on hover; touch has no hover (P-TOUCH-002).
- Don't shrink the box to fit dense Desktop rows; use a `compact` button.

```html example
<div class="cb-root" style="display: flex; gap: var(--cb-space-xs); padding: var(--cb-space-md)">
  <button type="button" class="cb-icon-button" aria-label="Open sessions"><span class="cb-icon cb-icon--menu" aria-hidden="true"></span></button>
  <button type="button" class="cb-icon-button cb-icon-button--muted" aria-label="Attach image or file"><span class="cb-icon cb-icon--attach" aria-hidden="true"></span></button>
  <button type="button" class="cb-icon-button" aria-label="Auto-scroll" aria-pressed="true"><span class="cb-icon cb-icon--arrow-downward" aria-hidden="true"></span></button>
  <button type="button" class="cb-icon-button cb-icon-button--danger" aria-label="Stop"><span class="cb-icon cb-icon--stop" aria-hidden="true"></span></button>
  <button type="button" class="cb-icon-button" aria-label="Send" disabled><span class="cb-icon cb-icon--send" aria-hidden="true"></span></button>
</div>
```
