---
id: tooltip
title: Tooltip
status: stable
since: 0.1.0
platforms: [desktop-web]
anatomy:
  - part: label
  - part: keycap
props:
  label: { type: string }
  shortcut: { type: string }
states: [hidden, visible]
tokens: ["{semantic.color.fg}", "{semantic.color.bg}"]
a11y:
  role: tooltip
  keyboard: []
  readingOrder: Supplementary; the control's aria-label already names it.
responsive:
  desktop: Hover on fine pointers only, label plus shortcut (HintTooltip).
  mobile: Never shown; focus and touch triggers are disabled globally (tooltipPolicy.ts). Every control keeps its aria-label.
implementation: [web/src/HintTooltip.tsx, web/src/tooltipPolicy.ts, web/src/theme.ts]
review: draft
---
# Tooltip

## Usage

A Desktop hover hint for icon buttons: name and shortcut. Never the only
place information lives (P-TOUCH-002).

## Do / Don't

- Do show the shortcut in the tooltip.
- Don't put essential text or actions in a tooltip.

```html example
<div class="cb-root" style="display: flex; flex-direction: column; align-items: flex-start; gap: var(--cb-space-xs); padding: var(--cb-space-md)">
  <span class="cb-tooltip" role="tooltip">Rename session <span class="cb-keycap" aria-hidden="true">␣R</span></span>
  <button type="button" class="cb-icon-button" aria-label="Rename session"><span class="cb-icon cb-icon--edit-note" aria-hidden="true"></span></button>
</div>
```
