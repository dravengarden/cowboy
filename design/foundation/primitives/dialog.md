---
id: dialog
title: Desktop modal
status: stable
since: 0.1.0
platforms: [desktop-web]
anatomy:
  - part: header
  - part: title
  - part: close
  - part: body
  - part: actions
  - part: grammar
props:
  width: { type: number, default: 560 }
  fill: { type: boolean, default: false }
states: [open, closed]
tokens: ["{semantic.radius.md}", "{semantic.shadow.overlay}", "{semantic.color.scrim}", "{semantic.color.surface}"]
a11y:
  role: dialog (alertdialog for confirmations)
  keyboard: [Escape, Tab, Space]
  readingOrder: Title, description, body, actions; focus starts on the safe action.
responsive:
  desktop: Centered frosted paper, radius 10, primary-tinted hairline, scrim 34% (56% dark), instant transition; footer shows the modal shortcut grammar. `cb-dialog--fill` takes the window minus 24px (DesktopModal fill, the immersive HTML stage).
  mobile: Never used on phones. Confirmations become the inset `sheet`; workbenches become cover detent sheets.
implementation: [web/src/desktop/DesktopModal.tsx, web/src/desktop/DesktopEmbeddedControl.ts, web/src/Sheet.tsx]
review: draft
---
# Desktop modal

## Usage

`DesktopModal` / `ConfirmSheet` on Desktop: control center, Settings, New
Session, confirmations (Clear, Compact, Stop, delete). Escape closes; the
leader works inside the modal only.

## Do / Don't

- Do name the action and object in the title ("Delete session?").
- Do keep the shortcut grammar footer.
- Don't open a raw MUI Dialog for a phone-facing confirmation.

```html example
<div class="cb-root" style="position: relative; height: 320px">
  <div class="cb-scrim">
    <div class="cb-dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t" style="width: 420px">
      <div class="cb-dialog__header"><h2 class="cb-dialog__title" id="dlg-t">Clear conversation?</h2><button type="button" class="cb-icon-button" aria-label="Close Clear conversation"><span class="cb-icon cb-icon--sm cb-icon--close" aria-hidden="true"></span></button></div>
      <div class="cb-dialog__body">The agent starts a new context. The transcript stays readable above the divider.</div>
      <div class="cb-dialog__actions"><button type="button" class="cb-button cb-button--neutral">Cancel</button><button type="button" class="cb-button cb-button--contained">Clear</button></div>
      <div class="cb-dialog__grammar"><span>Esc close</span><span>␣ leader</span><span>Tab next</span></div>
    </div>
  </div>
</div>
```
