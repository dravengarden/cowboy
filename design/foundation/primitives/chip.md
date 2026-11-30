---
id: chip
title: Chip
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: label
  - part: icon
    presentIn: [icon=leading]
props:
  variant: { type: enum, values: [filled, outlined, meta], default: filled }
  tone: { type: enum, values: [neutral, accent, success, warning, error], default: neutral }
  size: { type: enum, values: [medium, small], default: medium }
states: [default]
tokens: ["{semantic.radius.lg}", "{semantic.color.fg-muted}", "{component.mix.meta-chip}", "{semantic.font.size.label}"]
a11y:
  role: none (text), or button when clickable
  keyboard: [Enter]
  readingOrder: Icon (decorative), then label.
responsive:
  desktop: Meta chips are 20px tall with 11px text; MUI chips 2rem (small 1.5rem).
  mobile: Same geometry; a clickable chip sits in a 40px row so its target meets P-TOUCH-001.
implementation: [web/src/theme.ts, web/src/SessionList.tsx, web/src/StatusChip.tsx]
review: draft
---
# Chip

## Usage

`meta` is the session-row chip (machine, account): a muted 14% tint of
`text.secondary` (22% in dark). Filled and outlined chips follow the theme's
MuiChip override (rem-scaled height). Status chips pair a tone with a word;
never use the tone alone.

## Do / Don't

- Do keep chip text short (a host, an account, a state word).
- Don't use a status tone for decoration or categories.
- Don't stack more than two meta chips per row; wrap to the next line as the
  session list does.

```html example
<div class="cb-root" style="display: flex; flex-wrap: wrap; gap: var(--cb-space-sm); align-items: center; padding: var(--cb-space-md)">
  <span class="cb-chip cb-chip--meta">hawk</span>
  <span class="cb-chip cb-chip--meta">Service account</span>
  <span class="cb-chip cb-chip--small cb-chip--outlined">main</span>
  <span class="cb-chip cb-chip--small cb-chip--accent">Linked session</span>
  <span class="cb-chip cb-chip--small cb-chip--success"><span class="cb-icon cb-icon--check-circle" aria-hidden="true"></span>Passed</span>
  <span class="cb-chip cb-chip--small cb-chip--warning"><span class="cb-icon cb-icon--warning" aria-hidden="true"></span>Needs you</span>
  <span class="cb-chip cb-chip--small cb-chip--error"><span class="cb-icon cb-icon--error" aria-hidden="true"></span>Failed</span>
</div>
```
