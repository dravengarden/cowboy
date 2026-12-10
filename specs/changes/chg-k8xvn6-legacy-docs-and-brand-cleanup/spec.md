# Retire post-Vasco legacy routing, completed plans and dead brand assets

## Background / Goal

Matrix completed the Vasco SDD canonical contract cutover (`88d6b6f9c` and the
Stage 2 area migrations). `specs/` is now the normative source, but the
repository still carries leftovers from the pre-Vasco and pre-rename eras:

- Entry-point guidance (`AGENTS.md`, `CONTRIBUTING.md`, READMEs, the website and
  `docs/INDEX.md` descriptions) still routes agents to `docs/requirements.md` as
  the normative contract, which competes with Living Specs.
- Completed, superseded or rejected execution plans under `docs/` remain
  indexed as if they were current.
- Unreferenced Cowboy-era brand artwork and retired icon generators remain in
  `site/assets/`, `assets/brand/` and `tools/`.

A read-only audit (Matrix managed call `call-5fsdgsrj`, `origin/main`
`9e9e4016e`) produced the evidence used below. This change removes ambiguity
and dead files **without** changing any Living Spec requirement. Consolidating
not-yet-migrated contracts (CR-10 uninstall lifecycle, lazy residency,
deployment invariants and release acceptance, Desktop v4 granular decisions,
frontend performance budgets, IDB notes) and retiring `docs/requirements.md`,
`design.md`, `docs/widget-apps*.md` and `docs/architecture/08-memory.md` is
explicitly deferred to a follow-up change with Living Spec deltas.

## Scope

### T0 — Baseline

Rebase onto fresh `origin/main`. Record the base SHA and baseline output of
`just docs-index-check`, `vasco spec check` and `vasco spec audit --json` so
pre-existing findings are not attributed to this change. Before deleting any
file, re-verify with `git grep` on the current tree that the evidence below
still holds; if a file gained a consumer, keep it and record why.

### T1 — Delete unreferenced Cowboy-era artwork (zero consumers)

Delete from `site/assets/`:

- `cowboy-desktop-surface-dark-v2.webp`, `cowboy-mobile-dark-v2.webp`,
  `cowboy-remote-topology-dark-v3.webp`, `cowboy-remote-topology-light-v1.webp`,
  `cowboy-remote-topology-light-v2.webp`
- `cowboy-brand-icon-v5.png`, `cowboy-readme-icon-v5.png`,
  `cowboy-brand-mark-transparent-v5.png`, `cowboy-readme-mark-dark-v2.png`,
  `cowboy-readme-mark-light-v2.png`, `cowboy-readme-mark-v1.png`,
  `cowboy-hat-favicon-v2.ico`, `cowboy-hat-mark-v2-512.png`,
  `cowboy-hat-mark-v2.svg`, `cowboy-wordmark-v1.svg`
- all `cowboy-tab-icon-v1*`, `-v2*`, `-v5*`, `-v7*`, `-v8*` files

Delete `tools/build-curlseal-icons.py`.

### T2 — Retire dead brand generators and their outputs

1. Reduce `tools/build-brand-icons.py` to its compatibility wrapper (the
   `runpy` call into `build-matrix-icons.py` and exit); delete the unreachable
   legacy body.
2. Then delete `tools/build-icon-appearances.py`, `tools/build-tab-icons.py`,
   `assets/brand/cowboy-neon-light-source.png`,
   `assets/brand/cowboy-curlseal-contours.json`,
   `assets/brand/cowboy-curlseal-palettes.json` and
   `assets/brand/cowboy-tab-contours.json`.
3. Delete `site/assets/` `cowboy-tab-icon-v6*`, `-v9*`, `-v10*`,
   `cowboy-brand-icon-v6.png`, `cowboy-readme-icon-v6.png`,
   `cowboy-colorways-v10.svg`, `cowboy-readme-mark-v10.svg`,
   `cowboy-wordmark-v2.svg` and `cowboy-brand-icon-v10.png`. Stop
   `tools/build-matrix-icons.py` from writing the duplicate
   `cowboy-brand-icon-v10.png` (the site consumes the byte-identical
   `matrix-brand-icon-512.png`).
4. Replace the retired Curlseal default in `docs/design-primitives.md`
   (around lines 55–59) with a pointer to the current single-logo branding in
   `docs/branding-and-app-icons.md` and the semantic theme contract.

`tools/build-matrix-icons.py` output must stay deterministic and must still
produce every file consumed by `site/build.ts`, README files, `web/public/` and
native resources.

### T3 — Canonical routing repair

1. `AGENTS.md`: route CR-13 (agent-facing IDs) to `req-g10005`, reboot
   convergence to `req-4p2k7h`, and replace "the normative Provider-platform
   contract is `docs/requirements.md`" with the Living Specs
   (`specs/README.md`, `specs/domains/provider-contracts.md`,
   `specs/domains/plugin-releases.md`). Add a short "Specifications (Vasco SDD)"
   section: Living Specs in `specs/` are normative; new work flows through
   `specs/changes/` via the `spec` skill; `docs/` holds guides, runbooks,
   explanations and evidence; no new dated plan/design files under `docs/`.
   `CLAUDE.md` is a symlink and needs no separate edit.
2. `CONTRIBUTING.md`, `README.md`, `README.zh-CN.md`: point normative
   references to `specs/README.md` (keep `docs/requirements.md` mentioned only
   as historical background, if at all).
3. `site/index.html`: fix the normative-contract link and the stale
   Cowboy GitHub repository path to the current Matrix repository.
4. `docs/architecture/00-overview.md`, `04-providers.md`, `15-multi-machine.md`,
   `docs/plugin-packages.md`, `docs/plugin-generation-migration.md` and
   `docs/upgrades/*`: stop describing `docs/requirements.md` as governing
   authority; route to the relevant Living Spec. Keep these documents as
   explanatory/operational references.
