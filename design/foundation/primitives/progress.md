---
id: progress
title: Progress and loading
status: stable
since: 0.1.0
platforms: [desktop-web, mobile-web, native-ios]
anatomy:
  - part: indicator
props:
  variant: { type: enum, values: [spinner, bar, skeleton], default: spinner }
  value: { type: number }
states: [indeterminate, determinate]
tokens: ["{semantic.color.accent}", "{semantic.motion.sweep}"]
a11y:
  role: progressbar (img with label for the spinner)
  keyboard: []
  readingOrder: Label states what is loading.
responsive:
  desktop: 16px spinners inline with titles; 4px bars for usage and uploads.
  mobile: Same; boot shows the cache-first skeleton, never a blocking spinner.
implementation: [web/src/loadingProgress.ts, web/src/BootSkeleton.tsx]
review: draft
---
# Progress and loading

## Usage

Spinners mark busy sessions and pending network actions; bars show measured
progress; skeletons only appear while the cached boot snapshot paints.

## Do / Don't

- Do keep the surrounding layout stable while loading.
- Don't block the whole screen with a spinner (boot is cache-first).

```html example
<div class="cb-root" style="display: grid; gap: var(--cb-space-md); padding: var(--cb-space-md); max-width: 320px">
  <span style="display: flex; gap: var(--cb-space-sm); align-items: center"><span class="cb-spinner" role="img" aria-label="Loading"></span><span class="cb-text-sm">Preparing conversation</span></span>
  <div class="cb-progress" role="progressbar" aria-valuenow="30" aria-valuemin="0" aria-valuemax="100" aria-label="Context used" style="--cb-k-value: 30%"><div class="cb-progress__bar"></div></div>
  <div class="cb-skeleton" style="height: 44px" aria-hidden="true"></div>
</div>
```
