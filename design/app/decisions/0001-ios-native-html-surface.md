---
id: "0001"
title: The iOS app shows HTML widgets on a native surface with a floating handle
status: accepted
date: 2026-11-30
scope: [html_app, native-ios, NativeHtmlSurface, widgets-html-widget]
principles: [P-MOBILE-002, P-MOBILE-003, P-PARITY-001]
---
# The iOS app shows HTML widgets on a native surface with a floating handle

## Context

Agents publish interactive HTML prototypes (`html_app`,
`docs/widget-html.md`). On iOS the main Web view cannot run an untrusted
document with scripts safely, and a screen-filling Web sheet is banned on
Mobile (P-MOBILE-003). The owner reviewed the html-widget prototype
(the former `design/app/prototypes/html-widget`, revision 2, since
replaced by scene `widgets-html-widget`) and decided the second
round of `docs/widget-html.md` §13.2 item 1.

## Decision

The iOS app opens the document in `CowboyHtmlSurfaceController`: a
full-bleed Lockdown web view under a visible status bar with **no top bar**.
The only Cowboy chrome is a floating handle: pass-through hit testing, drag
with velocity-projected edge docking, idle shrink after 1.8 s with a 4 pt
inset. Tap opens a native controls sheet (medium/large detents, grabber:
title, versions, frame theme, reload, source, Open on Desktop, follow-up
input, Close); long-press opens a compact menu (Close, Reload, Theme). A
left-edge pan closes; there is no pull-down dismiss. Guest sends are
confirmed natively and rate-limited. The row on iOS shows the poster and
**Fullscreen** only, no inline Run (§13.3 d). The scene
`widgets-html-widget` (platform iOS, view Opened) shows it.

## Rejected options

- A Web sheet or pushed Web page hosting the guest inside the main Web view:
  the main view must not run untrusted scripts (I2), and a cover sheet is
  banned on Mobile.
- A native top bar like Safari View Controller: it costs reading height and
  duplicates the controls the handle already reaches.
- Inline Run in the iOS transcript: a second live Lockdown view per row.

## Consequences

The native↔web bridge is versioned (`cowboyHtmlSurface`, `v: 1`, §9.3) and
admission adds the bridge-isolation, gesture and flood checks (§11.3). Review
axes on iOS become rows of the controls sheet (§8.5).
