---
id: desktop-workbench
title: Desktop workbench layout
status: stable
since: 0.1.0
platforms: [desktop-web]
uses: [session-row, tab-strip, top-bar, segmented-tabs, button, composer, task-bar, message, status-bar, keycap, list-row]
tokens: ["{semantic.size.sidebar}", "{semantic.size.pane-header}", "{semantic.color.divider}"]
responsive:
  desktop: Sidebar (288px) | workspace = tab strip, session header (45px), Prompt pane (paper, up to 440px) and Conversation/Review pane (canvas), status line. Panes resize by splitters and collapse; widths come from the pane's real space, not breakpoints.
  mobile: Not applicable; see mobile-agent-page.
review: draft
---
# Desktop workbench layout

## Usage

The whole Desktop product frame. Use it as the outer shell of any Desktop
prototype so new surfaces are judged in place.

## Flow

1. Sessions sidebar: `␣SS` focuses it, j/k move, Enter opens in a preview
   tab; the open session is tinted.
2. Session header shows the title and top-bar commands (Run configuration,
   Reload).
3. Prompt pane: composer with the background-task bar above the editor.
   `Ctrl+Enter` sends; the transcript in the Conversation pane updates.
4. Conversation / Review tabs (`␣C` / `␣V`) switch the work pane.
5. The status line shows mode, region and the keys that work there.

```html example
<div class="cb-root" style="height: 560px; overflow: auto; border: 1px solid var(--cb-color-divider)">
  <div class="cb-workbench" style="min-width: 960px">
    <aside class="cb-sidebar" aria-label="Sessions">
      <div class="cb-sidebar__head"><div class="cb-sidebar__row"><span class="cb-label" style="flex: 1">Sessions</span><button type="button" class="cb-icon-button" aria-label="New session"><span class="cb-icon cb-icon--sm cb-icon--add" aria-hidden="true"></span></button></div></div>
      <div class="cb-sidebar__list">
        <button type="button" class="cb-session-row"><span class="cb-session-row__title-line"><span class="cb-session-row__mark"><span class="cb-status-dot cb-status-dot--running" role="img" aria-label="Running"></span></span><span class="cb-session-row__title">Usage strip polish</span></span><span class="cb-session-row__meta">cowboy <span class="cb-chip cb-chip--meta">ovh</span></span></button>
        <button type="button" class="cb-session-row" aria-current="true" aria-selected="true"><span class="cb-session-row__title-line"><span class="cb-session-row__mark"><span class="cb-spinner" role="img" aria-label="Busy"></span></span><span class="cb-session-row__title">Design pack for Cowboy</span></span><span class="cb-session-row__meta">cowboy <span class="cb-chip cb-chip--meta">hawk</span></span></button>
      </div>
      <div class="cb-sidebar__foot"><button type="button" class="cb-list-row"><span class="cb-icon cb-icon--sm cb-icon--chevron-right" aria-hidden="true"></span><span class="cb-list-row__text" style="font-weight: var(--cb-font-weight-semibold)">Trash</span></button></div>
    </aside>
    <main class="cb-main">
      <div class="cb-tab-strip" role="tablist" aria-label="Open sessions"><button type="button" class="cb-tab-chip" role="tab" aria-selected="true"><span class="cb-tab-chip__title">Design pack for Cowboy</span></button></div>
      <header class="cb-topbar cb-topbar--tall"><h1 class="cb-topbar__title">Design pack for Cowboy</h1><div class="cb-topbar__actions"><button type="button" class="cb-button cb-button--toolbar"><span class="cb-icon cb-icon--sm cb-icon--refresh" aria-hidden="true"></span>Reload</button></div></header>
      <div class="cb-panes">
        <section class="cb-pane cb-pane--paper" aria-label="Prompt">
          <header class="cb-topbar"><span class="cb-label">Prompt</span></header>
          <div class="cb-composer" style="flex: 1"><div class="cb-composer__editor" contenteditable="true" role="textbox" aria-label="Prompt" data-placeholder="Message the agent…"></div><div class="cb-composer__toolbar"><div class="cb-composer__row"><span class="cb-composer__spacer"></span><button type="button" class="cb-composer__send" disabled>Send <span class="cb-keycap" aria-hidden="true">Ctrl+↵</span></button></div></div></div>
        </section>
        <section class="cb-pane" aria-label="Conversation">
          <header class="cb-topbar"><div class="cb-tabs" role="tablist"><button type="button" class="cb-tab" role="tab" aria-selected="true">Conversation</button><button type="button" class="cb-tab" role="tab" aria-selected="false">Review</button></div></header>
          <div class="cb-pane__scroll"><div class="cb-transcript"><div class="cb-transcript__item"><div class="cb-message cb-message--user">Keep the diff small.</div></div><div class="cb-transcript__item"><div class="cb-message cb-message--assistant"><p>Done. The kit mirrors the theme.</p></div></div></div></div>
        </section>
      </div>
      <footer class="cb-statusbar" role="status"><span class="cb-statusbar__segment cb-statusbar__mode">NORMAL</span><span class="cb-statusbar__segment">PROMPT</span><span class="cb-statusbar__fill"></span><span class="cb-statusbar__segment cb-statusbar__live">● LIVE</span></footer>
    </main>
  </div>
</div>
```
