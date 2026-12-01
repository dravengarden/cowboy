# Audit 0001: HTML widget surfaces — 2026-11-30

ux-pack 0.3 `ux-audit` of the cowboy-web components the HTML widget
(`docs/widget-html.md` §8) touches, for the first scene
(`web/src/ux/scenes/html-widget/html-widget.scene.tsx`). Paths are relative
to `web/src`. The pack's `components` section is in `design/app/pack.yaml`;
entrypoints are `cowboy-web/components` (`src/components/index.ts`) and
`cowboy-web/services` (`src/services/index.ts`).

## Summary

16 components inspected: 6 Views (after this change), 3 providers, 3
containers, 4 mixed. Blockers for scenes were not the components themselves
but their module graphs:

- `store.ts` performs IndexedDB, listener and database work at import time;
  every transcript row that imports one action from it drags it in
  (`TranscriptItems.tsx` → `store.ts`). Scenes alias it to
  `ux/mocks/store.ts` (`parameters.ux.aliases`).
- Vite-only modules (`virtual:cowboy-app-runtime`,
  `virtual:cowboy-dom-runtime`, `…/wasm?url`) are reachable from
  `WidgetNodes.tsx`; scenes alias them to `ux/mocks/viteVirtual.ts`.
- `ProtectedImage.tsx` and `protectedImage.ts` differ only in case; Bun's
  resolver confuses them, so scenes alias both to `ux/mocks/protectedImage.tsx`.
- `tsconfig.json` `paths` mapped `react`/`react-dom` to declaration files and
  `@mui/*`/`@emotion/*` to raw `node_modules` paths. Bun applies tsconfig
  `paths` when bundling, so it bundled `.d.ts` files and the CommonJS builds of
  `@mui/icons-material/<Icon>` (default import = module object). The react
  entries now name the `@types` package directories and the `@mui`/`@emotion`
  entries are gone; `tsc` resolves the same declarations and Vite never read
  `paths`.

## Inventory

| Component | File | Layer | Notes |
|---|---|---|---|
| `WidgetCard` | `widgets/WidgetView.tsx` | view (new) | Card, header, fold, overlay slot; takes `now` and `desktop`. |
| `WidgetView` (default) | `widgets/WidgetView.tsx` | container | Was mixed: `Date.now()` and `useContext(SurfaceContext)` inside the header. Now reads `useServices().clock`. |
| `NoticeRow` | `NoticeRow.tsx:45` | container | Parses the widget value and maps it to `WidgetView` props; thin already. |
| `WidgetInspector` | `widgets/WidgetInspector.tsx` | mixed | Chooses DesktopModal vs cover `Sheet` from `SurfaceContext`; mounts its own body. The cover sheet is banned on Mobile for html_app (decision 0002). |
| `WidgetNode` | `widgets/WidgetNodes.tsx` | mixed | Dispatches node types; contexts set by WidgetView; pulls the app/dom runtimes into the graph. |
| `WidgetDomApp` / `RunningApp` | `widgets/dom/WidgetDomApp.tsx:31` | mixed | Calls the module singletons `claimFullApp` (`widgets/dom/fullAppOwner.ts:9`) and `reserveExternalRuntime` (`widgets/apps/appRuntimes.ts`), starts `domAppHost`. |
| `ToolCard` | `TranscriptItems.tsx` | view | Props only; `useReliableTouchTap` is UI-only (`components.viewHooks`). |
| `MessageBubble` | `TranscriptItems.tsx` | view | Props only, but its module imports `store.ts` (alias). |
| `ThoughtCard` | `ThoughtCard.tsx:42` | mixed | `useProviderCatalog()` for the provider glyph; not in the first scene. |
| `DesktopModal` | `desktop/DesktopModal.tsx` | view | `useId` only; its grammar bar reads the Vim setting (internal). |
| `Sheet`, `ConfirmSheet` | `Sheet.tsx` | view | Read `SurfaceContext` (`SurfaceScope` in scenes); keyboard hooks listed in `viewHooks`. |
| `DesktopWorkspace` | `desktop/DesktopWorkspace.tsx` | mixed | `useStoreSelector` (:57), `useSessionTasksAvailability` (:248); hard-codes the prompt/conversation split and has no slot for a stage. |
| `MobileReviewPage` / `ReviewApp` | `mobile/review/*.tsx` | mixed | `ReviewApp` (2,361 lines) uses the store and `fetch`; the page chrome (52 px bar, footer) is inline in `ReviewLoading` (`MobileReviewPage.tsx:16`). |
| `Composer`, `MobileComposer` | `Composer.tsx`, `mobile/MobileComposer.tsx` | mixed | Store, connection and Vim setting; not needed by the first scene (follow-up bar is a draft). |
| `CowboyThemeProvider` | `CowboyThemeProvider.tsx` | provider (new) | Fixed-mode real theme via `createCowboyTheme` (`theme.ts`). |
| `SurfaceScope`, `ServicesProvider` | `surface/SurfaceProfile.tsx`, `services/context.tsx` | provider (new) | Pin the surface profile; inject services. |

