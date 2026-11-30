---
id: menu
title: Menu
status: experimental
since: 0.1.0
platforms: [desktop-web]
anatomy:
  - part: section
  - part: item
  - part: divider
props:
  placement: { type: enum, values: [below-start, below-end], default: below-start }
states: [open, closed]
tokens: ["{semantic.radius.md}", "{semantic.shadow.overlay}", "{semantic.color.surface}", "{semantic.color.divider}"]
a11y:
  role: menu (items menuitem or menuitemradio)
  keyboard: [ArrowDown, ArrowUp, j, k, Enter, Escape]
  readingOrder: Section label, items in order; the checked item announces as checked.
responsive:
  desktop: Popover below its trigger; paper with the overlay shadow, 30px rows, opens on click or its key and closes on Escape, a pick or an outside press.
  mobile: Not used; the same rows open in a detent `sheet` from the bottom.
implementation: [web/src/theme.ts, docs/widget-html.md]
review: draft
---
# Menu

## Usage

A short list of choices anchored to a control: the HTML stage's version
switcher, overflow commands. The current choice carries a check icon and the
selected tint. Rows reuse `list-row` (with `cb-list-row__trailing` for ages
or keys).

## Do / Don't

- Do keep menus short; more than about ten rows wants a picker.
- Do move with j/k and the arrows on Desktop (FOCUS.md "Menus").
- Don't open a Desktop menu on a phone; use the detent `sheet`.

```html example
<div class="cb-root" style="padding: var(--cb-space-md)">
  <div class="cb-menu" role="menu" aria-label="Versions">
    <div class="cb-menu__section cb-label">Versions</div>
    <button type="button" class="cb-list-row" role="menuitemradio" aria-checked="true" aria-selected="true"><span class="cb-icon cb-icon--sm cb-icon--check-circle" aria-hidden="true"></span><span class="cb-list-row__text">v3</span><span class="cb-list-row__trailing">2m ago</span></button>
    <button type="button" class="cb-list-row" role="menuitemradio" aria-checked="false"><span class="cb-icon cb-icon--sm cb-icon--history" aria-hidden="true"></span><span class="cb-list-row__text">v2</span><span class="cb-list-row__trailing">19m ago</span></button>
    <hr class="cb-divider">
    <button type="button" class="cb-list-row" role="menuitem"><span class="cb-icon cb-icon--sm cb-icon--code" aria-hidden="true"></span><span class="cb-list-row__text">View source</span></button>
  </div>
</div>
```
