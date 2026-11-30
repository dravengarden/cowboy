---
id: status-bar
title: Desktop status line
status: stable
since: 0.1.0
platforms: [desktop-web]
anatomy:
  - part: mode
  - part: scope
  - part: hints
  - part: state
props:
  mode: { type: enum, values: [NORMAL, INSERT, VISUAL, LEADER], default: NORMAL }
states: [default]
tokens: ["{semantic.font.mono}", "{semantic.font.size.label}", "{semantic.color.accent}", "{semantic.color.success}"]
a11y:
  role: status
  keyboard: []
  readingOrder: Mode, focused region, contextual hints, session state, global hints.
responsive:
  desktop: 29px bar at the bottom of the workspace; mono 11px segments separated by dividers, contextual keycap hints, BUSY and LIVE state, Commands and Shortcuts at the right.
  mobile: Not rendered.
implementation: [web/src/desktop/DesktopStatusLine.tsx, web/src/desktop/DesktopShortcutBar.tsx, web/src/desktop/FOCUS.md]
review: draft
---
# Desktop status line

## Usage

Vim-style status line: the current mode in the accent, the focused region,
the most useful contextual keys for that region, and connection state.

## Do / Don't

- Do show only keys that work in the current mode and region.
- Don't put actions here that exist nowhere else.

```html example
<div class="cb-root" style="max-width: 1100px; overflow: auto">
  <footer class="cb-statusbar" role="status">
    <span class="cb-statusbar__segment cb-statusbar__mode">NORMAL</span><span class="cb-statusbar__segment">PROMPT</span><span class="cb-statusbar__segment">COMPOSER</span>
    <span class="cb-statusbar__hint"><span class="cb-keycap" aria-hidden="true">Ctrl+↵</span>Send</span><span class="cb-statusbar__hint"><span class="cb-keycap" aria-hidden="true">Ctrl+S</span>Draft</span><span class="cb-statusbar__hint"><span class="cb-keycap" aria-hidden="true">␣UE</span>Source</span>
    <span class="cb-statusbar__fill"></span>
    <span class="cb-statusbar__segment">BUSY</span><span class="cb-statusbar__segment cb-statusbar__live">● LIVE</span><span class="cb-statusbar__hint"><span class="cb-keycap" aria-hidden="true">Ctrl+⇧+P</span>Commands</span>
  </footer>
</div>
```