## Services to inject

- **Clock** (done): `Date.now()` in Views (`WidgetView` header). More Views
  read the clock for ages (`relativeAge` callers); move them as they are
  touched.
- **Full-app owner and runtime slots** (next): `claimFullApp` and
  `reserveExternalRuntime` are page singletons. html_app's single-frame rule
  (§8.1, one `HtmlStage` store owning the frame and a slot) should be a
  service (`FrameOwner`) provided at the root, so scenes and tests can run two
  rows without fighting over a module variable.
- **Transcript actions** (next): `retryMessage`, `discardMessage`,
  `returnFailedMessage`, `submitPrompt`, `notify` imported from `store.ts`
  by row components. Pass them as callbacks or a `TranscriptActions` service;
  then drop the `store.ts` alias.
- **Provider catalog**: `useProviderCatalog` in `ThoughtCard` and
  `CompactingWidget`; pass the resolved visual as a prop.
- **History**: the tasks reader's `history.pushState`/`popstate`
  (`tasks/useMobileTasksHistory.ts`) is the model for the html_app pushed page;
  give the page a `Router`-like service when it is implemented.

## Refactor order

1. `WidgetView` → `WidgetCard` view + container with an injected Clock. Effort
   S. **Done in this change.** Unblocks every widget row scene.
2. Theme: `createCowboyTheme` + `CowboyThemeProvider`. Effort S. **Done.**
   Scenes use the real theme in both modes.
3. Transcript rows: move `ToolCard`, `MessageBubble`, `ChunkView` and their
   styles out of `TranscriptItems.tsx` (1,262 lines, a ratchet offender) into
   modules without `store.ts`, actions through props. Effort M. Removes the
   `store.ts` alias.
4. `DesktopWorkspace`: a `conversationAside` slot for the HTML stage and the
   splitter (§8.2), so the scene can render the real workbench instead of the
   bare conversation column. Effort M. Step 3 wraps the transcript in
   `HtmlStageHost` instead; the scene renders that host around its rows,
   still without the real workbench.
5. `MobilePushedPage` page View extracted from `MobileReviewPage` chrome
   (§12 step 6), with `header`, `children` and `footer` slots. Effort S.
6. `FrameOwner` service replacing `claimFullApp`/`reserveExternalRuntime`
   module state. Effort M; required by html_app anyway. **Done for
   html_app in step 3** as `Services.htmlApps` (the page's
   `HtmlStageStore`, docs/widget-html.md §12.4); `dom_app` and `mcp_app`
   still use the module singletons it shares.
7. `ThoughtCard`/`CompactingWidget` provider visual as props. Effort S.
8. `@ux-role` tags and entrypoint exports for the rest, when touched.

## Public surface

- `web/package.json` `exports` declares `./components` and `./services`
  (UX-CMP-001). The app package is private; Vite and Bun resolve the app by
  relative paths, so the field changes no build.
- No `forbiddenImports`: Cowboy has no wrapper layer over MUI by design
  (`web/AGENTS.md`: prefer MUI's native components), so drafts use MUI with the
  real theme. Revisit if app-level wrappers appear.

## Proposed pack.yaml components section

Adopted as is in `design/app/pack.yaml` (`components:`), with
`viewHooks: [useContext, useTheme, useMediaQuery, useReliableTouchTap,
useConfirmSheetSurface, useConfirmEnter]`.
