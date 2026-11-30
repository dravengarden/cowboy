---
id: mobile-agent-page
title: Mobile Agent page
status: stable
since: 0.1.0
platforms: [mobile-web, native-ios]
uses: [message, tool-row, thought-row, composer, task-bar, mobile-navbar, icon-button]
tokens: ["{semantic.color.bg}", "{semantic.size.target}"]
responsive:
  desktop: Not applicable; see desktop-workbench.
  mobile: One column - transcript above (top edge gradient, safe-area aware), bottom workbench below - background-task bar, composer card, navbar. Sessions open from the navbar menu as a rail; Review is the next page in the Agent and Review pager.
review: draft
---
# Mobile Agent page

## Usage

The default Mobile screen. Content above, frequent control at the bottom,
nothing at the top. Use it as the outer shell for Mobile prototypes (with
`cb-touch` on the root).

## Flow

1. The transcript scrolls under the status bar with the canvas gradient.
2. Typing in the composer card grows it up to 40% of the height; the iOS
   shell resizes the web view for the keyboard.
3. Send (icon button) enables when there is text; while a turn runs, the
   navbar shows Stop in red.
4. The navbar title opens the session switcher; the menu opens the Sessions
   rail; the code button pushes the Review page.

```html example
<div class="cb-root cb-touch" style="height: 700px; max-width: 390px; border: 1px solid var(--cb-color-divider)">
  <div class="cb-mobile">
    <div class="cb-mobile__content">
      <div class="cb-transcript">
        <div class="cb-transcript__item"><div class="cb-message cb-message--user">Next: step 2, keep the diff small.</div></div>
        <div class="cb-transcript__item"><div class="cb-thought"><span class="cb-icon cb-icon--lightbulb" aria-hidden="true"></span><span class="cb-thought__text">Reading the theme and app-shell components first.</span></div></div>
        <div class="cb-transcript__item"><div class="cb-tool"><button type="button" class="cb-tool__header" aria-label="Editing files · Completed"><span class="cb-icon cb-tool__icon cb-icon--code" aria-hidden="true"></span><span class="cb-tool__title">Editing files</span><span class="cb-icon cb-tool__status cb-icon--check-circle" aria-hidden="true"></span><span class="cb-icon cb-tool__chevron cb-icon--chevron-right" aria-hidden="true"></span></button></div></div>
        <div class="cb-transcript__item"><div class="cb-message cb-message--assistant"><p>The pack now mirrors <strong>theme.ts</strong>.</p></div></div>
      </div>
    </div>
    <div class="cb-composer cb-composer--mobile">
      <div class="cb-composer__card">
        <div class="cb-composer__editor-row"><div class="cb-composer__editor" contenteditable="true" role="textbox" aria-label="Message the agent" data-placeholder="Message the agent…" style="flex: 1"></div><button type="button" class="cb-icon-button cb-composer__expand" aria-label="Fullscreen editor"><span class="cb-icon cb-icon--open-in-full" aria-hidden="true"></span></button></div>
        <div class="cb-composer__toolbar"><button type="button" class="cb-icon-button" aria-label="Context 30% used"><span class="cb-context-ring">30</span></button><button type="button" class="cb-icon-button" aria-label="Attach image or file"><span class="cb-icon cb-icon--attach" aria-hidden="true"></span></button><button type="button" class="cb-icon-button" aria-label="Send" disabled><span class="cb-icon cb-icon--send" aria-hidden="true"></span></button></div>
      </div>
    </div>
    <nav class="cb-navbar" aria-label="Session"><button type="button" class="cb-icon-button" aria-label="Open sessions"><span class="cb-icon cb-icon--menu" aria-hidden="true"></span></button><button type="button" class="cb-navbar__title" aria-label="Switch session"><span class="cb-navbar__name"><span class="cb-spinner" aria-hidden="true"></span>Design pack for Cowboy</span></button><button type="button" class="cb-icon-button cb-icon-button--danger" aria-label="Stop"><span class="cb-icon cb-icon--stop" aria-hidden="true"></span></button><button type="button" class="cb-icon-button" aria-label="Open code"><span class="cb-icon cb-icon--code" aria-hidden="true"></span></button></nav>
  </div>
</div>
```
