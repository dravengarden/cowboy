---
id: segmented-tabs
title: Segmented tabs
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: tab
  - part: keycap
    presentIn: [desktop-web]
props:
  variant: { type: enum, values: [plain, contained], default: plain }
states: [default, hover, focus-visible, selected]
tokens: ["{component.mix.segmented}", "{semantic.radius.sm}", "{semantic.font.size.control}", "{semantic.color.selected}"]
a11y:
  role: tablist / tab
  keyboard: [ArrowLeft, ArrowRight, Enter]
  readingOrder: Tabs left to right; selection announced by aria-selected.
responsive:
  desktop: 24px tabs, radius 6, 12px labels; selected gets an 11% accent tint (18% dark) and weight 650. Contained groups (History / Explore) use action.selected.
  mobile: Pills with a 40px floor and 0.875rem labels (SegmentedTabs.tsx).
implementation: [web/src/SegmentedTabs.tsx, web/src/desktop/DesktopConversationControls.tsx]
review: draft
---
# Segmented tabs

## Usage

Switch between sibling views of one pane (Conversation / Review, History /
Explore). For whole-product navigation on Mobile use the pager and navbar.

## Do / Don't

- Do keep two to four short labels.
- Don't fill the selected tab with the solid accent.

```html example
<div class="cb-root" style="display: flex; gap: var(--cb-space-lg); align-items: center; padding: var(--cb-space-md)">
  <div class="cb-tabs" role="tablist" aria-label="Pane">
    <button type="button" class="cb-tab" role="tab" aria-selected="true">Conversation <span class="cb-keycap" aria-hidden="true">␣C</span></button>
    <button type="button" class="cb-tab" role="tab" aria-selected="false">Review <span class="cb-keycap" aria-hidden="true">␣V</span></button>
  </div>
  <div class="cb-tabs cb-tabs--contained" role="tablist" aria-label="Mode">
    <button type="button" class="cb-tab" role="tab" aria-selected="true">History</button>
    <button type="button" class="cb-tab" role="tab" aria-selected="false">Explore</button>
  </div>
</div>
```
