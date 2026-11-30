---
name: Cowboy workbench
description: Agent workbench patterns for Cowboy Desktop and Mobile, built on cowboy.foundation.
version: 0.2.0
---
# Cowboy workbench

## Overview

`cowboy.app` extends `cowboy.foundation` with the surfaces a Cowboy user
works in all day: the transcript, the composer, the Sessions list, the
background-task bar, the Desktop pane workbench and the Mobile Agent and
pushed pages. Tokens and the base kit are inherited; read
`design/foundation/DESIGN.md` first for colors, type, shapes and the host
variable mapping.

Desktop and Mobile are separate products sharing data and machinery
(`web/AGENTS.md`). Desktop is keyboard-first and dense; Mobile is touch-first
with frequent control at the bottom. A prototype targets one of the two
layouts (`desktop-workbench` or `mobile-agent-page`) and is checked in both
modes.

## Layout

- Desktop: `desktop-workbench`. Sidebar `semantic.size.sidebar`, tab strip and
  pane headers `semantic.size.pane-header`, Prompt pane on paper, work pane on
  the canvas, status line at the bottom. Pane sizes follow the pane's real
  space, never a mobile breakpoint.
- Mobile: `mobile-agent-page` for the Agent product and `mobile-page` for
  anything full screen. Content above, composer and navbar below, safe areas
  floored, nothing on the gesture edges.
- Transcript rows are spaced 10px (5px padding per item) inside an 8px side
  gutter.

## Components

Primitives (in addition to every foundation primitive): `message`,
`thought-row`, `tool-row`, `widget-row`, `composer`, `composer-image`,
`task-bar`, `session-row`, `tab-strip`, `status-bar`, `mobile-navbar`,
`html-stage`, `html-surface`, `page-bar`, `followup-bar` (the last four
experimental, for HTML widgets).

Patterns: `transcript`, `desktop-workbench`, `mobile-agent-page`,
`mobile-page`.

The composer is a CodeMirror 6 live-preview editor. In prototypes use the
`contenteditable` `.cb-composer__editor` with inline `composer-image` tokens;
do not substitute a native textarea or an iOS-style input bar.

## Platforms

- **desktop-web**: `desktop-workbench` frame; every command visible with its
  leader `keycap`; Vim motions in the sidebar and transcript; tool and widget
  details open in the work pane, a side stage or a `dialog`; the Prompt pane
  owns the composer.
- **mobile-web**: `mobile-agent-page` with `cb-touch` on the root; the
  composer card and `mobile-navbar` at the bottom; Sessions as a rail from the
  navbar; Review, tool details and widget fullscreen as `mobile-page`;
  confirmations as the inset `sheet`.
- **native-ios**: identical web layout inside the iOS shell. The keyboard
  resizes the web view; composer caret, IME and paste behavior can only be
  verified on the Simulator or a device (`web/src/mdlive/PITFALLS.md`), so a
  prototype that changes composer interaction must say so in its plan.
  The one native surface is the HTML widget's `html-surface`: no top bar, a
  floating handle and native sheets.

## Do's and Don'ts

- Do start every prototype from `desktop-workbench` or `mobile-agent-page` so
  new elements are judged in the real frame, and mark new elements with
  `data-ux-new`.
- Do keep Send the only accent-filled action in the composer.
- Do show tool status with the fixed status slot, not row color.
- Don't put a title bar at the top of Mobile screens. The one exception is a
  pushed page whose body is a frame (`page-bar`): it holds only back/close,
  the title and an overflow.
- Don't open full-screen content as a sheet on Mobile.
- Don't invent transcript row styles; extend `message`, `tool-row` or
  `widget-row` in this pack instead (P-SYSTEM-001).
