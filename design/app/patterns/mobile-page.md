---
id: mobile-page
title: Mobile pushed page
status: stable
since: 0.1.0
platforms: [mobile-web, native-ios]
uses: [floating-island, icon-button, list-row, card, page-bar, followup-bar, html-stage]
tokens: ["{semantic.color.bg}", "{semantic.size.island}"]
responsive:
  desktop: Not applicable; the same content is a pane, a side stage or a fill modal on Desktop.
  mobile: Full-screen page pushed over the Agent page (MobileReviewPage, tool details, widget fullscreen). Content scrolls under the status bar; the footer floats a back island on the left with the title centered over a theme gradient. The platform back gesture pops it (P-NAV-001).
review: draft
---
# Mobile pushed page

## Usage

Anything that needs the whole screen on a phone: Review, a tool's details, a
widget's fullscreen stage, Settings details. It is a page with history, not
a sheet (P-MOBILE-003).

## Flow

1. Opening pushes a history entry and slides the page in (transform only).
2. The reader keeps its own scroll; the Agent page below keeps its position.
3. Back (island, swipe-back or browser back) pops to the Agent page.

Frame variant (experimental, docs/widget-html.md section 8.3, Safari and the
PWA only; the iOS shell uses `html-surface`): when the body
is a document that owns the whole page (the HTML widget), the way out moves
to a `page-bar` on top so it never covers the document, the body is a
`cb-page__stage` and follow-up input is the `followup-bar` at the bottom.
The page slides in with `cb-page--pushed` (transform only).

```html example
<div class="cb-root cb-touch" style="height: 560px; max-width: 390px; border: 1px solid var(--cb-color-divider)">
  <div class="cb-page">
    <div class="cb-page__body">
      <section class="cb-card" aria-label="Changes"><div class="cb-card__header"><h2 class="cb-card__title">3 files changed</h2><span class="cb-muted cb-caption">+42 −7</span></div>
        <div class="cb-list" role="list"><button type="button" class="cb-list-row" role="listitem"><span class="cb-icon cb-icon--sm cb-icon--code" aria-hidden="true"></span><span class="cb-list-row__text">web/src/theme.ts</span><span class="cb-list-row__trailing">+12</span></button><button type="button" class="cb-list-row" role="listitem"><span class="cb-icon cb-icon--sm cb-icon--code" aria-hidden="true"></span><span class="cb-list-row__text">design/foundation/kit/00-base.css</span><span class="cb-list-row__trailing">+30</span></button></div>
      </section>
    </div>
    <div class="cb-page__footer"><div class="cb-island" role="toolbar" aria-label="Navigation"><button type="button" class="cb-icon-button" aria-label="Back to Agent"><span class="cb-icon cb-icon--arrow-back" aria-hidden="true"></span></button></div><span class="cb-page__title">Review</span></div>
  </div>
</div>
```
