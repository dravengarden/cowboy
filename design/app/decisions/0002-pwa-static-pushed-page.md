---
id: "0002"
title: Safari and the PWA open the static render on a pushed page
status: accepted
date: 2026-11-30
scope: [html_app, mobile-web, MobileHtmlPage, widgets-html-widget]
principles: [P-MOBILE-003, P-NAV-001]
---
# Safari and the PWA open the static render on a pushed page

## Context

Mobile Safari and the installed PWA cannot run an agent's document with
scripts under Cowboy's isolation rules (`docs/widget-html.md` §2, §3.3).
The owner's rule for these clients is "just work as far as possible"
(§13.2 item 3).

## Decision

These clients show the §3.3 static render (`sandbox=""`, scripts removed
and counted) on a simple page pushed over the Agent page with a history
entry: a 52 px top bar (back, title, `v<n>`, pack badge, ⋯ overflow sheet
with versions, frame theme, reload, source, Open on Desktop), the static
notice, the frame, and a collapsible follow-up bar whose height counts into
the guest's bottom inset (§13.3 e). The back button, Safari's edge swipe
and Android back close it. The row offers **Open** and the line
"Interactive version runs in the Cowboy app or in Chrome on a Mac" with
Open on Desktop. Scene `widgets-html-widget`, platform Safari/PWA.

## Rejected options

- The widget inspector's cover sheet: a screen-filling sheet is banned on
  Mobile (P-MOBILE-003).
- Running scripts in an opaque frame inside the PWA: the isolation the
  Desktop path relies on is not admitted on these engines.
- Viewport presets, annotate or the Fullscreen API on this path: they add
  controls the static render cannot use.

## Consequences

A small `MobilePushedPage` is extracted from the Review page chrome before
implementation (§12 step 6). The static path re-renders server-side on a
theme change (§13.3 b).
