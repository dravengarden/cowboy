---
name: Cowboy foundation
description: Tokens and MUI-level primitives that reproduce the real Cowboy web app in its default appearance style.
version: 0.2.0
---
# Cowboy foundation

## Overview

Cowboy is a workbench for driving coding agents from anywhere: a dense,
keyboard-first Desktop product and a touch-first Mobile product (browser,
installed PWA and the iOS shell, which loads the same web app). This pack is
the foundation layer: tokens and MUI-level primitives that reproduce what
`web/src/theme.ts`, `web/src/appearanceThemes.ts` and
`components/app-shell` actually render. Workbench patterns (transcript,
composer, sessions, panes) live in `cowboy.app`, which extends this pack.

The look is calm and neutral: a near-white (or near-black) canvas, paper
cards with soft shadows, one accent from the user's chosen appearance style,
and MUI's status palette. Prototypes must be built from this pack's `dist/`
and the primitive snippets, never from look-alike CSS (P-PROTO-002).

Tokens bind to MCP Apps host variables (`hostVar`). When Cowboy injects its
live theme into a widget frame, a prototype follows the user's appearance
style and mode; without a host it renders the default style (curlseal-026
"Lilac Flow"). The host is expected to map its palette like this:

| Host variable | Cowboy theme value | Token |
|---|---|---|
| `--color-background-primary` | `palette.background.default` | `semantic.color.bg` |
| `--color-background-secondary` | `palette.background.paper` | `semantic.color.surface` |
| `--color-text-primary` | `palette.text.primary` | `semantic.color.fg` |
| `--color-text-secondary` | `palette.text.secondary` | `semantic.color.fg-muted` |
| `--color-text-disabled` | `palette.text.disabled` | `semantic.color.fg-disabled` |
| `--color-border-primary` | `palette.divider` | `semantic.color.divider` |
| `--ux-color-accent` (meta-ux-design extension) | `palette.primary.main` | `semantic.color.accent` |
| `--ux-color-on-accent` (meta-ux-design extension) | `palette.primary.contrastText` | `semantic.color.on-accent` |
| `--color-text-danger` / `-warning` / `-success` / `-info` | `palette.<status>.main` | `semantic.color.error` / `warning` / `success` / `info` |
| `--font-sans`, `--font-mono` | theme font stacks | `semantic.font.sans`, `semantic.font.mono` |
| `--border-radius-md` | `shape.borderRadius` (10px) | `semantic.radius.md` |

MCP Apps has no accent key, so the accent binds to the meta-ux-design
extension host variables; hosts that do not send them leave the Cowboy lilac.
Accent tints in the kit (`color-mix` over `--cb-color-accent`) are derived,
so they follow an injected `--ux-color-accent` too.

## Colors

- Surfaces: `semantic.color.bg` (canvas: page, sidebar, transcript column,
  navbar and the iOS status bar) and `semantic.color.surface` (paper: cards,
  messages, tool rows, the Desktop composer pane, menus). Curated appearance
  styles never change surfaces, text or status colors; they change only
  `semantic.color.accent` and `semantic.color.accent-secondary`.
- Text: `semantic.color.fg` and `semantic.color.fg-muted`, both at least
  4.5:1 on canvas and paper in both modes (declared contrast pairs).
- Interaction: `semantic.color.hover`, `semantic.color.selected`,
  `semantic.color.focus` are MUI's action alphas. Selection on rows and tabs is
  an accent tint (`component.mix.selected`, `component.mix.segmented`) with
  full-strength text.
- Accent: `semantic.color.accent` is `primary.main`, made readable (4.6:1) on
  the control surface by `appearanceThemes.ts readable()`. It marks actions,
  links, selection and focus, never whole bars.
- Status: MUI's unmodified status palette (`semantic.color.error`,
  `warning`, `success`, `info`). Light `warning` (3.1:1) and `info` (3.9:1)
  pass only the 3:1 bar: use them for icons and short bold labels.
- Thought rows tint toward `semantic.color.thought` (THOUGHT_BLUE).
- Dark mode: canvas `#101014`, paper mixed 5.5% toward white, lighter accent
  with dark ink on it, MUI dark status colors.

## Typography

One family: the OS UI face (`semantic.font.sans`, `system-ui` first; Cowboy
ships no web font). `semantic.font.mono` for code, tool commands and keycaps.

Size follows the platform, as `theme.ts osBaseFontSize()` does:

| Platform | MUI fontSize | body1 | body2 | caption | Tokens |
|---|---|---|---|---|---|
| Desktop macOS | 13 | 14.86px | 13px | 11.14px | `semantic.font.size.*` |
| Desktop Windows/Linux | 14 | 16px | 14px | 12px | not tokenized; rule only |
| Touch (any coarse pointer, iOS) | 16 | 18.29px | 16px | 13.71px | `semantic.font.size-touch.*` |

