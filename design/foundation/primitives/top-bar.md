---
id: top-bar
title: Top bar
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: title
  - part: label
  - part: actions
props:
  variant: { type: enum, values: [pane, tall], default: pane }
states: [default]
tokens: ["{semantic.size.pane-header}", "{semantic.color.divider}", "{semantic.font.size.title}", "{semantic.font.size.label}"]
a11y:
  role: toolbar
  keyboard: [Tab]
  readingOrder: Title, then actions left to right.
responsive:
  desktop: Pane headers are 38px with an uppercase 11px label (PROMPT, SESSIONS) or the session title (17px) and outlined toolbar buttons; neutral faint fill and a divider.
  mobile: There is no top title bar on Mobile; frequent controls live in the bottom navbar (`mobile-navbar` in cowboy.app). Pushed pages use a back island at the bottom.
implementation: [web/src/desktop/DesktopPanel.tsx, web/src/desktop/DesktopTopBarControls.tsx, web/src/desktop/DesktopEmbeddedControl.ts]
review: draft
---
# Top bar

## Usage

Desktop pane header. Chrome stays neutral (P-THEME-003): a 2.4% ink tint and
a divider, never the accent. The `tall` variant is the 45px session header
with the title and top-bar controls.

## Do / Don't

- Do keep commands visible in the bar on Desktop (no overflow-only actions
  when there is room).
- Don't add a duplicate title bar on Mobile.

```html example
<div class="cb-root" style="display: grid">
  <header class="cb-topbar" role="toolbar" aria-label="Prompt pane">
    <span class="cb-topbar__label"><span class="cb-status-dot cb-status-dot--sm cb-status-dot--busy" role="img" aria-label="Busy"></span><span class="cb-label">Prompt</span></span>
    <span style="flex: 1"></span>
    <span class="cb-keycap" aria-hidden="true">␣P</span>
  </header>
  <header class="cb-topbar cb-topbar--tall" role="toolbar" aria-label="Session">
    <span class="cb-spinner" role="img" aria-label="Busy"></span>
    <h2 class="cb-topbar__title">Design pack for Cowboy</h2>
    <div class="cb-topbar__actions">
      <button type="button" class="cb-button cb-button--toolbar"><span class="cb-icon cb-icon--sm cb-icon--tune" aria-hidden="true"></span>Run configuration</button>
      <button type="button" class="cb-button cb-button--toolbar"><span class="cb-icon cb-icon--sm cb-icon--refresh" aria-hidden="true"></span>Reload</button>
    </div>
  </header>
</div>
```
