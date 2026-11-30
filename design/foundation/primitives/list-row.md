---
id: list-row
title: List row
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: leading
  - part: text
  - part: secondary
  - part: trailing
props:
  selected: { type: boolean, default: false }
  disabled: { type: boolean, default: false }
states: [default, hover, focus-visible, selected, disabled]
tokens: ["{semantic.color.hover}", "{component.mix.selected}", "{semantic.size.target}"]
a11y:
  role: option or button
  keyboard: [ArrowUp, ArrowDown, j, k, Enter]
  readingOrder: Leading icon, text, secondary text, trailing value.
responsive:
  desktop: Dense 36px rows, hover fill, Vim j/k and focus-visible tint with a 1px boundary.
  mobile: 44px rows, no hover; pressed feedback only.
implementation: [web/src/ReliableListItemButton.tsx, web/src/desktop/DesktopEmbeddedControl.ts, web/src/theme.ts]
review: draft
---
# List row

## Usage

MUI dense `ListItemButton` for menus, pickers, settings indexes and session
lists. Selection is a 12% accent tint with full-strength text (P-SELECT-001);
menus additionally show a check glyph.

## Do / Don't

- Do mark the current item with a tint, never by dimming the others.
- Do keep the trailing value muted and short.
- Don't put two primary actions in one row; use the trailing icon button.

```html example
<div class="cb-root cb-surface" role="listbox" aria-label="Model" style="padding: var(--cb-space-xs) 0; max-width: 320px">
  <button type="button" class="cb-list-row" role="option" aria-selected="true"><span class="cb-icon cb-icon--sm cb-icon--check-circle" aria-hidden="true" style="color: var(--cb-color-accent)"></span><span class="cb-list-row__text">gpt-5.5-codex</span><span class="cb-list-row__trailing">default</span></button>
  <button type="button" class="cb-list-row" role="option" aria-selected="false"><span class="cb-icon cb-icon--sm" aria-hidden="true"></span><span class="cb-list-row__text">claude-opus-5.5<span class="cb-list-row__secondary">Anthropic</span></span></button>
  <button type="button" class="cb-list-row" role="option" aria-selected="false" disabled><span class="cb-icon cb-icon--sm" aria-hidden="true"></span><span class="cb-list-row__text">Not signed in</span></button>
</div>
```
