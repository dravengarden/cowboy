---
id: session-row
title: Session row
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: mark
  - part: title
  - part: meta
props:
  status: { type: enum, values: [exited, running, busy, attention, failed], default: exited }
  selected: { type: boolean, default: false }
states: [default, hover, focus-visible, selected]
tokens: ["{component.mix.selected}", "{semantic.font.size.body-sm}", "{semantic.font.size.control}", "{component.mix.meta-chip}"]
a11y:
  role: button (aria-current on the open session)
  keyboard: [j, k, Enter, "'"]
  readingOrder: Status (dot label), title, workspace, machine and account chips.
responsive:
  desktop: Dense two-line row in the 288px sidebar - mark slot, 13px title, then workspace name and meta chips (wrapping); hover fill; Vim motions and scoped letter labels.
  mobile: Same content in the Sessions rail with 56px rows and the touch scale; tap opens the session and closes the rail.
implementation: [web/src/SessionList.tsx, web/src/sessionIdentity.ts, web/src/MobileSessionsDock.tsx]
review: draft
---
# Session row

## Usage

One session in the Sessions list. The open session is tinted (12% accent),
never dimmed. Busy sessions show a spinner in the mark slot; running ones a
green dot.

## Do / Don't

- Do let meta chips wrap instead of truncating the machine.
- Don't re-render or animate unchanged rows (performance contract).

```html example
<div class="cb-root" style="max-width: 288px; padding: var(--cb-space-xs) 0">
  <button type="button" class="cb-session-row"><span class="cb-session-row__title-line"><span class="cb-session-row__mark"><span class="cb-status-dot" role="img" aria-label="Exited"></span></span><span class="cb-session-row__title">Review pager swipe</span></span><span class="cb-session-row__meta">columbus <span class="cb-chip cb-chip--meta">hawk</span><span class="cb-chip cb-chip--meta">Service account</span></span></button>
  <button type="button" class="cb-session-row"><span class="cb-session-row__title-line"><span class="cb-session-row__mark"><span class="cb-status-dot cb-status-dot--running" role="img" aria-label="Running"></span></span><span class="cb-session-row__title">Usage strip polish</span></span><span class="cb-session-row__meta">cowboy <span class="cb-chip cb-chip--meta">ovh</span></span></button>
  <button type="button" class="cb-session-row" aria-current="true" aria-selected="true"><span class="cb-session-row__title-line"><span class="cb-session-row__mark"><span class="cb-spinner" role="img" aria-label="Busy"></span></span><span class="cb-session-row__title">Design pack for Cowboy</span></span><span class="cb-session-row__meta">cowboy <span class="cb-chip cb-chip--meta">hawk</span><span class="cb-chip cb-chip--meta">Service account</span></span></button>
</div>
```
