---
id: "0003"
title: Hidden or backgrounded HTML documents are not kept alive
status: accepted
date: 2026-11-30
scope: [html_app, NativeHtmlSurface, HtmlStage, widgets-html-widget]
principles: [P-PERF-001]
---
# Hidden or backgrounded HTML documents are not kept alive

## Context

An agent's document can run timers and animations indefinitely. Keeping it
alive while hidden costs battery and memory on phones and keeps an untrusted
document running out of view (`docs/widget-html.md` §10, §13.2 item 2).

## Decision

When the surface is hidden or the app is backgrounded, Cowboy snapshots and
destroys the document. On return it re-boots the same version and shows
"The prototype's state was reset". A crashed web content process waits for
Reload; nothing restarts it automatically. The scene's iOS actions
"Background → return" and "Crash WebContent" show both states.

## Rejected options

- Keep-alive with a suspended timer budget: still holds the process and
  memory, and the budget is engine-specific.
- Automatic restart after a crash: a crash loop would burn battery without
  the person seeing why.

## Consequences

Guests that need durable state persist it themselves through the agent; a
move between placements may also restart the document (§8.1).
