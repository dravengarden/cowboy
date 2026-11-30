---
id: sheet
title: Sheet
status: stable
since: 0.1.0
platforms: [mobile-web, native-ios]
anatomy:
  - part: grabber
  - part: title
  - part: body
  - part: actions
props:
  variant: { type: enum, values: [detent, inset], default: detent }
states: [open, dragging, closed]
tokens: ["{semantic.radius.lg}", "{semantic.color.surface}", "{semantic.color.scrim}", "{semantic.size.target}"]
a11y:
  role: dialog
  keyboard: [Escape]
  readingOrder: Title, body, actions.
responsive:
  desktop: Not used; see `dialog`.
  mobile: Detent sheet with 16px top corners and a 36x4 grabber, at most 92% of the viewport so the page stays visible (P-MOBILE-003). Confirmations use the inset Obsidian card with full-width 44px actions. Content that needs the whole screen is a pushed page (`mobile-page` in cowboy.app), not a sheet.
implementation: [components/app-shell/detent-sheet.tsx, web/src/ObsidianSheet.tsx, web/src/Sheet.tsx]
review: draft
---
# Sheet

## Usage

`DetentSheet` for workbenches (Session settings, New Session, pickers) and
`ObsidianSheet` for confirmations on phones and tablets. The page behind stays
visible and dimmed; dragging the grabber or the platform back gesture closes
the sheet (P-NAV-001).

## Do / Don't

- Do keep part of the page visible above the sheet.
- Don't put a blurred backdrop over a moving scroller (P-PERF-001).

```html example
<div class="cb-root cb-touch" style="position: relative; height: 360px; overflow: hidden">
  <div class="cb-sheet-host">
    <div class="cb-sheet cb-sheet--inset" role="dialog" aria-modal="true" aria-labelledby="sh-t">
      <span class="cb-sheet__grabber" aria-hidden="true"></span>
      <h2 class="cb-sheet__title" id="sh-t">Stop the current turn?</h2>
      <div class="cb-sheet__body cb-muted cb-text-sm">The agent discards the work in progress.</div>
      <div class="cb-sheet__actions"><button type="button" class="cb-button cb-button--contained cb-button--danger">Stop</button><button type="button" class="cb-button cb-button--neutral">Keep running</button></div>
    </div>
  </div>
</div>
```
