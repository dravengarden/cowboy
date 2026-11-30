---
id: alert
title: Alert and status line
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: icon
  - part: title
  - part: body
props:
  severity: { type: enum, values: [info, success, warning, error], default: info }
  variant: { type: enum, values: [alert, line], default: alert }
states: [default]
tokens: ["{semantic.color.info}", "{semantic.color.success}", "{semantic.color.warning}", "{semantic.color.error}"]
a11y:
  role: status (alert for errors)
  keyboard: []
  readingOrder: Icon (decorative), title, body.
responsive:
  desktop: MUI standard Alert (tinted, 1.375rem icon) in sheets and settings; caption status lines in the transcript.
  mobile: Same; connection notices use the app-shell banner.
implementation: [web/src/theme.ts, web/src/NoticeRow.tsx, web/src/TranscriptItems.tsx, components/app-shell/connection-banner.tsx]
review: draft
---
# Alert and status line

## Usage

Status colors carry one meaning each (P-STATUS-001): `error` broke and needs
the user, `warning` cautions, `success` confirms, `info` is calm. The `line`
variant is the transcript lifecycle/notice row: caption text with a 1.5em
glyph. Always pair the color with an icon and words.

## Do / Don't

- Do say what happened and what to do next.
- Don't use warning-colored body text in light mode (3.1:1); keep it to the
  icon and a bold short label.
- Don't color non-status UI red or amber.

```html example
<div class="cb-root" style="display: grid; gap: var(--cb-space-sm); padding: var(--cb-space-md); max-width: 520px">
  <div class="cb-alert" role="status"><span class="cb-icon cb-icon--info" aria-hidden="true"></span><div class="cb-alert__body">This browser cannot create a Passkey.</div></div>
  <div class="cb-alert cb-alert--error" role="alert"><span class="cb-icon cb-icon--error" aria-hidden="true"></span><div class="cb-alert__body"><span class="cb-alert__title">Send failed</span>The machine is offline. Your message is kept as a draft.</div></div>
  <div class="cb-status-line" role="status"><span class="cb-icon cb-icon--info" aria-hidden="true"></span><div><span class="cb-status-line__title">Context compacted</span><div>62k tokens summarized.</div></div></div>
  <div class="cb-status-line cb-status-line--warning" role="status"><span class="cb-icon cb-icon--warning" aria-hidden="true"></span><span class="cb-status-line__title">Permission requested · rm -rf target</span></div>
</div>
```