5. `docs/INDEX.md`: correct descriptions that present historical requirement
   logs or completed plans as current normative documents.
6. `docs/liveview.toml`: remove the stale `07-confirm-inference.md` chapter
   entry (file deleted in `da17ec9b4`). Do not change the registered slug.
7. Stale non-wire references: update work-item examples in
   `storybook/src/stories/Foundations/UiPrimitives.stories.tsx`, comments in
   `server.rs` / `artifact_browser.rs`, native-shell work-item archive
   references, references to the removed `.agents/skills/release-cowboy-plugin/`
   (route to `/matrix:upgrade` and `docs/upgrades/`), and source comments citing
   the removed `docs/widget-html.md` (route to `docs/widgets.md`). Do **not**
   rename wire/API fields (`active_work_items`, `work_item_diagnostic`,
   `WorkspaceWorkItem`) and do **not** edit shipped SQL migrations.

### T4 — Retire completed, superseded or rejected execution plans

For each candidate below, verify against `origin/main` code and release
records that every task/acceptance item is done (or the document is explicitly
rejected/superseded). Retire = delete the file, remove its `docs/INDEX.md`
entry, and rewrite every incoming link to either the current owner (Living Spec
or retained doc) or an immutable GitHub permalink at the base SHA when the
reference is historical evidence (release records, ADR-like rationale).

**Retire only if verification passes; otherwise keep the file unchanged and
list it with the concrete unfinished item or uncaptured normative rule in the
final report.** Do not create new change packages or Living Spec requirements
in this change.

| Candidate | Expected disposition / owner to link |
|---|---|
| `docs/managed-delivery-ledger.md` | Rejected; permalink from `docs/review-generation-binding.md` (~line 190) |
| `docs/design/sol-delegation-preference.md`, `docs/design/sol-delegation-plan.md` | Superseded by `docs/design/cowboy-mcp-skills.md`; keep `docs/configuration.md#legacy-sol-delegation-transition` |
| `docs/desktop-cockpit-v4-implementation-plan.md`, `docs/desktop-cockpit-v4-parity.md` | Waves 1–5 accepted (`920fafcfc`); update refs in `docs/desktop-cockpit-v4-requirements.md` (P8) and `docs/design/shell-resilience.md`; keep any Mobile follow-up elsewhere |
| `docs/phase2-remaining-execution-plan.md` | All tasks integrated at `f9d2c9c08`; update refs in Antigravity designs and the rollout record |
| `docs/design/native-first-capability-exposure-plan.md`, `docs/design/delegation-reliability-plan.md` | Keep if open rollout exceptions or Columbus T5 work remain; otherwise permalink from release records |
| `docs/design/color-usage-audit.md` | Reproducible via `tools/color-usage-audit.ts`; permalink from `docs/design/color-system.md`; keep if pending semantic-role decisions are not recorded elsewhere |
| `docs/design/cowboy-mcp-skills-plan.md`, `docs/design/sidebar-tasks-fold-mvp-plan.md`, `docs/queue-delivery-design-2026-10-19.md`, `docs/project-picker-hidden-design.md`, `docs/design/matrix-upgrade-skill-and-gui-plan.md`, `docs/desktop-*-plan-2026-12-07.md`, `docs/design/vasco-sdd-and-spec-review.md` | Expected **keep** in this change: each holds rules not yet in Living Specs per the audit. Retire only if verification shows every such rule is already captured verbatim-equivalent in a Living Spec or retained doc |

### Out of scope (must not change)

- Any `specs/**` Living Spec requirement text, IDs or `Verified-by` anchors;
  `specs/vasco-spec.ts`; `chg-tn61bc`.
- `docs/requirements.md`, `design.md`, `docs/widget-apps*.md`,
  `docs/architecture/08-memory.md` (follow-up change).
- `docs/INDEX.md` and `tools/check-docs-index.sh` existence (current Vasco gate);
  `docs/liveview*` slug; `docs/architecture/09-frontend.md`,
  `docs/mobile-spatial-presentation.md`, `docs/architecture/multi-machine.svg`,
  `docs/frontend-performance-budgets.md`, `docs/client-opentelemetry.md`
  (direct test/build inputs).
- `web/public/app-icons/`, top-level `web/public/` icon aliases and manifest
  (installed-PWA compatibility), `config/cowboy-*.example.toml`, `packaging/`,
  `bin/cowboy`, `tools/fixtures/obsolete-zion/`,
  `components/plugin-sdk/testdata/retired-matrix/`, `tools/do-memory-mock/`,
  `docs/releases/`, `docs/experiments/`, `docs/acceptance-results/`,
  `docs/history/`.

## Done Criteria

- [ ] T1–T3 applied; every deleted file had zero remaining references on the
      rebased tree (`git grep` evidence recorded in the final report).
- [ ] T4: each candidate is either retired with all incoming links rewritten,
      or kept and listed with its concrete blocking item.
- [ ] No entry-point guidance (`AGENTS.md`, `CONTRIBUTING.md`, READMEs,
      `site/index.html`, `docs/INDEX.md`) describes `docs/requirements.md` as
      normative.
- [ ] `tools/build-matrix-icons.py` regenerates without diff beyond the removed
      duplicate output.
- [ ] Gates pass inside `nix develop`: `just docs-index-check`,
      `vasco spec check` (no new errors versus T0 baseline), `just site-check`,
      `just test-web`, and the full `just check-compact`.
- [ ] Change closed with `vasco spec close`, `Vasco-Closed:` trailer committed,
      and `vasco spec check-diff <base>..HEAD` passes.
