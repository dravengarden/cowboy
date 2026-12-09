# Layer N — notifications

Desktop floating connection, update, account recovery, action/API feedback and
Draft/Trash/Undo notices use **one viewport stack** of `ToastSurface` cards.
Layer N is non-exclusive: no backdrop, focus stealing or component-owned
global bindings.
Inline state, decision modals and pane-specific attention controls keep their
respective layers. Mobile retains its safe-area connection/update and
composer-cleared snackbar placement.

- `error`, `warning`, `success` use their corresponding status tokens; `info`,
  `action` and `approval` use accent. Translucent frosted `surface.elevated`
  (`backdrop-filter: blur(16px) saturate(140%)`) with a diagonal `135deg`
  semantic tint gradient (`14%→4%` dark / `8%→2%` light), symmetrical `1px` tone
  border, top specular rim, tinted overlay shadow and bare semantic glyph —
  never a left-edge accent bar. Shadows paint behind all cards in the shared
  stack, never over the neighboring card's text. Primary text remains readable
  over the wash; never derive a second palette or use literal paint.
- Compact single-row layout (`8px` panel radius) with an inline tinted 6px chip
  action for simple notices; rich body or multi-action carriers expand to
  `12px` radius with a bottom-right 6px chip action row. Natural width (260
  design-px minimum when it fits, 440 CSS-px maximum with 32px viewport
  allowance). Headlines describe the event, not raw asset paths/build IDs.
  Diagnostic metadata belongs in the Layer T hover card.
- A structured action row uses the shared Action/Keycap primitives (primary,
  secondary, dismiss); display only keys that already route to those actions.
  Rich body content and progress are optional. Producers own identity and
  resolution: persistent cards never auto-expire, transient cards use the shared
  three-second notice duration and pause for pointer/focus/window interaction.
  The Undo notice projects the workspace's `Mod+Z` Undo command: the cap is
  available only outside native fields and editors, where their Undo retains
  ownership (L74). A dimmed cap does not disable the button. Undo history
  remains available under `␣SU`.
- Device-local `cowboy.desktop.toastPlacement.v1` selects bottom-left (default),
  bottom-right, top-center or top-right. Cards sit 12px inside the viewport,
  6 design-px apart, stacking away from the selected edge. The stack clears
  the tab and status bands, scrolls when necessary and lets input pass through
  its empty space. All contributors share a body-hosted stack; moving it keeps
  mounted cards and action state alive. Exclusive layers, popups and the
  bottom-right leader remain above it.
- The status-line counterpart of an error is the same semantic palette in an
  18-design-px inert pill: tail radius, 6px inset, status background/border/fg
  and compact error glyph. Composite its translucent status fill over the
  calibrated elevated token so small text retains 4.5:1 across every theme.
  Disconnection/auth failures use error, rather than the warning foreground
  of a reconnect/degraded/capacity wait.
- An outage earns one persistent card after the presentation debounce. That
  card keeps its position and two-line geometry through attempts and backoff;
  a tabular, single-line retry detail changes in place and diagnostics live
  only in the hover card. The same card confirms recovery for two seconds.
  Held deliveries have their own warning status-line action and review popup;
  they do not turn a healthy LIVE connection into a reconnect action.
