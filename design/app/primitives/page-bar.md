---
id: page-bar
title: Pushed page top bar
status: experimental
since: 0.1.0
platforms: [mobile-web]
anatomy:
  - part: back
  - part: title
  - part: subtitle
  - part: trailing
props:
  trailing: { type: enum, values: [none, overflow], default: overflow }
states: [default]
tokens: ["{semantic.size.target}", "{semantic.color.divider}", "{semantic.color.bg}"]
a11y:
  role: banner of the pushed page; back is a button named after the page it returns to
  keyboard: []
  readingOrder: Back, title, version and badges, overflow.
responsive:
  desktop: Not applicable; Desktop uses the `html-stage` toolbar.
  mobile-web: Safari and the PWA. 52px bar under the system clearance (MobileReviewPage), 44px back chevron inset from the left edge, title and a caption row (version, pack badge), trailing overflow that opens a detent `sheet`. Only back/close and the title live here; frequent controls stay at the bottom.
  native-ios: Not used; the iOS shell shows `html-surface` without a top bar.
implementation: [web/src/mobile/review/MobileReviewPage.tsx, docs/widget-html.md]
review: draft
---
# Pushed page top bar

## Usage

The top bar of a `mobile-page` whose content is a frame that owns the whole
body (the Safari/PWA HTML widget page, docs/widget-html.md section 8.3), where a bottom
back island would cover the document. It holds only the way out, the title
and an overflow; follow-up input stays at the bottom (`followup-bar`).

## Do / Don't

- Do close the page with the back chevron, the left-edge swipe and browser
  back (one history entry, P-NAV-001).
- Don't put frequent actions in the top bar; they belong in thumb reach.
- Don't blur over the frame below.

```html example
<div class="cb-root cb-touch" style="max-width: 390px">
  <header class="cb-page__bar">
    <button type="button" class="cb-icon-button" aria-label="Back to Agent"><span class="cb-icon cb-icon--chevron-left" aria-hidden="true"></span></button>
    <div class="cb-page__bar-title"><span class="cb-page__bar-name">Background task bar</span><span class="cb-page__bar-sub">v3 · 2m ago <span class="cb-chip cb-chip--meta">cowboy.app 0.2.0</span></span></div>
    <button type="button" class="cb-icon-button" aria-label="More"><span class="cb-icon cb-icon--more" aria-hidden="true"></span></button>
  </header>
</div>
```
