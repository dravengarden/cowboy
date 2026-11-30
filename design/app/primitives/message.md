---
id: message
title: Message bubble
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: body
  - part: actions
    presentIn: [desktop-web]
props:
  role: { type: enum, values: [user, assistant], default: assistant }
  failed: { type: boolean, default: false }
states: [default, sending, failed]
tokens: ["{semantic.radius.bubble}", "{semantic.radius.bubble-tail}", "{component.message.user-bg}", "{component.message.user-fg}", "{semantic.shadow.card}", "{semantic.font.line-height.reading}"]
a11y:
  role: article
  keyboard: [j, k, y]
  readingOrder: Speaker (implicit by alignment and the row's aria-label), then rendered Markdown.
responsive:
  desktop: User bubbles hug their text at the right (10px padding); assistant replies stretch across the column (0.7em padding). Body text is body1 with 1.6 line height.
  mobile: Same shapes; user padding 8px and the touch type scale. Long user prompts clamp with a fade.
implementation: [web/src/messageBubble.ts, web/src/TranscriptItems.tsx, web/src/MarkdownImpl.tsx]
review: draft
---
# Message bubble

## Usage

User sends are accent bubbles (light) or velvet glass with an accent hairline
(dark), with the small corner bottom-right. Assistant replies are paper cards
with the small corner bottom-left, rendering Markdown (headings 1.2em/600,
inline `cb-code`, accent list markers, code blocks).

## Do / Don't

- Do keep assistant replies full width; they are reading surface.
- Don't add avatars or speaker labels; alignment and shape carry the role.
- Don't paint the dark user bubble with the solid pastel accent.

```html example
<div class="cb-root cb-transcript" style="max-width: 680px">
  <div class="cb-transcript__item"><div class="cb-message cb-message--user">Add a design pack and check it against the real UI.</div></div>
  <div class="cb-transcript__item"><div class="cb-message cb-message--assistant"><h2>Result</h2><p>The pack now mirrors <strong>theme.ts</strong>. Run <code class="cb-code">just design-check</code> before committing.</p><ul><li>tokens follow the default style</li><li>kit classes cite their sources</li></ul></div></div>
</div>
```
