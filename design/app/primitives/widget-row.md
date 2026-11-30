---
id: widget-row
title: Widget notice row
status: experimental
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: icon
  - part: title
  - part: summary
  - part: meta
  - part: poster
    presentIn: [kind=html]
  - part: frame
    presentIn: [kind=html]
  - part: actions
    presentIn: [kind=html]
props:
  kind: { type: enum, values: [plain, widget, html], default: widget }
  closed: { type: boolean, default: false }
states: [default, running, closed, live, in-stage, static, unsupported]
tokens: ["{semantic.radius.md}", "{semantic.radius.sm}", "{semantic.color.divider}", "{semantic.color.surface}"]
a11y:
  role: region (labelled by the title)
  keyboard: [Enter, f]
  readingOrder: Title, summary, handle and age, poster (alt text), actions.
responsive:
  desktop: Outlined paper card (12x10 padding, radius 10). HTML widgets show a 16:10 poster with Run and Fullscreen; Run replaces the poster with the live frame (`cb-widget__frame`, clamped height, no inner scroll, fade plus Expand when clamped); Fullscreen opens the side stage or the fill modal and the row returns to the poster with "Showing in panel". Static clients show Open plus the info line.
  mobile: Same card at touch size; Fullscreen pushes a full page (`page-bar` on top). The iOS app runs only in its native page, so the row has no Run.
implementation: [web/src/NoticeRow.tsx, web/src/widgets/WidgetView.tsx, docs/widget-html.md]
review: draft
---
# Widget notice row

## Usage

A published widget in the transcript (`notice` item with a widget). The plain
form is the `alert` primitive's status line. The `html` form is the poster
card proposed in docs/widget-html.md section 8.1 for agent-written HTML
prototypes: title, `v<n>` with age, an optional pack badge, a 16:10 poster
and Run / Fullscreen. It is experimental until that design ships.

## Do / Don't

- Do show the pack badge (`cowboy.app 0.2.0`) when the document was built
  against a pack.
- Don't run the document inline without the user pressing Run.
- Don't keep two live frames: opening the stage moves the frame out of the row.

```html example
<div class="cb-root cb-transcript" style="max-width: 680px">
  <div class="cb-transcript__item">
    <section class="cb-widget cb-widget--html" aria-labelledby="w-t">
      <div class="cb-widget__layout">
        <div class="cb-widget__poster" role="img" aria-label="Prototype poster"><span class="cb-icon cb-icon--widgets" aria-hidden="true"></span></div>
        <div class="cb-widget__side">
          <div class="cb-widget__header"><span class="cb-icon cb-icon--widgets" aria-hidden="true"></span><div class="cb-widget__heading"><span class="cb-widget__title" id="w-t">Background task bar redesign</span><span class="cb-widget__summary">Interactive prototype · v3 · 2m ago</span></div><div class="cb-widget__meta"><span class="cb-chip cb-chip--meta">cowboy.app 0.2.0</span><span class="cb-widget__handle">#w7</span></div></div>
          <span class="cb-widget__facts">Phone 390 · 18 KB · 3 versions</span>
          <div class="cb-widget__actions"><button type="button" class="cb-button cb-button--outlined"><span class="cb-icon cb-icon--sm cb-icon--play-arrow" aria-hidden="true"></span>Run</button><button type="button" class="cb-button cb-button--outlined"><span class="cb-icon cb-icon--sm cb-icon--open-in-full" aria-hidden="true"></span>Fullscreen</button></div>
        </div>
      </div>
    </section>
  </div>
</div>
```
