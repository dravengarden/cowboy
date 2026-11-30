---
id: "0007"
title: Prototypes are scenes of the real web components
status: accepted
date: 2026-11-30
scope: [design/app/kit, design/foundation/kit, src/ux/scenes, src/ux/drafts]
principles: [P-PROTO-002, P-TOKEN-001]
---
# Prototypes are scenes of the real web components

## Context

The 0.2 packs mirror Cowboy's look in a CSS kit (`design/*/kit`) for HTML
prototypes. The kit drifts from the MUI theme and the real components, and
what reviewers accept is not what engineers ship. ux-pack 0.3 adds scenes:
real components, typed fixtures, fake services and drafts.

## Decision

New prototypes are scenes under `web/src/ux/scenes` that import real
components from `cowboy-web/components` and services from
`cowboy-web/services`, use the real theme (`CowboyThemeProvider`), and put
new UI in `web/src/ux/drafts` marked `data-ux-new`. Components a scene needs
are split into Views first (`design/app/audits/0001-html-widget.md`). The CSS
kit and the primitives' HTML snippets are deprecated.

2026-11-30: the owner accepted the html-widget scene (`widgets-html-widget`,
revision 3) with committed visual baselines, and the HTML prototype
`design/app/prototypes/html-widget` was removed. The kit now remains only for
the primitives' and patterns' HTML snippets, until a later kit retirement.

## Rejected options

- A look-alike CSS kit for prototypes: drifts from the components and the
  theme, and doubles every visual change.
- Storybook: a large dependency for what ux-scene does with the app's own
  TypeScript program and Bun.

## Consequences

Components gain `@ux-role` tags and an entrypoint export when a scene needs
them; the manifest in `design/app/components` is regenerated with them.
Drafts use MUI with the real theme because Cowboy has no wrapper layer over
MUI (`web/AGENTS.md`: prefer MUI's native components).
