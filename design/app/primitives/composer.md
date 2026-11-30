---
id: composer
title: Composer
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: editor
  - part: image
  - part: toolbar
  - part: send
  - part: context
  - part: expand
    presentIn: [mobile-web, native-ios]
props:
  surface: { type: enum, values: [desktop, mobile], default: desktop }
  empty: { type: boolean, default: true }
  busy: { type: boolean, default: false }
states: [empty, typing, busy, sending, disabled]
tokens: ["{semantic.color.surface}", "{semantic.color.divider}", "{semantic.color.accent}", "{semantic.color.disabled-bg}", "{semantic.size.control}", "{semantic.size.target}", "{semantic.font.size-touch.body}"]
a11y:
  role: textbox (multiline, rich text) plus a toolbar
  keyboard: ["Ctrl+Enter", "Ctrl+S", "Ctrl+.", Escape, i, Space]
  readingOrder: Editor, then toolbar actions left to right, then Send.
responsive:
  desktop: The Prompt pane (paper) with the editor filling the pane and a two-row toolbar under a divider - compact actions with leader keycaps (Commands, Files, Attach, More, Source) and Draft, Schedule, context, Stop, Send. Send is accent contained with Ctrl+Enter.
  mobile: An outlined card (radius 7.5, divider border) on the canvas above the navbar - editor with an expand button, then a row of 44px icon buttons (context ring, attach, clear, send, draft, schedule). The iOS shell keeps it above the keyboard natively.
implementation: [web/src/desktop/DesktopComposer.tsx, web/src/desktop/DesktopComposerToolbar.tsx, web/src/mobile/MobileComposer.tsx, web/src/ComposerEditor.tsx, web/src/composerExtensions.ts, web/src/mdlive/PITFALLS.md]
review: draft
---
# Composer

## Usage

The composer is a CodeMirror 6 live-preview Markdown editor (Obsidian-style:
`**bold**` renders bold while editing, images are inline tokens), not a native
`<textarea>` or iOS input. Prototypes stand in for it with a
`contenteditable` `.cb-composer__editor`; pasted images appear as
`composer-image` thumbnails inside the text.

## Do / Don't

- Do keep Send as the single accent action.
- Do flag any change to caret, IME, paste or image behavior for iOS device
  verification (PITFALLS.md); a browser prototype cannot prove it.
- Don't draw the composer as a plain bordered textarea with a send arrow.
- Don't move frequent Mobile controls to the top.

```html example
<div class="cb-root" style="display: flex; flex-wrap: wrap; gap: var(--cb-space-xl); align-items: flex-end; padding: var(--cb-space-md)">
  <div class="cb-composer" style="flex: 1 1 360px; max-width: 440px; height: 260px; border: 1px solid var(--cb-color-divider)">
    <div class="cb-composer__editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Prompt">Compare the kit with <strong>the real UI</strong> <img class="cb-composer-image" alt="Pasted screenshot" width="120" height="75" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='75'%3E%3Crect width='120' height='75' fill='%23b99af3'/%3E%3C/svg%3E"></div>
    <div class="cb-composer__toolbar" role="toolbar" aria-label="Composer">
      <div class="cb-composer__row"><button type="button" class="cb-button cb-button--compact">Commands <span class="cb-keycap" aria-hidden="true">␣/</span></button><button type="button" class="cb-button cb-button--compact">Files <span class="cb-keycap" aria-hidden="true">␣F</span></button><button type="button" class="cb-button cb-button--compact">Attach <span class="cb-keycap" aria-hidden="true">␣A</span></button><span class="cb-composer__spacer"></span><button type="button" class="cb-button cb-button--compact">Source <span class="cb-keycap" aria-hidden="true">␣UE</span></button></div>
      <div class="cb-composer__row"><button type="button" class="cb-button cb-button--compact">Draft <span class="cb-keycap" aria-hidden="true">Ctrl+S</span></button><span class="cb-composer__context">30%</span><span class="cb-composer__spacer"></span><button type="button" class="cb-composer__send"><span class="cb-icon cb-icon--sm cb-icon--send" aria-hidden="true"></span>Send <span class="cb-keycap" aria-hidden="true">Ctrl+↵</span></button></div>
    </div>
  </div>
  <div class="cb-root cb-touch cb-composer cb-composer--mobile" style="flex: 1 1 320px; max-width: 390px">
    <div class="cb-composer__card">
      <div class="cb-composer__editor-row"><div class="cb-composer__editor" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message the agent" data-placeholder="Message the agent…" style="flex: 1"></div><button type="button" class="cb-icon-button cb-composer__expand" aria-label="Fullscreen editor"><span class="cb-icon cb-icon--open-in-full" aria-hidden="true"></span></button></div>
      <div class="cb-composer__toolbar" role="toolbar" aria-label="Composer"><button type="button" class="cb-icon-button" aria-label="Context 30% used"><span class="cb-context-ring">30</span></button><button type="button" class="cb-icon-button" aria-label="Attach image or file"><span class="cb-icon cb-icon--attach" aria-hidden="true"></span></button><button type="button" class="cb-icon-button" aria-label="Send" disabled><span class="cb-icon cb-icon--send" aria-hidden="true"></span></button><button type="button" class="cb-icon-button" aria-label="Save as draft" disabled><span class="cb-icon cb-icon--edit-note" aria-hidden="true"></span></button><button type="button" class="cb-icon-button" aria-label="Schedule send" disabled><span class="cb-icon cb-icon--schedule" aria-hidden="true"></span></button></div>
    </div>
  </div>
</div>
```
