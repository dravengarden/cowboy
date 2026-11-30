---
id: "0004"
title: Cowboy implements its own floating handle and shares no code with Cardea
status: accepted
date: 2026-11-30
scope: [CowboyHtmlHandleView, NativeHtmlSurface, native-ios]
---
# Cowboy implements its own floating handle and shares no code with Cardea

## Context

Cardea's `NativeEdgeHandleOverlayView` already implements a pass-through,
dockable glass handle. Copying or vendoring it would couple two products'
release cycles and licensing (`docs/widget-html.md` §8.4).

## Decision

`CowboyHtmlHandleView` is Cowboy's own implementation. Cardea's view is the
behavioural reference only (hit testing, velocity projection, idle shrink,
material). Cowboy neither copies Cardea source nor shares code with it; if
reuse is ever wanted, Cowboy consumes an SDK or library that Cardea
publishes, never a shared or vendored copy. Cowboy keeps a 4 pt idle inset
where Cardea uses 1 pt (P-MOBILE-002) and the widget glyph instead of
Cardea's star.

## Rejected options

- Vendoring Cardea's overlay view: two copies drift, and fixes do not flow.
- A shared in-repository package between Cardea and Cowboy: couples their
  release and review boundaries.

## Consequences

The handle needs its own gesture conformance on the simulator and a device
(§11.3).
