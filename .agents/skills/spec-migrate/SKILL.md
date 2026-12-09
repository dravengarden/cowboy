---
name: spec-migrate
description: Safely onboard an existing repository to Vasco SDD by auditing existing docs and code, scaffolding specs/, migrating Living Specs in verified batches, and tightening gates progressively.
---

# Adopt and migrate a repository to Vasco SDD

Use this skill for brownfield adoption: onboarding an existing repository
with legacy `docs/` or undocumented code into Vasco SDD
(`specs/`). Once a module's Living Specs exist, use the `spec` skill for
day-to-day changes.

Use `vasco version --format=json` (`paths.examples`) for built-in spec examples.
Optionally consult user-named reference repos (tracked blobs at a recorded SHA only).
Follow `paths.conventions` / `exemplars.md`; if paths are absent, never scan arbitrary directories.

## Vasco safety invariants

- **Isolated worktree and small commits:** work only in an isolated branch or
  worktree from freshly fetched `origin/main`. Land each stage and migration
  batch as an independent, clean, revertible commit—never one mega-commit.
- **Additive coexistence (dual-format safe):** never break existing `docs/`,
  `vasco.config.ts`, or repository CI gates while migrating.
  Stopping mid-migration must leave the repository green and consistent.
- **English source of truth:** write all Living Specs and ADRs in English.
  Never commit translated copies to Git.
- **Code and tests beat stale prose:** never blindly copy old design docs
  into `specs/`. Cross-check every migrated requirement against live code
  and tests. When an existing doc contradicts current behavior, stop and
  surface the conflict to the user ("doc drift" vs "real bug") instead of
  guessing.
- **No silent deletion or anchor fabrication:** never delete legacy docs or
  active change packages without explicit user approval, and never invent
  `Verified-by:` anchors for untested requirements.

## Stage 0 — Pre-flight and scaffold

1. Verify `vasco version --format=json` reports `spec-v1` in `features` (use
   the repo's pinned dev shell or system `vasco`). Confirm `git status` is
   clean in an isolated worktree.
2. Run `vasco spec init` (or scaffold `specs/README.md` and
   `specs/vasco-spec.ts` without modifying root `vasco.config.ts`).
3. Propose an initial module `areas` map in `specs/vasco-spec.ts` matching
   actual code boundaries, with `bloatLimits` (`maxLines: 300`,
   `maxReqs: 25`) and `requireSpec: false` initially so unmigrated areas are
   not blocked prematurely.
4. Add a concise note to the repo's `AGENTS.md` stating that new specs and
   design changes belong under `specs/` (do not add new dated plan/design
   files under `docs/`).
5. Run `vasco spec check` and the repository's existing verification gate;
   commit Stage 0 cleanly.

## Stage 1 — Read-only inventory and triage (Approval gate 1)

Inspect existing `docs/`, source modules, and tests without
editing them, then present a concise migration plan for explicit user
approval:

- **Bucket A — Migrate to Living Specs (`specs/{architecture,domains,ui}/`):**
  still-valid contracts, boundaries, and behavioral requirements.
- **Bucket B — Migrate to ADRs (`specs/decisions/adr-<id>-<slug>.md`):**
  durable architecture decisions (mark replaced ones `superseded-by`).
- **Bucket C — Keep in `docs/`:** runbooks, tutorials, setup guides,
  troubleshooting notes, and reference manuals (do not force into `specs/`).
- **Bucket D — Outdated / do not migrate:** superseded brainstorms, dated
  execution plans, and historical postmortems.

Include in the plan:
- Proposed `specs/vasco-spec.ts` `areas` and target Living Spec file paths.
- Legacy requirement IDs or anchors that must remain searchable as aliases
  (for example `RFC-001`).
- Ordered small batches (1–2 high-value modules per batch).

Do not draft Living Specs or alter existing docs until the user approves the
inventory, area map, and batch order.

## Stage 2 — Evidence-backed batch migration

Execute one approved batch (1–2 modules) at a time:

1. Read the bucket-A source docs together with the owning source files and
   test suites. List any doc-vs-code contradictions for the user to resolve
   before finalizing the spec.
2. Author concise English Living Specs (`specs/{architecture,domains,ui}/`
   and `specs/decisions/`):
   - Stay within `bloatLimits` (`maxLines`, `maxReqs`); split large domains
     by cohesion rather than creating monoliths.
   - Preserve legacy IDs as aliases so existing references remain queryable.
   - Attach `Verified-by:` only to real, verified tests, stories, or checks.
     Leave genuinely untested requirements unanchored so `vasco spec audit`
     reports real coverage gaps accurately.
3. Run `vasco spec check` and the repository's verification gate.
4. Present the batch for user review (using read-only review when available) and incorporate feedback before committing.

## Stage 3 — Legacy source cutover (Approval gate 2)

Eliminate dual sources of truth safely after each batch is committed:

- Never delete or overwrite migrated `docs/` files silently. Propose for
  explicit user approval whether each migrated doc becomes a thin pointer
  to its canonical `specs/<path>` (preserving existing links and doc index
  checks) or is removed.
- Update `specs/README.md` and `docs/INDEX.md` (if present) and verify all
  repository checks stay green.

## Stage 4 — Progressive governance

Tighten enforcement only after Living Specs prove stable in daily use:

1. Wire `vasco spec check` into the repository's standard verification gate
   so committed specs stay valid.
2. Flip `requireSpec: true` per stabilized `area` in `specs/vasco-spec.ts`
   rather than enabling it repo-wide on day one.
3. Add `vasco spec check-diff <base>..HEAD` once active work flows through
   `specs/changes/` and `Vasco-Closed:` / `Vasco-Sync:` trailers.
4. Run `vasco spec audit` after rollout to review remaining unverified
   requirements and plan follow-up batches or tests.
