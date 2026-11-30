---
id: floating-island
title: Floating action island
status: stable
since: 0.1.0
platforms: [mobile-web, native-ios]
anatomy:
  - part: action
props:
  actions: { type: slot }
states: [default, pressed]
tokens: ["{semantic.size.island}", "{semantic.size.target-island}", "{semantic.radius.full}", "{semantic.shadow.card}"]
a11y:
  role: toolbar
  keyboard: [Tab, Enter]
  readingOrder: Actions left to right (Back first, for left-handed reach).
responsive:
  desktop: Not used; Desktop sheets are modals with visible header actions.
  mobile: 56px pill floating above the bottom safe area with 46px targets and 1.5rem glyphs; Back and Close sit on the left, the section title centers across the footer.
implementation: [components/app-shell/bottom-sheet.tsx, components/app-shell/sheet-context-dock.tsx, web/src/MobileSettingsNavigation.tsx]
review: draft
---
# Floating action island

## Usage

`FloatingActionIsland` / `MobileSheetActionGroup`: the bottom navigation of
Mobile readers, Settings details and Sessions. It replaces a top bar on
Mobile. Keep it inset from the screen edges (P-MOBILE-002).

## Do / Don't

- Do put Back on the left.
- Don't override individual action colors or sizes.
- Don't wrap the title and the actions in one large capsule.

```html example
<div class="cb-root cb-touch" style="display: flex; align-items: center; gap: var(--cb-space-md); padding: var(--cb-space-lg)">
  <div class="cb-island" role="toolbar" aria-label="Navigation">
    <button type="button" class="cb-icon-button" aria-label="Back"><span class="cb-icon cb-icon--arrow-back" aria-hidden="true"></span></button>
    <button type="button" class="cb-icon-button" aria-label="Close"><span class="cb-icon cb-icon--close" aria-hidden="true"></span></button>
  </div>
  <span style="flex: 1; text-align: center; font-weight: var(--cb-font-weight-semibold)">Appearance</span>
</div>
```
