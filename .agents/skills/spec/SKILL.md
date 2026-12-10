---
name: spec
description: Right-size specification work, discover living requirements, draft and obtain user approval of scoped changes, and verify and close Git-backed Vasco specs.
---

# Spec-driven development

English Markdown in Git is always the sole source of truth. Users may read
translations or annotate in other languages; map feedback against canonical
English quotes and write all edits in English. Do not maintain translated
spec copies or mirror live agent task state.

Use `vasco version --format=json` (`paths.examples`) for built-in spec examples.
Optionally consult user-named reference repos (tracked blobs at a recorded SHA only).
Follow `paths.conventions` / `exemplars.md`; if paths are absent, never scan arbitrary directories.

## Triage before editing

- **Tier 1 — trivial or existing-contract fix:** fix directly, add regression
  verification and update affected living requirements with a
  `Vasco-Sync: req-<id>` commit trailer. For anchor-only additions
  (`Verified-by:`), use `Vasco-Editorial: <reason>`.
- **Tier 2 — scoped change:** create a package under
  `specs/changes/chg-<id>-<slug>/` with English `spec.md` and static
  `spec.ts`. Obtain user approval, commit the approval checkpoint,
  implement and verify, then run `vasco spec close`.
- **Tier 3 — cross-module architecture:** use an architecture change package
  covering boundaries, alternatives, invariants, migration and compatibility;
  request design review before approval and implementation.

No blocking edit hooks: triage is a workflow decision, not an edit lock.
Use living specs for durable requirements and change packages only for
in-flight changes.

## Choose a kind

- `feature`: new capabilities or changed behavior; living spec delta.
- `bug`: complex defect, reproduction, cause, fix and regression guard.
- `architecture`: boundaries, protocols, migrations and decisions.
- `ops`: blast radius, pre-flight, cutover, rollback and post-deploy receipt.
- `other`: explicit escape hatch only when the first four do not apply.

Areas (including UI) are independent of kinds. Custom kinds and their
templates and approval/delta requirements belong in `specs/vasco-spec.ts`.

## Approval and close

- Use `vasco spec delta-init` to stamp `@ sha256:<12-hex>` baselines for
  modified or removed requirements against committed living specs.
- Present the canonical draft and digest from `vasco spec status` for
  review. Never self-compute or self-supply `--digest` without explicit
  user approval of that exact digest. Use only the digest explicitly
  approved by the user. Amendments require fresh approval; amend alone
  does not restore approval.
- Commit the approval checkpoint immediately after approval. Every kind,
  including approval-exempt custom kinds, requires a committed pre-close
  checkpoint matching the package on disk.
- Integrate the living spec deltas and attach meaningful `Verified-by:`
  anchors; run the owning repository's gate and `vasco spec check`.
  Do not commit living spec deltas before close: baselines compare to HEAD.
- Close the change, commit the integrated specs and package deletion with
  the emitted `Vasco-Closed:` trailer, and run `vasco spec check-diff`.
  Never squash branches containing `Vasco-Closed:` commits: the first
  parent preserves the archived package. Use merge or commit-preserving
  rebase instead.

Put `Vasco-Closed:`, `Vasco-Sync:`, and `Vasco-Editorial:` in the same final
contiguous trailer paragraph as any other commit trailers, such as
`Co-Authored-By:`. Do not separate them with a blank line:
`git interpret-trailers --parse` only reads the final trailer paragraph.

## Spec GC (Minor and Major)

One workflow owns both Minor and Major GC; decide from `vasco spec audit`
rather than waiting for a separate trigger:

- **Minor GC (per change):** handled automatically during `vasco spec close`
  (integrate deltas, remove `specs/changes/<dir>/`, and note L1 bloat
  warnings without blocking delivery).
- **Major GC (periodic or on-demand):** run `vasco spec audit --json` when
  checking spec health or when L2 bloat, stale changes, or unverified
  requirements accumulate.
  - **Structure-only edits (no human approval required):** split oversized
    Living Specs into focused modules while keeping every `req-<id>` and its
    normative text verbatim, update `specs/vasco-spec.ts` area mappings, and
    repair or backfill accurate `Verified-by:` anchors. Verify with
    `vasco spec check` and commit with a clear summary.
  - **Semantic or destructive edits (explicit user approval required):**
    never delete or abandon stale `specs/changes/` packages, or remove,
    merge, or alter the meaning of existing `req-<id>` requirements without
    first presenting a concise list and receiving explicit user approval.

## CLI quick reference

| Command (after `vasco spec`) | Purpose |
|---|---|
| `init` | Scaffold specs |
| `new <slug> --kind=<kind>` | Create change package; add areas and targets as needed |
| `delta-init <chg-id> <req-id>...` | Stamp baseline hashes |
| `index` | List living specs and active changes |
| `context <paths...>` | Find governing specs |
| `query <text>` | Find IDs, aliases, titles, areas or anchors |
| `status --json` | Inspect active changes, state and digest |
| `approve <chg-id> --digest=<user-approved-digest>` | Record explicit approval |
| `amend <chg-id> --reason=<why>` | Record amendment intent |
| `close <chg-id> [--apply]` | Validate checkpoint, integrate delta if requested, remove package |
| `history <chg-id>` | Retrieve closed package from Git |
| `check` | Validate specs, baselines and anchors |
| `check-diff <base>..HEAD` | Verify commit trailers and write barrier |
| `audit` | Inspect stale changes and verification gaps |

Use `vasco spec --help` for exact flags.
