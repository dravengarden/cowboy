---
id: text-field
title: Text field
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: label
  - part: input
  - part: hint
props:
  label: { type: string }
  placeholder: { type: string }
  invalid: { type: boolean, default: false }
  disabled: { type: boolean, default: false }
states: [default, hover, focus, invalid, disabled]
tokens: ["{semantic.radius.md}", "{semantic.color.accent}", "{semantic.color.error}", "{semantic.font.size-touch.body-sm}"]
a11y:
  role: textbox
  keyboard: [Tab, Escape]
  readingOrder: Label, input, hint or error.
responsive:
  desktop: MUI outlined input, 40px, radius 10; Vim Insert/Normal ownership follows FOCUS.md.
  mobile: 44px, 16px text minimum so iOS never zooms on focus; the sheet lifts above the keyboard.
implementation: [web/src/theme.ts, web/src/desktop/FOCUS.md, web/src/sheetFocusReveal.ts]
review: draft
---
# Text field

## Usage

Single-line form input for titles, paths, names and search in sheets and
dialogs. The composer is not a text field; it is the `composer` primitive of
`cowboy.app` (a CodeMirror rich-text editor).

## Do / Don't

- Do label every field; placeholders are examples, not labels.
- Do put the error text under the field in `error` color.
- Don't go below 16px input text on touch.

```html example
<div class="cb-root" style="display: grid; gap: var(--cb-space-lg); padding: var(--cb-space-md); max-width: 360px">
  <label class="cb-field">
    <span class="cb-field__label">Session title</span>
    <input class="cb-field__input" value="Design pack for Cowboy">
  </label>
  <label class="cb-field">
    <span class="cb-field__label">Folder</span>
    <input class="cb-field__input" placeholder="/home/draven/columbus" aria-invalid="true">
    <span class="cb-field__hint cb-field__hint--error">Folder does not exist on hawk.</span>
  </label>
</div>
```
