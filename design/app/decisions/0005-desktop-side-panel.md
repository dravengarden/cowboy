---
id: "0005"
title: The Desktop stage is a side panel with minimum widths and an immersive fallback
status: accepted
date: 2026-11-30
scope: [HtmlStage, StageSplit, DesktopModal, desktop-web, widgets-html-widget]
principles: [P-DENSITY-001]
---
# The Desktop stage is a side panel with minimum widths and an immersive fallback

## Context

On Desktop the person reviews a prototype while reading the conversation and
writing follow-ups. A modal stage hides both; a fourth pane breaks the
three-pane hierarchy of `web/src/desktop/FOCUS.md` (`docs/widget-html.md`
§8.2, §13.3 a).

## Decision

Fullscreen opens the stage as a side panel inside the Conversation pane,
split from the transcript by a splitter. The panel takes its width from the
transcript only: the Prompt column keeps its width. The splitter stops at
320 px of transcript and 360 px of stage; below 680 px of Conversation pane
the panel is not offered and Fullscreen opens **immersive**: the same stage
in `DesktopModal fill`. Immersive is the only placement that covers the
Prompt column, by the person's choice (`f` toggles), and leaving it restores
the panel. Scene `widgets-html-widget`, views Opened and Immersive.

## Rejected options

- A fourth workspace pane: breaks the pane hierarchy and pane collapse.
- Taking width from the Prompt column: follow-up prompts lose their space.
- Immersive by default: hides the transcript the review is about.

## Consequences

The split ratio is a per-device layout preference. While the work pane shows
Review the stage is hidden and its document stops (decision 0003).
