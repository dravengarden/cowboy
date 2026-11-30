---
id: transcript
title: Transcript
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
uses: [message, thought-row, tool-row, widget-row, alert]
tokens: ["{semantic.font.line-height.reading}", "{semantic.color.bg}"]
responsive:
  desktop: Conversation pane column on the canvas (20px top, 8px sides), rows spaced 10px; j/k move between items, Enter opens the inspector.
  mobile: Full-width column above the composer with the theme-colored top edge; newest content at the bottom with auto-scroll.
review: draft
---
# Transcript

## Usage

The conversation of one session: user and assistant messages, reasoning,
tool calls, notices and widgets in time order on the canvas. It is the main
reading surface on both products.

## Flow

1. The user's send appears immediately as a user bubble (optimistic).
2. While the agent works, thought rows stream (sheen) and tool rows appear
   running (accent tint, spinner), then settle to neutral paper with a green
   or red status glyph.
3. The assistant reply streams into a paper card as Markdown.
4. Activating a tool row opens the tool inspector (Desktop dialog/panel,
   Mobile reader); a widget row's Fullscreen opens the stage or page.
5. Lifecycle notices (compacted, cleared, permission requested) are caption
   status lines, not cards.

```html example
<div class="cb-root cb-transcript" style="max-width: 700px">
  <div class="cb-transcript__item"><div class="cb-message cb-message--user">Next: step 1, keep the diff small.</div></div>
  <div class="cb-transcript__item"><div class="cb-thought"><span class="cb-icon cb-icon--lightbulb" aria-hidden="true"></span><span class="cb-thought__text">Reading the theme and app-shell components first.</span></div></div>
  <div class="cb-transcript__item"><div class="cb-tool"><button type="button" class="cb-tool__header" aria-label="rg -n createTheme web/src · Completed"><span class="cb-icon cb-tool__icon cb-icon--terminal" aria-hidden="true"></span><span class="cb-tool__title"><span class="cb-tool__bin">rg</span> -n createTheme web/src</span><span class="cb-icon cb-tool__status cb-icon--check-circle" aria-hidden="true"></span><span class="cb-icon cb-tool__chevron cb-icon--chevron-right" aria-hidden="true"></span></button></div></div>
  <div class="cb-transcript__item"><div class="cb-tool"><button type="button" class="cb-tool__header" aria-label="Editing files · Completed"><span class="cb-icon cb-tool__icon cb-icon--code" aria-hidden="true"></span><span class="cb-tool__title">Editing files</span><span class="cb-icon cb-tool__status cb-icon--check-circle" aria-hidden="true"></span><span class="cb-icon cb-tool__chevron cb-icon--chevron-right" aria-hidden="true"></span></button></div></div>
  <div class="cb-transcript__item"><div class="cb-message cb-message--assistant"><h2>Result 1</h2><p>The pack now mirrors <strong>theme.ts</strong>. Run <code class="cb-code">just design-check</code> before committing.</p><ul><li>tokens follow the default style</li><li>kit classes cite their sources</li></ul></div></div>
  <div class="cb-transcript__item"><div class="cb-status-line" role="status"><span class="cb-icon cb-icon--info" aria-hidden="true"></span><span><span class="cb-status-line__title">Context compacted</span> · 62k tokens summarized</span></div></div>
</div>
```
