# Desktop Cockpit v4 — Requirements Log

Status: living document, iterated with the owner in chat while reviewing the
Storybook Canvas review `cowboy-new-design`. Each entry records what was
decided, when, and where it shows up in the prototype. Architecture target:
[`architecture/extensible-engine-and-ui-system.md`](architecture/extensible-engine-and-ui-system.md).

- Prototype: `storybook/src/stories/Drafts/DesktopCockpitV4.stories.tsx` and
  the `Desktop*` draft components next to it; shared primitives in `web/src/ui/`.
- Review: `storybook-canvas open cowboy-new-design` (gated static snapshot,
  see P9) — review file `storybook-canvas.jsonc`.
- Legend: **Decided** (owner confirmed), **Carried** (earlier owner
  preference, still to be confirmed in this redesign), **Open** (needs a
  decision).

## 1. Process

| # | Requirement | State | Date |
|---|---|---|---|
| P1 | Desktop first. Settle the desktop design, then refactor production code to it; mobile comes after. | Decided | 2026-12-05 |
| P2 | Iterate the UI directly in code against the live Storybook Canvas review; the owner watches changes hot-reload. | Decided | 2026-12-05 |
| P3 | Record every requirement and decision in this document. | Decided | 2026-12-05 |
| P4 | Prototype data must be highly realistic mock data typed against Cowboy's real wire/domain types, one coherent deterministic fixture world. | Decided | 2026-12-05 |
| P5 | Prototype state (scenario, provider, transcript case, layout, modal) is driven from the Storybook Canvas Story Bar, not from in-app test switches. | Decided | 2026-12-05 |
| P6 | Visual changes are verified by looking at them (screenshots / Canvas), not only by reading code. | Carried | — |
| P8 | Phases: (1) design every production Desktop capability in v4 (parity source: [`desktop-cockpit-v4-parity.md`](desktop-cockpit-v4-parity.md)) → (2) review for gaps → (3) detailed implementation plan → (4) implement. Desktop ships first, Mobile after. | Decided | 2026-12-06 |
| P9 | Canvas reviews the gated static snapshot (`scripts/storybook-preview.ts publish`: build → Tier 1 CDP render gate → atomic promote), never the live dev server, so half-edited modules never reach the reviewer. | Decided | 2026-12-06 |
| P7 | Visual/UX/UI design work is done by Claude directly; other work is planned (prepare-delegation), split into orthogonal one-shot tasks and delegated to Codex Sol. Sol never does frontend UX/UI design. | Decided | 2026-12-05 |

## 2. Shell and layout

| # | Requirement | State | Date |
|---|---|---|---|
| L1 | Keyboard-first, Vim-like workbench with high information density and good use of width (wide screens allocate by title, narrow screens shrink). | Carried | — |
| L2 | Tiling work stage: single, split left/right, split top/bottom, master + 2 stack, 2×2 grid. | Carried (prototype) | — |
| L3 | Pane splitter widths adjustable by both mouse (hover affordance) and keyboard. | Carried | — |
| L4 | Closable tabs show `×` only when selected. | Carried | — |
| L5 | Shortcut hints always visible and visually uniform. | Carried | — |

| L6 | Every control is keyboard-first: each button/toggle/choice has a keyboard path and a visible slot. Keyboard-first is part of the design language (`web/src/desktop/FOCUS.md`, "Keyboard first"). | Decided | 2026-12-05 |
| L7 | Chrome must not waste width: a 3+-way choice is one `ChoiceMenu` chip showing only the current choice; the layout switcher is `␣WL` then `1`–`5` (`Z` Zen), one motion `␣WL4`. The pattern is global (FOCUS.md "Choice menus"). | Decided | 2026-12-05 |
| L8 | All global modals are centred on both axes via `ModalLayer`, including the Command Palette. | Decided | 2026-12-05 |
| L9 | No edge-stripe/left-border highlights anywhere (rows, notices, toasts, quotes). Current = tinted fill, cursor = full outline, notices = tinted surface + hairline + status glyph (FOCUS.md "No edge stripes"). | Decided | 2026-12-05 |

| L10 | The Prompt target and its pin are one control: a `ChoiceMenu` chip (`␣WT`, then `1`–`9` target, `P` pin/unpin). Pinned = warning tint + lock glyph; status line reads `PROMPT → MAIN (PIN)`. Hidden when only one target exists. No "Follow" wording; `␣L` stays Plan (FOCUS.md). | Decided | 2026-12-05 |
| L11 | List rows that report a metric label it and use the same slots on every row (Machines: labelled `RAM nn%` meter + status badge on every machine), never an unlabelled ring on one row. | Decided | 2026-12-05 |

