---
id: keycap
title: Leader keycap
status: stable
since: 0.1.0
platforms: [desktop-web]
anatomy:
  - part: glyphs
props:
  keys: { type: string }
  live: { type: boolean, default: false }
states: [default, live]
tokens: ["{semantic.font.mono}", "{semantic.font.size.keycap}", "{semantic.color.fg-disabled}", "{semantic.color.accent}"]
a11y:
  role: presentation (aria-hidden)
  keyboard: [Space, "Meta+K", "Alt+K"]
  readingOrder: Hidden; the command palette and which-key panel announce shortcuts.
responsive:
  desktop: 18px mono keycap after the control label; lights up (live) while the leader is armed.
  mobile: Not rendered on touch.
implementation: [web/src/desktop/commands/DesktopKeycap.tsx, web/src/Kbd.tsx, web/src/desktop/FOCUS.md]
review: draft
---
# Leader keycap

## Usage

Desktop shows the `␣X` leader slot on every control that owns one (FOCUS.md).
Place it after the label inside the control. When the leader is armed every
live slot switches to `live`.

## Do / Don't

- Do draw the slot on the control itself, not in a separate legend.
- Don't invent bare-letter shortcuts; slots come from the leader grammar.
- Don't render keycaps on Mobile.

```html example
<div class="cb-root" style="display: flex; gap: var(--cb-space-md); align-items: center; padding: var(--cb-space-md)">
  <span class="cb-keycap" aria-hidden="true">␣SS</span>
  <span class="cb-keycap" aria-hidden="true">␣F</span>
  <span class="cb-keycap cb-keycap--live" aria-hidden="true">␣C</span>
  <span class="cb-keycap" aria-hidden="true">Ctrl+↵</span>
</div>
```
