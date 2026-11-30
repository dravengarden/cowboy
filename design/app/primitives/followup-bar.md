---
id: followup-bar
title: Follow-up bar
status: experimental
since: 0.1.0
platforms: [mobile-web]
anatomy:
  - part: pill
    presentIn: [collapsed=true]
  - part: editor
    presentIn: [collapsed=false]
  - part: send
    presentIn: [collapsed=false]
props:
  collapsed: { type: boolean, default: true }
states: [collapsed, expanded, sending]
tokens: ["{semantic.size.target}", "{semantic.size.island}", "{semantic.color.divider}"]
a11y:
  role: form "Follow up" with a textbox and a Send button
  keyboard: [Enter]
  readingOrder: Pill; when expanded, editor then Send and collapse.
responsive:
  desktop: Not applicable; the Prompt pane stays usable beside the stage.
  mobile: Safari and the PWA (in the iOS shell the follow-up field lives in the `html-surface` controls sheet). Collapsed, a floating island pill bottom-right lifted by the home indicator inset. Expanded, a single-line composer card docked at the bottom on the canvas (keyboard-safe bottom bar). Its send is an ordinary prompt from the person and never carries frame content. While it overlaps the document its height counts into hostContext.safeAreaInsets.bottom.
implementation: [web/src/mobile/MobileComposer.tsx, docs/widget-html.md]
review: draft
---
# Follow-up bar

## Usage

Lets the person ask the agent about what they are reviewing without leaving
a pushed page (docs/widget-html.md section 8.3). The expanded state reuses
the Mobile `composer` card; the collapsed state is a `floating-island`.

## Do / Don't

- Do keep Send the only accent action, enabled only with text.
- Do show the spinner while the prompt is delivered, then collapse.
- Don't attach anything from the frame to this send.

```html example
<div class="cb-root cb-touch" style="position: relative; height: 160px; max-width: 390px">
  <div class="cb-followup">
    <div class="cb-composer__card"><div class="cb-composer__editor-row"><div class="cb-composer__editor" contenteditable="true" role="textbox" aria-label="Follow up" data-placeholder="Ask about this prototype…" style="flex: 1; padding: 10px 4px 10px 14px"></div><button type="button" class="cb-icon-button" aria-label="Send" disabled><span class="cb-icon cb-icon--send" aria-hidden="true"></span></button></div></div>
  </div>
</div>
```