| L12 | Row badges are coloured glyphs, never words (core design-language rule): 16px `MicroBadge`, number only when it is the data, meaning in the tooltip; right-aligned at the end of the meta line so rows stay two lines; attention first, ≤5 + `+n`. Supersedes the third-line text-badge design. | Decided | 2026-12-05 |
| L13 | Row highlight is fill only: open item = accent tint, Vim cursor = neutral raised fill, both = deeper tint. No outline on rows (owner dislikes bordered highlights in the sidebar). | Decided | 2026-12-05 |
| L14 | Sidebar views are chosen from the Navigator title (`ChoiceMenu appearance="title"`, `␣S`; L23/L62), Workspace first: `␣S1` Workspace, `␣S2` Automations, `␣S3` Trash; the bottom Auto/Trash bar is removed. (The earlier top activity bar is superseded by L23/L62.) | Decided | 2026-12-05 |
| L15 | Solid primary buttons keep their keycap visible (`Keycap surface="onSolid"`), e.g. Send `⌘↵`. | Decided | 2026-12-05 |

| L16 | Chrome buttons are one family (`ChromeAction`: icon + keycap, same height, ghost/tinted). Pane headers: Reload `␣TL`, Zoom `␣WZ`, Swap `␣WM`, Detach `␣WD`, Close `␣WX`; top bar: Settings `␣,`. | Decided | 2026-12-05 |
| L17 | Queue/Drafts lists implement the FOCUS.md list grammar (`␣Q`/`␣D` focus, `j/k`, `gg/G`, `↵`/`l`/`i` open, `R` back to Drafts, `Q` enqueue, `X` remove, `h`/`Esc` back); hints paint on the cursor row only. Plan/Queue/Drafts tabs show `␣L`/`␣Q`/`␣D`. | Decided | 2026-12-05 |
| L18 | BTW leaves the top bar: an icon-only side-question tool (`␣?`, Quickreply glyph) in the Prompt action row, next to Draft and Schedule. | Decided | 2026-12-05 |
| L19 | Provider runtime updates do not use a top-bar pill: attention dot on Settings, `␣TN` opens Providers. App updates use the banner. | Decided | 2026-12-05 |

| L20 | No status words as pills anywhere (Doing/Done/Fork/Spawned/TARGET): a `StatusGlyph` (animated while running) with the word in a hover tooltip. Counts stay plain numbers. | Decided | 2026-12-05 |
| L21 | Top tabs `␣1`…`␣9`, `␣0` = tenth; every visible tab shows its digit. | Decided | 2026-12-05 |
| L22 | Pane splitters have no grip bump; the line lights after a hover delay. | Decided | 2026-12-05 |
| L23 | Sidebar views: the section title is the view switcher (`ChoiceMenu` `[📁 Workspace ⌄ ␣S]`, digits 1–3). Rejected: subscript digits, stacked keycaps, boxed buttons, segmented bar. | Decided | 2026-12-05 |
| L24 | Status-line quotas show percentages for every window with labels (`5h 74%  W 23%`), group names for multi-group accounts (Husky: Gemini, Claude), hairline separators between accounts; reset times inline and shed when short (superseded by L52). No single-letter codes (they collided). | Decided | 2026-12-05 |
| L25 | `␣WP` = open the Plan as a work-pane tab; `ChromeAction` with a split-pane glyph (not the external-link glyph). | Decided | 2026-12-05 |

| L26 | Chrome controls are one chip family: icon + keycap inside one visible chip (`ChromeAction`), matching `ChoiceMenu` triggers and companion tabs; the Filter `/` trigger included. | Decided | 2026-12-05 |
| L27 | Tight toolbars shed text, never keys, and never stack keycaps (rejected as ugly). Prompt row = `[✎ ⌘S] [⏲ ␣H] [💬 ␣?] … [■ ⌘.] [➤ ⌘↵]`, all the same `ChromeAction` chip; Send is icon-only, `primary` tone with the same radius/height. | Decided | 2026-12-05 |
| L28 | Icons never repeat within one list/menu/palette/toolbar; give each item its own glyph or move it to the group header. Palette fixed (layout wireframes, Usage ≠ Settings) and its stale chords updated (`␣WL1–5`, `␣,`, `␣?`). | Decided | 2026-12-05 |

