---
id: button
title: Button
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: label
  - part: icon
    presentIn: [icon=leading, icon=trailing]
  - part: keycap
    presentIn: [desktop-web]
props:
  variant: { type: enum, values: [text, outlined, contained, toolbar, compact], default: text }
  tone: { type: enum, values: [accent, neutral, danger], default: accent }
  size: { type: enum, values: [medium, small], default: medium }
  disabled: { type: boolean, default: false }
  label: { type: string }
states: [default, hover, focus-visible, active, disabled]
tokens: ["{semantic.color.accent}", "{semantic.color.on-accent}", "{semantic.color.accent-strong}", "{semantic.radius.md}", "{semantic.size.control}", "{semantic.size.control-topbar}", "{semantic.font.size.body-sm}", "{semantic.font.size.control}"]
a11y:
  role: button
  keyboard: [Enter, Space]
  readingOrder: Leading icon (decorative), label, keycap (aria-hidden; the shortcut is announced by the command palette).
responsive:
  desktop: Dense. Top-bar controls are 38px outlined glass (toolbar); composer toolbar actions are 32px compact with a leader keycap; dialog actions are 36px text or contained.
  mobile: Labels use the touch scale (16px). Small buttons never drop below 40px on a coarse pointer; primary sheet actions are full width and 44px. Keycaps are hidden.
  native-ios: The same web build inside the Tauri WKWebView, so the mobile rules apply.
implementation: [web/src/theme.ts, web/src/desktop/DesktopTopBarControls.tsx, web/src/desktop/DesktopComposerToolbar.tsx, web/src/Sheet.tsx]
review: draft
---
# Button

## Usage

MUI `Button` with Cowboy's theme. Use `contained` for the one committing
action of a surface (Send, Create, Allow), `text` for secondary actions in
dialogs and sheets, `toolbar` for Desktop top-bar controls (Run
configuration, Reload) and `compact` for Desktop composer toolbar actions that
show their leader keycap. Use `tone=danger` only for destructive actions.

Use `icon-button` when there is no visible label.

## Do / Don't

- Do write labels in sentence case starting with a verb ("Send", "Reload").
- Do show the leader keycap (`keycap`) next to Desktop commands that have one.
- Don't fill a whole bar with the accent; the accent marks the action only.
- Don't use red (`danger`) for Cancel, Stop-as-pause or anything that is not
  destructive (P-STATUS-001). Stop is red because it discards the running turn.

```html example
<div class="cb-root" style="display: flex; flex-wrap: wrap; gap: var(--cb-space-sm); align-items: center; padding: var(--cb-space-md)">
  <button type="button" class="cb-button cb-button--contained">Send</button>
  <button type="button" class="cb-button">Cancel</button>
  <button type="button" class="cb-button cb-button--outlined">Choose folder</button>
  <button type="button" class="cb-button cb-button--toolbar"><span class="cb-icon cb-icon--sm cb-icon--tune" aria-hidden="true"></span>Run configuration <span class="cb-keycap" aria-hidden="true">␣TR</span></button>
  <button type="button" class="cb-button cb-button--toolbar"><span class="cb-icon cb-icon--sm cb-icon--refresh" aria-hidden="true"></span>Reload</button>
  <button type="button" class="cb-button cb-button--compact">Files <span class="cb-keycap" aria-hidden="true">␣F</span></button>
  <button type="button" class="cb-button cb-button--compact cb-button--danger">Stop</button>
  <button type="button" class="cb-button cb-button--contained" disabled>Send</button>
</div>
```
