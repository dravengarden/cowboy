---
id: thought-row
title: Thought row
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: icon
  - part: text
props:
  streaming: { type: boolean, default: false }
states: [settled, streaming]
tokens: ["{semantic.color.thought}", "{semantic.color.thought-surface}", "{semantic.radius.sm}", "{semantic.motion.sweep}"]
a11y:
  role: button (opens the full reasoning)
  keyboard: [Enter]
  readingOrder: Lightbulb (decorative), then the clamped reasoning text.
responsive:
  desktop: Compact blue-tinted row, three-line clamp, 0.84em muted text.
  mobile: Same; tap opens the reasoning reader.
implementation: [web/src/thoughtSurface.ts, web/src/TranscriptItems.tsx]
review: draft
---
# Thought row

## Usage

Agent reasoning between messages. A settled row is a quiet blue tint; a
streaming row adds a sheen sweep (motion only, reduced-motion safe).

## Do / Don't

- Do keep it clamped; the full text opens in the reader.
- Don't style reasoning like an assistant reply.

```html example
<div class="cb-root cb-transcript" style="max-width: 680px">
  <div class="cb-transcript__item"><div class="cb-thought" role="button" tabindex="0"><span class="cb-icon cb-icon--lightbulb" aria-hidden="true"></span><span class="cb-thought__text">Reading the theme and app-shell components first.</span></div></div>
</div>
```