| L29 | Keyed controls carry no text labels (Rich/Raw, Clear, Steer/Queue, Draft, Send, row actions): icon + keycap (+ data such as `2/5`, `38%`); the name lives in the tooltip. | Decided | 2026-12-05 |
| L30 | Plan/Queue/Drafts are one row: `[☑ 2/5 ␣L] [⊞ 2 ␣Q] [✎ 2 ␣D]`; Queue uses a stack glyph (the clock belongs to Schedule). Tooltips name each and explain the number. | Decided | 2026-12-05 |

| L31 | Sidebar rows: no grip column, glyph in the chevron column, title aligned with the folder icon. | Decided | 2026-12-05 |
| L32 | Pane minimum widths: sidebar 240px, Prompt 340px; bars never wrap. | Decided | 2026-12-05 |

| L33 | Work-pane `+` (new tab) carries its key: `[+ ␣WN]`. | Decided | 2026-12-05 |
| L34 | Config summaries are always high-density: access · model · effort only; model drops the provider family and reads "variant version" (`Neon 4`); non-default switches only. Applies to the run-config strip and sidebar rows. | Decided | 2026-12-05 |

| L35 | Prompt utility row adds Fork `[⑂ ␣TF]`; Steer uses a merge glyph so it cannot be confused with Fork. (Slash `␣/` was tried and removed — skills don't belong there.) | Decided | 2026-12-05 |

| L36 | Hit targets: rows/headers ≥ 32px with the whole row clickable; icon buttons ≥ 28px (folder header, Focus). Disclosure uses the dropdown chevron. | Decided | 2026-12-05 |

| L37 | Sidebar row layout: line 1 = title + right-aligned quiet meta (meta truncates first); line 2 = glyph badges only when there are facts; quiet rows are one line. | Decided | 2026-12-05 |

| L38 | Standalone items: a draft / remote browser / remote desktop / DB that is not under a session opens full-stage with no Prompt and no session tabs; attached under a session it is a work-pane tab next to that session's Prompt. | Decided | 2026-12-05 |

| L39 | Everything clickable in chrome is a chip, status line included (quota strip, Leader `[⌨ ␣]`); unframed text only for read-only status. | Decided | 2026-12-05 |
| L40 | Same idea, same glyph pair: workspace Focus uses the pane Zoom glyphs (⛶ enter / ⛶ exit) and swaps with state. Folder row actions (`+`, ⛶) are ghost glyphs shown only on hover/cursor — a standing column of framed chips was rejected as ugly; only the focused folder keeps its tinted exit glyph. | Decided | 2026-12-05 |

| L41 | Create: sidebar header `[+ ▾ ␣N]` (command menu with the dropdown caret, L68) → New in <folder>: Session `S` · Draft `D` · Folder `F` · Remote browser `B` (`␣NS` one motion); lands in the cursor's folder. Per-folder `[+]` on hover/cursor. | Decided | 2026-12-05 |

| L42 | Draft ≠ Doc. Draft = Obsidian-style editor (`DraftEditor`: production CM6 live preview, inline title; the bottom action bar is superseded by L44); Doc = rendered Markdown reader with diff and annotations. Distinct glyphs (edit-note vs article). | Decided | 2026-12-05 |

| L43 | Doc review is keyboard-first (`j/k` `gg/G` sections, `c` comment, `n/N` notes, `r` resolve, `x` remove, `D` diff, live legend). Annotations always compile to sendable Markdown (doc path + revision header, one quoted section per note); `⌘↵` stages it into the target session's Prompt (switching to it from a standalone Doc), `␣Y` copies, `⌘⇧↵` approves. Diff stripes replaced by badges. | Decided | 2026-12-05 |

| L44 | Draft editor chrome follows Obsidian in Cowboy's language: view header (breadcrumb · `␣UE` Source/Live toggle · `⋯ ␣M` document menu), Properties block under the inline title, faint bottom-right status; the bottom action bar was rejected as crude. | Decided | 2026-12-05 |

| L45 | Whole-Desktop sizing audit: every chrome length and glyph is authored in px at the default font scale and emitted with `uiSize(px)` (root-relative), so heights, gaps, icons, keycaps and text scale together at every font size; type snaps to one 9-step scale (`UI_TYPE_STEPS` 9.5–28px), nothing below 9.5px. Verified at root 10.4/13/15.6px × 1280/1512/1920 with no clipping or overflow. | Decided | 2026-12-05 |

| L46 | Leading glyphs in multi-line rows centre on the first text line (`FirstLineGlyph`), never the whole block; trailing actions stay centred. Avatar-sized tiles (≥ two lines) may centre. | Decided | 2026-12-05 |

| L47 | Pane headers are container queries: below ~420px design width their action chips shed keycaps (kept in tooltips) and the title keeps a minimum width — the title never disappears behind actions. **Superseded by L51.** | Decided | 2026-12-05 |

| L48 | Pickers, menus and settings follow the badge rule: status is a coloured glyph (one leading glyph per row; not repeated trailing), shortcuts are keycaps, only data (versions, counts) keeps a pill. Duplicate Close buttons and pill-vs-keycap lookalikes removed. | Decided | 2026-12-05 |
| L49 | Global font scale is 50%–100% (default 65%); stored values outside fall back to 65%. Reading line height is fixed at 1.6 (not a setting). The Auto-Compact Threshold setting is removed (it worked around a Codex compaction bug). | Decided | 2026-12-06 |
| L50 | Every scale renders correctly — a core law, enforced by `just v4-scale-audit`: all text, glyphs, keycaps and chrome follow the global scale; the shell is exactly the window; nothing overflows unintentionally, overlaps, or truncates to an unreadable stub; strips have a minimum readable item width and overflow into a `+N` menu or scroll; modals have a minimum width and scroll inside. Viewport-level limits (shell, modal margins) are not scaled. | Decided | 2026-12-06 |
| L51 | A control's keyboard slot never disappears. ~~Tight icon buttons keep a corner keycap badge~~ (corner badges rejected 2026-12-06, see L63): when a bar is tight, secondary actions collapse into a `⋯` menu that has its own slot and every visible control keeps its full inline keycap. Row ghost actions show their item-verb keys whenever the row holds the cursor (folder row: `A` add in folder, `Z` focus folder). | Decided | 2026-12-06 |
| L52 | Quota strip leads with the vendor brand (Gemini, Claude, OpenAI, Grok, DeepSeek; account name in the tooltip), shows each window's reset time and metered balances, and sheds detail to fit (drop resets → tightest window per group → one per vendor) instead of clipping; the status line keeps its mode segments (`ChromeBar yieldSide="trailing"`). | Decided | 2026-12-06 |
| L53 | **Agents group.** A session's work-pane tab strip is `Main │ Agents ▾ n │ artifact tabs (Doc, Draft, Code…)`. Forks, background tasks, managed calls, reviews and delegations live in the one Agents tab (aggregate glyph: spinner while any runs, attention dot for approvals/failures; shows `Agents › <child>` while a child is viewed). `␣G` opens its list (sections Needs you / Running / Done; `J/K`, `Enter`, `'` labels); `[g` `]g` step children; `P` pins a child out as its own tab (`␣GP` returns it to Agents; `␣BP` stays "pin/unpin the current tab" in the Tabs group); `X` clears finished. | Decided | 2026-12-06 |
| L54 | **Move across sidebar and tab strip.** Move pick (`M`, `␣SM`) spans both areas: folders in the tree and the gaps between tabs in the strip get letters; a folder files the item, a tab gap keeps it as a tab at that position. One gesture for both directions. | Decided | 2026-12-06 |
| L55 | **Settings.** Workspace-size modal (fills the window minus a fixed margin): section list left, rows right. Keys: `/` searches all settings (`n/N`), `1–9` sections, `J/K` rows, `H/L` change the value instantly, `Enter` opens a picker/toggles, each row has a mnemonic keycap, `u` resets the row to default, `?` help, `Esc` back. All production settings migrate (parity doc §2) except those removed by decision. | Decided | 2026-12-06 |
| L56 | **Cache-impacting changes are always confirmed** (core rule). Every change that would make a Provider miss its prompt cache goes through the one `CacheImpactConfirm` (`web/src/ui/workbench/CacheImpact.tsx`): what changes (from → to, why it breaks the cache), cached tokens, warm time and estimated re-write cost; `⌘↵` apply, `⇧↵` fork with the change instead (keeps this session's cache), `Esc` cancel. Not asked when the cache is already cold. Every such control carries the `CacheImpactMark` (⚡) before anything is staged. Scope: Provider, account, model, reasoning effort/thinking, tools/MCP servers, skills, memory recall, Cowboy calls tools, linked context sessions, instructions (AGENTS.md/system prompt), runtime reload, Provider/session update, compact/clear (their confirm carries the same cache facts). A Setting that applies live to running sessions confirms with the list of warm sessions it affects; defaults for new sessions only need no confirm. Classification comes from the Provider manifest per option (`cache_impact`); unknown options count as cache-breaking. | Decided | 2026-12-06 |
| L57 | **One Close.** Every modal, panel, flyout and inspector closes with `CloseAction` (bordered secondary button, × glyph + `Esc` keycap, no word); `Overlay` renders it for every dialog. | Decided | 2026-12-06 |
| L58 | **Colour system.** Every colour comes from one strict semantic token set ([`design/color-system.md`](design/color-system.md)); no colour literals in components (guarded); themes are complete IDE-style schemes switched at runtime through CSS variables; every theme passes the contrast matrix in CI. | Decided | 2026-12-06 |
| L59 | **Themes.** Default **Draven Garden** (dark + light) from today's Lilac/Curlseal palette, tuned; plus community families (One, GitHub, Tokyo Night, Catppuccin, Rosé Pine, Gruvbox, Nord, Dracula, Solarized, Everforest, Kanagawa, Ayu, Vitesse). Provider brand marks keep their colours in every theme. | Decided | 2026-12-06 |
| L60 | **Theme picker.** Mode (System/Dark/Light) plus a Dark and a Light theme slot; `␣UT` opens one list grouped Dark/Light with swatch strips; the cursor previews live on the whole app, `Enter` keeps, `Esc` restores; typing filters, `Tab` switches group; a specimen shows code, diff, terminal, status, keycap, selection and focus. Replaces the accent-colour grid. | Decided | 2026-12-06 |
| L61 | **Leader glyph.** `␣` in every keycap is drawn as a small filled centred dot on the x-height (`•TR`, `•AY`). Rejected: the baseline `␣` character (reads as a bracket), a raised `␣` (reads as "U"), `SPC` (three characters per cap), a bar (reads as minus), the outlined miniature space key (too heavy beside one or two letters). | Decided | 2026-12-06 |
| L62 | **Section headers.** A view switcher that names the section is a title (`ChoiceMenu appearance="title"`: no frame at rest, heading weight, no frame at rest — it still shows the dropdown caret per L68), and the section's actions form one `ChromeGroup` (one frame, hairline dividers, every chip keeps its key). The earlier "no caret beside a keycap" clause is superseded by L68. | Decided | 2026-12-06 |
| L63 | **Space first, fold only when short.** Every adaptive control uses the room it has and sheds detail only when it runs out (the Agents tab shows its running / needs-you children inline while the strip has room; the quota strip keeps reset times as long as it can). No corner keycap badges anywhere (owner: never, in any form): when tight, fold whole controls into `⋯` (with its own slot) and keep full inline keycaps on what remains. Rich-text formatting controls are the one exception: the formatting bar keeps its original look with no keycaps at all (shortcuts stay in tooltips and the `␣M` menu). | Decided | 2026-12-06 |
| L64 | **Answer keys.** Approvals never borrow the tab digits (`␣1…␣9` stay the tabs, always visible). The answer group is `␣A` ("answer"), and choices are picked by **semantic letters, not numbers**, mapped from the Provider option's kind so the same letter means the same thing for every Provider: `␣AY` allow once · `␣AA` always / for this session · `␣AN` no (this time) · `␣AC` change course — decline and tell the agent what to do instead (opens a text field) · `␣AX` never (reject always). An option outside these kinds takes the first free letter of its own label. The same group answers a child's delegated question. Attach lives in the one file picker `␣F`. The dock uses Draven Garden surfaces, not a saturated blue fill. | Decided | 2026-12-06 |
| L65 | **Interrupting actions are always confirmed (fool-proofing).** Anything that interrupts or throws away work — stop the running turn, cancel a call / review / delegation, clear, compact, reload or restart a runtime, discard a draft or queued edit, close a pane that stops something, delete — opens a confirm modal (what stops, what is lost, what keeps running) whether it was clicked or keyed. `⌘↵` confirms; pressing the same chord again also confirms (`⌘.` `⌘.` stops) so the keyboard path stays fast; `Esc` cancels. Undo toasts are not a substitute for this confirm. | Decided | 2026-12-06 |
| L66 | **One typeface system.** All UI text uses `UI_FONT_FAMILY.ui` and a `UI_TYPE` step through the `Text` roles (menus, popovers and portals included — they must not fall back to the browser or MUI default); code, paths, keycaps and numbers that align use `UI_FONT_FAMILY.mono`; reading prose uses the reading font. Menu rows use the same title/detail sizes and weights as list rows. The scale audit checks computed font families and steps. | Decided | 2026-12-06 |
| L67 | **Leader spotlight.** A reachable shortcut lights its whole control, not just its keycap (`LeaderSpotlightProvider` + `Keycap`, CSS `:has()` — no per-component code). After `␣` every reachable control takes a faint accent wash and its keycap lights; once a group key is typed (`␣T`, `␣A`) the few remaining targets also gain a 1px inset accent hairline and their keycaps mute the typed prefix so the next key stands out; unreachable chrome dims to 55% while content never dims; the control whose slot runs flashes once (240ms, static under reduced motion). Keyboard focus keeps its own, stronger frame and wins when both apply. Board: `Foundations/Leader Spotlight`. Wired into the cockpit hub (`useLeaderSpotlightState`: derived from the hub's leader state and the physical keys typed, no per-component code). | Decided | 2026-12-06 |
| L68 | **Opens vs drops down.** Any control that opens a modal, inspector or detail view ends with the one `OpensChevron` (›, muted). A true dropdown that opens in place **always** shows the one `DropdownCaret` (▾, muted, rotates when open), placed before its keycap — also when a keycap is shown (`+N ▾ ␣WO`, `+N ▾ ␣BB`, the Agents group, title menus, the Rich/Raw format menu). `ChoiceMenu` renders it itself; hand-built triggers must use `DropdownCaret`, never a glyph or an ad-hoc icon. The ▾ never appears on anything that is not a dropdown. | Decided | 2026-12-06 |
| L70 | **Key scope.** A keycap whose key only fires while its region has focus (bare letters, `Enter`, `Esc`, arrows inside a pane, list or bar) shows the `inactive` (disabled) style whenever that region is not focused, and returns to `available` the moment the region gains focus. Global keys are leader chords (`␣…`) and modifier chords registered as app-global (`⌘K`, `⌘,`, the jumplist); every other key — including a pane's own modifier chords (`⇧J/K`, `⌃D/U`, `⌘B/I`, `⌘⇧.`, `⌘↵` in the Prompt) — is scoped to its region. Implemented once in the primitives: `FocusFrame` provides `KeyScope`, `Keycap` reads it (`isGlobalKey`); regions that are not a `FocusFrame` wrap their content in `KeyScope focused={…}`. The scale audit fails on any scoped keycap shown as available outside the focused region. | Decided | 2026-12-06 |
| L71 | **Approval dock: card for risk, row for read-only.** (Owner: "UX-optimal" — B card + A keys, C for low risk.) A request that writes or touches production is a decision card: a risk tile (`Writes` warning, `Production` error) and the plain-language summary first, a meta line (Provider mark · agent · where · risk · `n of N waiting`), the command as evidence in a shell well (`$`, lines kept, long lines scroll), and an answer footer with the primary allow solid on the left, other allows beside it and the declines in the error tone on the right. Every choice keeps its full `␣A`+letter keycap (L64), so L67/L70 apply unchanged. A read-only request (`Read-only`, success tone) is one compact row — risk glyph, mark, the command on one line, the choices — and `␣AE` (or its unfold control — not a ▾, L68) expands it; `E` is never an answer letter. Change course always expands and shows the text field (`⌘↵` sends, `Esc` back). Risk comes from the request, else from the subject (unknown = Writes; never under-warn). Board: `Drafts/Approval Dock Directions` (Final column). | Decided | 2026-12-06 |
| L72 | **Dismissal.** Every modal closes on a click on its dark backdrop (`ModalLayer.onDismiss` is required — no modal can opt out; unsaved input is handled by the modal's own close path) and every popup/menu closes on a press outside it (the popup shell owns this; a press on its pressed trigger closes it rather than reopening). Esc does the same from the keyboard. | Decided | 2026-12-06 |
| L73 | **Send is the paper plane on `⌘↵`.** The primary send button never changes icon with delivery state; while a turn runs it queues for the next turn. Steer (join the running turn) is its own quiet neutral button (merge glyph per L35 — never `⑂`, which is Fork; `⌘⇧↵`), shown only while a turn runs, and is the first control to fold into `⋯`. Chrome actions with a keycap carry no text (icon + keycap, name in the tooltip) — e.g. Exit Stage Zen `⛶ ␣UZ`. | Decided | 2026-12-06 |
| L74 | **Key claims: the innermost focused owner of a key wins.** While a focused element uses a key itself (a search field's `Esc`, the Vim editor's `Esc`, a filter's `↵`), every keycap for that key outside it renders inactive, so the screen never shows two live bindings for one key. Implemented once: `KeyClaim keys={["Esc"]} active={focused}` around the owner, `Keycap` reads it (`useKeyClaimed`). No bare-letter action is bound in a pane while its text field has focus; pane-level actions in panes with an editor use leader chords (Queue pause/resume `␣TP`, not `A`). | Decided | 2026-12-06 |
| L75 | **Artifacts are directories.** The Plan tab (and any artifact surface) opens the artifact directory — files column + type-specific viewer (Markdown reader, `item.ts` metadata card, image, JSON tree, log, diff, code) — with notes collected across all files. Keyboard-first: `Tab` regions, `␣F` quick-open, `[f`/`]f`, `-` reveal; the files column folds into a header file switcher only when short. Design: [`design/artifact-browser.md`](design/artifact-browser.md). The files column is 24 % of the pane, clamped to 220–360 design px. `␣F` is focus-scoped: inside an artifact pane it switches files in that artifact; in the Prompt it references or attaches a file (one meaning per focus — "files here"). | Decided | 2026-12-06 |
| L76 | **Leader panel placement is a setting** (Appearance → Leader panel: bottom right · bottom left · bottom centre · top right), default bottom right. The panel closes with the standard `CloseAction` (× Esc). | Decided | 2026-12-06 |
| L77 | **Sticky stack.** Inside a scrolling list the section header sticks at the top and the header of the open group (an expanded panel, an open card) sticks directly under it while its rows scroll, then is pushed away by the next group. The group's own key toggles it: `A` opens, `A` again closes (also `h`/`Esc` from inside). Closing a stuck group anchors the scroll so its header stays where the eye is instead of the view jumping. In a two-level card the open card's name joins the section header as a breadcrumb (`Providers & Updates › Antigravity`). | Decided | 2026-12-06 |
| L78 | **Attention banner + jump-and-return.** A blocking request is drawn once: in the dock if its session is on screen, otherwise in one attention banner at the top of the work area (never a foreign request in another session's dock). `␣A` targets the oldest waiting request anywhere: in view → dock letters; elsewhere → Peek (the banner expands into the same approval card, answer in place), `␣AG` go to its session (jumplist), auto-return after the answer (jumplist back/forward `⌃-` / `⌃⇧-`, VS Code's Go Back/Forward — `⌃O` is Chrome's Open File on Windows/Linux). Transient outcomes are snackbars, never banners. `␣A` targets the oldest waiting request, except that after `␣AJ`/`␣AK` it targets the banner's current item (what you see is what answers). Design: [`design/attention-banner.md`](design/attention-banner.md). | Decided | 2026-12-06 |
| L79 | **Confirm modals: one Esc, buttons carry their keys.** A confirm shows Esc only on the header × (`CloseAction`); there is no footer Cancel button, and the footer lists no hint a button already shows (`⌘↵`, `⇧↵`). The only footer hint is a key no control shows, e.g. "press X again to confirm". Enforced in `Overlay`: with a header ×, `Esc` hints are dropped. Footer buttons are the `Action` primitive with the chip geometry. | Decided | 2026-12-06 |
| L80 | **Transcript prose follows the Reading font** (at `UI_TYPE.lg`, line height 1.6; document readers — Doc, artifact Markdown — use `Text role="reading"` at `xl`). Markdown bodies and user bubbles use `UI_FONT_FAMILY.reading` (Settings → Reading font, as production). Everything else in the transcript — tool rows, file chips, widgets, buttons, Markdown headings — uses the UI face; code uses the mono face. Resolves the L49/L66 conflict. | Decided | 2026-12-06 |
| L81 | **Spec reconciliation (audit C-04).** Where texts disagreed, the later Decided row wins and the older text was edited: Steer = merge glyph (L35 over L73's `⑂`); `␣BP` pins tabs, `␣GP` returns a pinned agent child (L53); every delete confirms, idle or not, undo toasts are extra (L65 over FOCUS); Send = paper plane, queues while running (L73 over FOCUS "Send…"); compiled notes copy is `␣Y` everywhere (L43); in a pane `Tab`/`⇧Tab` switches its own regions while `⌃H`/`⌃L` moves between panes; the artifact pane has no `␣E` (its More is the header `⋯`, region key `m`); jumplist `⌃-`/`⌃⇧-`; approvals never take tab digits (L64); Create shows ▾ (L68); Draft has no bottom action bar (L44); Navigator views via the title menu (L14→L23/L62); quota resets inline (L52); attention banner chips are icon + keycap, labels shed first (L29/L73). | Decided | 2026-12-06 |
| L69 | **One transcript block model.** On Desktop every transcript block — user bubble, agent card, tool row, call / fork / review link row, attachment chip — shares the 7px block / 10px inline padding and the 6px corner. Calls, forks and reviews are link rows drawn like tool rows (glyph, title, status glyph, ›), never free-floating full-width buttons. Message actions (`y` `Y` `B` `L` `o`) live in the reader's floating bar while the message cursor is set (`Message n / N` on the left) — no toolbar ever overlaps a bubble. | Decided | 2026-12-06 |

## 3. Navigation and focus

| # | Requirement | State | Date |
|---|---|---|---|
| N1 | One app-wide focus primitive; focus highlight is a border that does not shift layout (including the top edge) and adds no extra scrollbars. | Carried | — |
| N2 | Sidebar distinguishes the selected item from the Vim cursor; `j/k` move only the cursor. | Carried | — |
| N3 | Navigator has no permanent full-width search: a compact entry in the title row; `/` filters in place when the sidebar has focus, `Esc` clears and collapses; no match falls back to global `␣␣` fuzzy search. | Carried | — |
| N4 | Dropdowns: `j/k` move, `l`/`Enter` select, `Esc` close, first item highlighted on open. | Carried | — |
| N5 | Shortcuts are IME-robust; Vim Insert `jj` leaves Insert only after the full sequence. Fold shortcut is `1a`; keep `Cmd+K`. | Carried | — |
| N6 | Dialogs use the screen generously and are fully keyboard-operable. | Carried | — |

## 4. Transcript and background work

| # | Requirement | State | Date |
|---|---|---|---|
| T1 | Transcript keeps the production presentation the owner already approved, with rich data covering the different cases. | Carried | — |
| T2 | One provider shown as one complete experience at a time (no stacking five providers). | Carried | — |
| T3 | Subagents/calls do not expand inline; status shows at least done/failed; active work uses a loading icon, not a "Working" badge. | Carried | — |
| T4 | A compact background-task bar can replace a dedicated Calls area; completion callbacks are visually distinct from ordinary messages and space-efficient. | Carried | — |

## 5. Open questions

| # | Question | Notes |
|---|---|---|
| Q2 | Converge the prototype's leader map on FOCUS.md. | The prototype invented chords that diverge from the normative map (`:` palette vs `␣K`, bare `s`/`d` globals, `␣UZ` Zen). To be audited against FOCUS.md before the production refactor. |
| Q3 | Production cleanup list for "no edge stripes". | Existing production uses: `web/src/explore` surface (`inset 3px`), `mdlive/styles/inline-preview.css`, `pending/OptimisticDraftRowView.tsx` failed row, transcript pending row. Handle in the refactor. |
| Q4 | Production transcript and theme sizes. | Transcript rows (`@cowboy/web/components`) follow theme typography (root rem × theme base), rendering body text at ~9.7px and off-scale sizes (8.3/8.7/7.2) at the default scale; ThoughtCard's leading glyph sits 3.5px above the first line. Map onto `UI_TYPE` (`lg` body) and `FirstLineGlyph` in the refactor. Native `<button>` font family fixed in the theme (`fontFamily: inherit`). |

## 6. Decision log

| Date | Decision |
|---|---|
| 2026-12-05 | Cockpit v4 drafts moved onto current `main` (branch `feat/new-design-canvas`) and registered with Storybook Canvas; mobile board removed from the review for now. |
| 2026-12-05 | Tool Inspector was off-centre (a 960px box wrapped a 1240px Overlay); fixed by `ModalLayer`. Layout switcher became a `ChoiceMenu`. Edge stripes removed from Sidebar rows, Notice/toast and Reader quotes. Toast: `⌘Z` undo, `Esc` dismiss (no global bare letters, per FOCUS.md). |