Touch is the `density` token modifier (`tokens/resolver.json`): its `touch`
context switches `semantic.font.size.{body,body-sm,caption,control}` to the
touch scale. It is selected by `data-ux-density="touch"` on the root (review
hosts set it for the `mobile` viewport) or, without the attribute, by
`(pointer: coarse)`; kit touch rules use the canonical
`:root[data-ux-density="touch"]` selector and `dist/kit.css` carries the
generated media fallback. A `cb-touch` class opts a subtree in (a Mobile frame
inside a desktop page, the reference gallery).
Transcript reading text is body1 with `semantic.font.line-height.reading`.
Desktop control labels are fixed 12px (`semantic.font.size.control`), section
labels 11px uppercase bold with 0.09em tracking (`semantic.font.size.label`).
Weights: 400 body, 500 buttons, 600 titles, 650 Cowboy's control emphasis,
700 labels. The user can scale all text in Settings; sizes are rem-relative.

## Layout

MUI 8px spacing (`semantic.space.*`, with 4px and 2px half steps). Desktop
uses the full window: a 288px Sessions sidebar, then resizable panes (Prompt,
Conversation/Review) separated by dividers, with a 29px status line. Mobile is
one column: content above, a bottom workbench (composer, navbar) below, safe
areas floored on all four edges.

Touch targets: `semantic.size.target` (44px) for every icon button,
`semantic.size.target-min` (40px) floor for any touch control,
`semantic.size.target-island` (46px) inside floating islands.

## Elevation & Depth

Flat chrome; depth only on content and overlays. `semantic.shadow.card` for
messages and cards, `semantic.shadow.row` for tool rows, `semantic.shadow.chip`
for the active Desktop tab, `semantic.shadow.overlay` plus
`semantic.color.scrim` for Desktop modals. Dark mode replaces slate shadows
with deeper black and a faint inset highlight. No backdrop blur over moving
scrollers on touch (P-PERF-001).

## Shapes

`semantic.radius.md` (10px, the theme shape) for buttons, fields, cards,
Mobile tool rows and modals; `semantic.radius.sm` (6px) for Desktop inset
controls, segmented tabs and Desktop tool rows; `semantic.radius.lg` (16px)
for sheet tops; `semantic.radius.bubble` with a `semantic.radius.bubble-tail`
corner on the speaker side for messages; `semantic.radius.full` for pills,
dots and islands; `semantic.radius.xs` for inline code.

## Motion

MUI durations (`semantic.motion.shortest` to `semantic.motion.standard`) with
`semantic.motion.ease`. Desktop modals open instantly (no transition).
Running tool and thought rows sweep a sheen every `semantic.motion.sweep`.
Animate `transform` and `opacity` only; respect `prefers-reduced-motion`.

## Voice & Content

Sentence case, short verbs ("Send", "Reload", "Clear conversation?").
Errors say what happened and what to do next. Do not add explanatory text
that repeats what controls already show (P-DENSITY-001). Some legacy MUI
buttons still render MUI's default uppercase label; new UI uses sentence case.

## Components

Primitives: `button`, `icon-button`, `icon`, `chip`, `keycap`, `status-dot`,
`text-field`, `card`, `list-row`, `segmented-tabs`, `top-bar`,
`floating-island`, `dialog`, `menu`, `sheet`, `tooltip`, `alert`, `progress`.

Every prototype root is `<div class="cb-root">` inside a document that links
`dist/tokens.css` and `dist/kit.css`. Review hosts set `data-theme` and
`data-ux-density` on `<html>` and publish the simulated device safe area as
`--ux-safe-area-inset-*`, which the kit's `--cb-k-safe-*` hooks read; add
`cb-touch` only for a Mobile frame embedded in a desktop page.

## Platforms

- **desktop-web**: mouse and keyboard on a large window. Density first: 13px
  base (macOS), 32-38px controls, visible commands, the `Space` leader with
  `keycap` slots on controls, Vim motions in lists, hover tooltips, centered
  `dialog` modals. Selection and focus are tints plus an opaque
  accent-mixed boundary. Navigation is panes and tabs, never a page-wide
  hint overlay.
- **mobile-web**: touch first at 390px. 16px base, 44px targets, no hover or
  tooltips, no keycaps. Frequent controls sit at the bottom (composer,
  navbar, floating islands); there is no top title bar. Overlays are `sheet`
  (detent or inset confirm card), never a Desktop modal; full-screen content
  is a pushed page with a bottom back island. Respect safe areas and stay
  off the gesture edges.
- **native-ios**: the Tauri iOS shell loads the same web build in a
  WKWebView, so it follows mobile-web exactly. Differences: the keyboard
  resizes the web view natively (no visual-viewport tricks), the status bar
  follows `semantic.color.bg`, there is no tap highlight, and the composer
  editor has iOS IME, caret and paste-menu constraints documented in
  `web/src/mdlive/PITFALLS.md`. Prototypes cannot exercise those; flag
  composer interaction changes for device verification.

## Do's and Don'ts

- Do take every color, font, radius and size from the tokens and the kit.
- Do check prototypes in light and dark at 1440x900 and 390x844 with touch
  emulation (P-VERIFY-001).
- Do pair status colors with an icon and words.
- Don't paint bars or large areas with the accent.
- Don't show the current item by dimming others.
- Don't use hover-only affordances or tooltips on touch.
- Don't add a primitive locally in a prototype; add it to this pack and to
  the implementation it mirrors (P-SYSTEM-001).
