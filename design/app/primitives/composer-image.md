---
id: composer-image
title: Composer image token
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
props:
  selected: { type: boolean, default: false }
  alt: { type: string }
states: [default, selected]
tokens: ["{semantic.color.divider}", "{semantic.color.accent-soft}"]
a11y:
  role: img (button to open the lightbox)
  keyboard: [Enter, Backspace]
  readingOrder: Alt text in reading position within the prompt.
responsive:
  desktop: Inline thumbnail at most 200x80, radius 8, divider hairline; click opens the lightbox.
  mobile: Same; tap opens the lightbox, a selection ring shows while its popover is open.
implementation: [web/src/inlineImages.ts, web/src/composerImageSelection.tsx, web/src/ProtectedImageLightbox.tsx]
review: draft
---
# Composer image token

## Usage

How Cowboy shows a pasted or attached image in the composer today: an atomic
token in the text flow, a small tap-to-open thumbnail (aspect kept, no crop),
never a full-width preview or a separate attachment tray.

## Do / Don't

- Do keep it inline with the text around it.
- Don't render large previews inside the editor.

```html example
<div class="cb-root cb-composer" style="max-width: 440px">
  <div class="cb-composer__editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Prompt">Before <img class="cb-composer-image" alt="Before screenshot" width="128" height="80" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='128' height='80'%3E%3Crect width='128' height='80' fill='%23dfe6ee'/%3E%3C/svg%3E"> and after <img class="cb-composer-image cb-composer-image--selected" alt="After screenshot" width="128" height="80" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='128' height='80'%3E%3Crect width='128' height='80' fill='%23b99af3'/%3E%3C/svg%3E"></div>
</div>
```
