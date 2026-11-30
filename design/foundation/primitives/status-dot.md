---
id: status-dot
title: Status dot
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
props:
  state: { type: enum, values: [idle, running, busy, attention, failed], default: idle }
  size: { type: enum, values: [md, sm], default: md }
states: [default]
tokens: ["{semantic.color.success}", "{semantic.color.accent}", "{semantic.color.warning}", "{semantic.color.error}", "{semantic.color.fg-disabled}"]
a11y:
  role: img
  keyboard: []
  readingOrder: Carries an aria-label with the state word, or sits next to visible state text.
responsive:
  desktop: 8px dot leading session rows; busy sessions show a spinner instead.
  mobile: 6px dot in the Mobile navbar session title.
implementation: [web/src/SessionList.tsx, web/src/App.tsx]
review: draft
---
# Status dot

## Usage

Session liveness: grey idle/exited, green running (live agent process),
spinner for busy turns, amber when a session needs the user, red when it
failed.

## Do / Don't

- Do give the dot an `aria-label` or adjacent text.
- Don't use the accent dot for anything but a busy state.

```html example
<div class="cb-root" style="display: flex; gap: var(--cb-space-md); align-items: center; padding: var(--cb-space-md)">
  <span class="cb-status-dot" role="img" aria-label="Exited"></span>
  <span class="cb-status-dot cb-status-dot--running" role="img" aria-label="Running"></span>
  <span class="cb-status-dot cb-status-dot--attention" role="img" aria-label="Needs you"></span>
  <span class="cb-status-dot cb-status-dot--failed" role="img" aria-label="Failed"></span>
  <span class="cb-spinner" role="img" aria-label="Busy"></span>
  <span class="cb-status-dot cb-status-dot--sm cb-status-dot--running" role="img" aria-label="Running"></span>
</div>
```
