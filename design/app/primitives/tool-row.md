---
id: tool-row
title: Tool row
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: icon
  - part: title
  - part: subtitle
    presentIn: [kind=mcp]
  - part: status
  - part: chevron
props:
  status: { type: enum, values: [pending, in_progress, completed, failed, interrupted], default: completed }
  kind: { type: enum, values: [execute, edit, read, search, mcp, other], default: execute }
states: [default, running, failed, interrupted, focus-visible]
tokens: ["{semantic.shadow.row}", "{component.tool.running-bg}", "{component.tool.failed-bg}", "{semantic.radius.sm}", "{semantic.radius.md}", "{semantic.color.success}"]
a11y:
  role: button
  keyboard: [Enter, Space]
  readingOrder: aria-label "<title> · <status>"; opens the tool inspector dialog.
responsive:
  desktop: Radius 6, two-line title clamp, opens the inspector in the Conversation pane; Vim item verbs apply.
  mobile: Radius 10, three-line clamp, tap opens the tool details reader.
implementation: [web/src/TranscriptItems.tsx, web/src/toolBreath.ts, web/src/tools/ShellCommandPreview.tsx]
review: draft
---
# Tool row

## Usage

Collapsed `ToolCard`: kind glyph in the accent, the command (mono, 0.86em, the
binary bold) or title, a fixed status slot and a chevron. Completed rows stay
neutral paper; running rows tint toward the accent with a sheen; failed and
interrupted rows tint toward error and warning.

## Do / Don't

- Do keep the status glyph in its slot so rows never shift.
- Don't color completed rows green; only the status glyph is green.

```html example
<div class="cb-root cb-transcript" style="max-width: 680px">
  <div class="cb-transcript__item"><div class="cb-tool"><button type="button" class="cb-tool__header" aria-label="rg -n createTheme web/src · Completed"><span class="cb-icon cb-tool__icon cb-icon--terminal" aria-hidden="true"></span><span class="cb-tool__title"><span class="cb-tool__bin">rg</span> -n createTheme web/src</span><span class="cb-icon cb-tool__status cb-icon--check-circle" aria-hidden="true"></span><span class="cb-icon cb-tool__chevron cb-icon--chevron-right" aria-hidden="true"></span></button></div></div>
  <div class="cb-transcript__item"><div class="cb-tool cb-tool--running"><button type="button" class="cb-tool__header" aria-label="Editing files · Running"><span class="cb-icon cb-tool__icon cb-icon--code" aria-hidden="true"></span><span class="cb-tool__title">Editing files</span><span class="cb-spinner" aria-hidden="true"></span><span class="cb-icon cb-tool__chevron cb-icon--chevron-right" aria-hidden="true"></span></button></div></div>
  <div class="cb-transcript__item"><div class="cb-tool cb-tool--failed"><button type="button" class="cb-tool__header" aria-label="cargo test · Failed"><span class="cb-icon cb-tool__icon cb-icon--terminal" aria-hidden="true"></span><span class="cb-tool__title"><span class="cb-tool__bin">cargo</span> test -p cowboy-wire</span><span class="cb-icon cb-tool__status cb-icon--error" aria-hidden="true"></span><span class="cb-icon cb-tool__chevron cb-icon--chevron-right" aria-hidden="true"></span></button></div></div>
</div>
```
