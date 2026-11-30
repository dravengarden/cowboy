---
id: card
title: Card
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: header
  - part: body
props:
  variant: { type: enum, values: [elevated, outlined, flat, group], default: elevated }
states: [default]
tokens: ["{semantic.color.surface}", "{semantic.radius.md}", "{semantic.shadow.card}", "{semantic.color.divider}"]
a11y:
  role: region (when titled) or none
  keyboard: []
  readingOrder: Header, then body.
responsive:
  desktop: Paper on the canvas with the soft card shadow; groups inside modals use the outlined `group` treatment.
  mobile: Same material; full-bleed lists inside sheets use list rows instead of nested cards.
implementation: [web/src/messageBubble.ts, web/src/desktop/DesktopEmbeddedControl.ts, web/src/InfoSheet.tsx]
review: draft
---
# Card

## Usage

Paper (`semantic.color.surface`) on the canvas. Cowboy's transcript material
family (assistant messages, tool rows, thought rows) is built from this card.
Use `group` for labelled sections in Settings and Desktop modals so they keep
an edge on dark paper.

## Do / Don't

- Do group related rows in one card rather than one card per row
  (P-DENSITY-001).
- Don't nest elevated cards.

```html example
<div class="cb-root" style="display: grid; gap: var(--cb-space-lg); padding: var(--cb-space-lg)">
  <section class="cb-card" aria-labelledby="card-a">
    <div class="cb-card__header"><h3 class="cb-card__title" id="card-a">Context</h3><span class="cb-muted cb-caption">62k of 200k</span></div>
    <div class="cb-card__body cb-text-sm">The session will compact automatically at 90%.</div>
  </section>
  <section class="cb-group" aria-label="Appearance">
    <div class="cb-card__header"><span class="cb-label">Appearance</span></div>
    <div class="cb-card__body cb-text-sm">System, light or dark.</div>
  </section>
</div>
```
