---
id: "0006"
title: Review chrome belongs to ux-pack review hosts, not to prototypes
status: accepted
date: 2026-11-30
scope: [design/app/prototypes, src/ux/scenes, ux-review/1]
principles: [P-PROTO-001]
---
# Review chrome belongs to ux-pack review hosts, not to prototypes

## Context

The first html-widget prototype carried its own review harness (surface,
platform and theme switches, highlight-new, a protocol log) inside the
prototype document. Every prototype would repeat it, and Cowboy's HTML stage
must host prototypes through `ux-review/1` (`docs/widget-html.md` §8.5).

## Decision

Prototypes and scenes declare review axes (viewports, themes, states,
actions, panels) in metadata and render only the product. Review chrome is
the host's: `ux-pack preview`, Cowboy's HTML stage, or another
`ux-review/1` host. The html-widget scene declares platform and view states,
the iOS lifecycle actions and the protocol-log panel.

## Rejected options

- A review harness inside each prototype: duplicated per prototype, differs
  between them, and cannot integrate with a host's own controls.

## Consequences

A prototype without a host still renders its default state; hosts own
highlight, panels and versions.
