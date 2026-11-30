---
id: task-bar
title: Background task bar
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: counts
  - part: lead
  - part: keycap
    presentIn: [desktop-web]
  - part: chevron
props:
  working: { type: number, default: 0 }
  needsYou: { type: number, default: 0 }
  failed: { type: number, default: 0 }
  lead: { type: string }
states: [hidden, visible, hover, focus-visible]
tokens: ["{semantic.size.row-dense}", "{semantic.color.warning}", "{semantic.color.error}", "{semantic.font.size.caption}"]
a11y:
  role: button (aria-haspopup dialog)
  keyboard: [Enter, Space, "Space G"]
  readingOrder: aria-label "Background tasks - 2 working, 1 needs you. Open the list".
responsive:
  desktop: 28px caption line with a divider under it, top of the composer stack.
  mobile: 44px row without the divider, radius 8.
implementation: [web/src/BackgroundTasksBar.tsx, web/src/backgroundTasks.ts, web/src/BackgroundTasksInspector.tsx]
review: draft
---
# Background task bar

## Usage

One line summarising background tasks (`◐ 2 working · ⚠ 1 needs you · ✕ 1
failed — Review: auth fallback 1m40s ›`). Hidden when nothing is active.
Actionable states sort first so they survive truncation.

## Do / Don't

- Do keep it one line; the inspector holds the list.
- Don't color "working" with the accent; it is muted text.

```html example
<div class="cb-root cb-surface" style="max-width: 440px">
  <button type="button" class="cb-task-bar" aria-haspopup="dialog" aria-label="Background tasks: 1 needs you, 2 working. Open the list"><span class="cb-task-bar__parts"><span class="cb-task-bar__part cb-task-bar__part--needs">⚠ 1 needs you</span><span class="cb-task-bar__part">· ◐ 2 working</span></span><span class="cb-task-bar__lead">— Review: auth fallback 1m40s</span><span class="cb-keycap" aria-hidden="true">␣G</span><span class="cb-icon cb-icon--chevron-right" aria-hidden="true"></span></button>
</div>
```
