---
id: mobile-navbar
title: Mobile navbar
status: stable
since: 0.1.0
platforms: [mobile-web, native-ios]
anatomy:
  - part: sessions
  - part: title
  - part: actions
props:
  busy: { type: boolean, default: false }
states: [idle, busy]
tokens: ["{semantic.size.target}", "{semantic.font.size-touch.caption}", "{semantic.color.error}", "{semantic.color.accent}"]
a11y:
  role: toolbar
  keyboard: [Tab, Enter]
  readingOrder: Open sessions, session switcher (title, status, workspace), options, auto-scroll, stop, open code.
responsive:
  desktop: Not rendered; Desktop has the sidebar, tab strip and pane headers.
  mobile: Bottom bar under the composer, 44px row plus the bottom safe area (min 12px); the session title is body1 (18.29px) with a leading status mark (spinner while busy); the Review page variant (`cb-navbar__title--stacked`) shows a 14px name over a caption row with a 6px status dot. Stop is red only while a turn runs.
implementation: [web/src/App.tsx, web/src/mobile/agent/AgentApp.tsx, web/src/mobile/shell/MobileProductShell.tsx, web/src/navbarSettings.ts]
review: draft
---
# Mobile navbar

## Usage

The Agent page's bottom workbench row: Sessions (menu), the session switcher,
then the most frequent session controls. It replaces any top bar on Mobile
and stays clear of the home indicator.

## Do / Don't

- Do keep frequent controls here, near the thumb.
- Don't add a second title bar at the top.

```html example
<div class="cb-root cb-touch" style="max-width: 390px">
  <nav class="cb-navbar" aria-label="Session">
    <button type="button" class="cb-icon-button" aria-label="Open sessions"><span class="cb-icon cb-icon--menu" aria-hidden="true"></span></button>
    <button type="button" class="cb-navbar__title" aria-label="Switch session. Current session Design pack for Cowboy"><span class="cb-navbar__name"><span class="cb-spinner" aria-hidden="true"></span>Design pack for Cowboy</span></button>
    <button type="button" class="cb-icon-button" aria-label="Options"><span class="cb-icon cb-icon--tune" aria-hidden="true"></span></button>
    <button type="button" class="cb-icon-button cb-icon-button--accent" aria-label="Auto-scroll on" aria-pressed="true"><span class="cb-icon cb-icon--arrow-downward" aria-hidden="true"></span></button>
    <button type="button" class="cb-icon-button cb-icon-button--danger" aria-label="Stop"><span class="cb-icon cb-icon--stop" aria-hidden="true"></span></button>
    <button type="button" class="cb-icon-button" aria-label="Open code"><span class="cb-icon cb-icon--code" aria-hidden="true"></span></button>
  </nav>
  <nav class="cb-navbar" aria-label="Review">
    <button type="button" class="cb-icon-button" aria-label="Open Agent"><span class="cb-icon cb-icon--arrow-back" aria-hidden="true"></span></button>
    <button type="button" class="cb-navbar__title cb-navbar__title--stacked" aria-label="Switch session. Current session Design pack for Cowboy"><span class="cb-navbar__name">Design pack for Cowboy</span><span class="cb-navbar__sub"><span class="cb-status-dot cb-status-dot--sm cb-status-dot--running" aria-hidden="true"></span>cowboy · hawk</span></button>
    <button type="button" class="cb-icon-button" aria-label="More review actions"><span class="cb-icon cb-icon--more" aria-hidden="true"></span></button>
  </nav>
</div>
```
