# Attention banner and jump-and-return (Desktop, Cockpit v4)

Status: proposed (2026-12-06). Requirement L78 in
[`../desktop-cockpit-v4-requirements.md`](../desktop-cockpit-v4-requirements.md).

## 1. Problem

A request that blocks an agent — a tool approval, a delegation approval, a
question, a failed send that needs a decision — belongs to **its own
session**. Today the dock of whichever conversation is on screen also shows
requests from other sessions and children: a Grok child's delegation request
appears under Main's transcript as if Main were asking. It is answerable, but
it is in the wrong place and has no route to its context.

## 2. Two surfaces, one rule each

| Surface | For | Lifetime | Where |
|---|---|---|---|
| **Dock** | Requests of the session **on screen** | Until answered | Foot of that conversation (L71) |
| **Attention banner** | Requests from **any other** session or child | Until answered, snoozed or gone | One strip at the top of the work area, under the tab strip; it pushes content down, never overlaps |
| **Snackbar** | Transient outcomes: sent, answered, undo | Seconds | Bottom right, one at a time |

A request is drawn in exactly one place: the dock if its session is visible,
otherwise the banner. Blocking items never use a snackbar, and transient
items never use the banner.

## 3. The banner

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ ⛨ ⟡ Grok Build · child of cardea-v3-cutover — delegate … read-only   1/3 │
│                                           [Peek ␣A] [Go ␣AG ›] [⋯]       │
└──────────────────────────────────────────────────────────────────────────┘
```

- One line of 32 design px: risk glyph (L71 tiers), Provider mark, who and
  where (`Grok Build · child of cardea-v3-cutover`), and the request summary in
  mono, truncated. A queue position appears when more than one request waits.
- Actions:
  - **Peek `␣A`** expands the banner in place into the same approval card the
    dock uses, with the full command and the choices `␣AY` / `␣AA` / `␣AN` /
    `␣AC` / `␣AX`. You answer without leaving the current session.
  - **Go `␣AG` ›** opens the request's session.
  - `⋯` holds Snooze 10 min (`␣AZ`) and Open in new pane.
- Oldest first. `␣AJ` / `␣AK` cycle the banner through the waiting requests.
- Snoozed requests leave the banner; the status-bar `Answer ␣A n` chip still
  counts them, and they return when the snooze ends.
- With no requests waiting elsewhere, there is no banner at all (no empty
  strip).

## 4. Keyboard

`␣A` always means "the oldest request waiting for me", wherever it is:

| State | `␣A` then … |
|---|---|
| Request in the visible session | The answer letters act on the dock (unchanged, L64) |
| Request elsewhere | The banner opens as Peek; the letters answer it in place |
| Peek open | `G` goes to its session · `J`/`K` next / previous · `Z` snooze · `Esc` collapses the peek (it owns `Esc`, L74) |

**Jump and return** (Vim jumplist):

- `␣AG` records the origin (session, pane, scroll and cursor) on the jumplist,
  opens the request's session and focuses its dock card.
- After the answer is confirmed there, Matrix **returns to the origin
  automatically**. A snackbar reads `Answered · back in apns-retry-jitter`
  with `⌃⇧-` to go forward again.
- If you move elsewhere before answering, the automatic return is cancelled;
  the jumplist still has the origin.
- `⌃-` / `⌃⇧-` on macOS (VS Code's Go Back/Forward) and `Alt+-` / `Alt+⇧-` on Windows/Linux (Chrome zooms on `Ctrl+-`) step back and forward through the jumplist from any focus except
  a text field in Insert mode (FOCUS.md N5).
- Setting: Settings → Editor & Keys → "After answering elsewhere": Return
  (default) or Stay.

## 5. Other blocking items on the same rail

Delegated questions, quota exhaustion that blocks a send, and failed queued
sends that need a decision use the same banner, with their own primary action:
Answer, Switch account, Retry. Peek shows each item's own card. The rules are
the same: blocking items go to the banner, the visible session's own items go
in place.

## 6. Visual

- Draven Garden surfaces: an elevated strip with a hairline bottom border.
- The risk glyph carries the only tone colour: no tinted fill and no edge
  stripe.
- Keycaps inline. The leader spotlight (L67) lights Peek and Go after `␣A`.
- Respects the type scale (L66) and folds right to left when short: drop `⋯`,
  then Peek's label, then Go's label. Keycaps stay.


Note (L81): Peek and Go are icon + keycap chips (L29/L73); their short labels are optional and shed first.
