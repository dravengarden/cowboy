# Vasco Spec-Driven Development (SDD) & Matrix Read-Only Spec Review / Bilingual Reader

Status: Revision 3 — Finalized after Opus Max Round 1 & Round 2 Design Reviews (2026-12-09; 0 Critical/High remaining)  
Owners: `dravengarden/vasco` (Phase 1 core engine, DSL, CLI, provider plugin) & Matrix (`web/` + Controller/Machine, Phase 2 Desktop IDE review, session binding & optional bilingual reading layer)

---

## Revision History (Closure of Round 1 & Round 2 Review Findings)

- **Round 1 (`call-wbczc9g2`) → Revision 2**: Closed all 5 High findings (#1 Approve snapshot pinning/TOCTOU, #2 Machine hardened Git + pure Vasco entrypoint, #3 Codex subscription `token_refresh: false` / `REFRESH_REFUSED_URL` guard + probe gate, #4 committed checkpoint archive guarantee, #5 baseline-hash cross-worktree conflict detection + CommonMark parser) and 12 Medium + 1 Low findings (#6–#18).
- **Round 2 (`call-6dw9a7sp`) → Revision 3**: Verified all 5 High findings closed (0 Critical/High remaining) and resolved the 2 remaining Medium + 4 Low items plus 2 precision notes:
  - Unified `close` / `check` baseline semantics: `MODIFIED`/`REMOVED` `@ sha256:...` baselines always compare against committed `HEAD:` (`C^1`) while verifying the working-tree Living Spec integrates the delta (with optional `vasco spec close --apply` mechanical application).
  - Retained **all 6** `work-item` subcommands (`list|new|show|path|validate|rm`) under `api_version: 2` + explicit Columbus migration step before retiring `work-item` in a future `api_version: 3`.
  - Decoupled Git archive checkpoint from `requireApproval`: all kinds require a committed `HEAD` change package before `close`; `approved.digest` is verified only when `requireApproval !== false`.
  - Tightened `ZH`-only Approve guardrail: every translatable block must be `verified` (`pending`, `unverified`, and `failed` all disable `⌘⇧↵`).
  - Specified dedicated bilingual GFM table renderer (shared column tracks / interleaved rows inside a single `<table>`) instead of detached per-row Markdown parsing.
  - Corrected SQLite migration sequence (`0091`/`0092` paired with Postgres `0116`/`0117`, including DB-persisted `active_spec_id`), `CR-0..CR-13` alias range, Phase 2 probe step ordering (before UI/translation wiring), explicit `artifact-browser.md:89-91` update note, and `src/plugin_process.rs:332-372` isolated Bun launch contract for `eval-bundle`.

---

## 1. Executive Summary & Problem Statement

Engineering across multi-repo workspaces (Columbus) and standalone projects (Matrix and future repos) currently suffers from four compounding failure modes:

1. **Document sprawl and drift**: Ad-hoc dated plans and designs accumulate in `docs/` (`*-design-2026-12-07.md`, `*-plan.md`; Matrix currently has 523 Markdown files totaling 7.19 MB). Neither humans nor agents know which file represents the currently active system truth.
2. **Legacy `work-items/` mismatch**: Vasco's existing `work-items/` (`item.ts` + single Markdown file) handles coarse cross-repo handoffs, but does not model Living Specs, requirement-level verification anchors, approval digests, or conflict detection across concurrent changes.
3. **Heavyweight SDD tools fail in practice**: SDD frameworks that hard-lock `Edit`/`Write` via `PreToolUse` hooks or commit stale archive folders (`changes/archive/`) and AI-generated file summaries create bureaucratic friction for small fixes and poison agent `rg`/`glob` search with obsolete drafts.
4. **High-friction spec review & language ergonomics**: Reviewing long English specs requires fast Vim-native navigation, immutable inline annotations tied reliably to the current session's active spec, and optional low-latency English-to-Chinese reading/comparison—without ever polluting Git with translations or drifting away from English as the canonical source of truth.

### Core Design Decisions (Locked)

1. **Ownership split**:
   - **Vasco (`dravengarden/vasco`)** owns the portable, runtime-neutral SDD engine: `src/spec/` (strictly one-way dependent on zero-dependency `src/dsl/`), pure zero-Git evaluation entrypoints, `vasco spec` CLI commands, Git write-barrier checks, and `plugins/vasco-spec` (Claude/Codex/Antigravity portable skills + lightweight non-blocking context hints).
   - **Matrix** owns the **100% read-only (immutable)** IDE review experience built on existing Cockpit v4 `DesktopArtifactBrowser` + `DesktopDocReview`: reliable session-to-spec association, Vim-first block-level annotations, preset prompt actions (including snapshot-pinned, digest-bound Approve), and an optional English→Chinese translation/comparison layer defaulting to the user's existing **Codex subscription (`gpt-6-luna`, `reasoning_effort: "none"`)** under Matrix's strict zero-refresh OAuth guard, with Controller-side persistent block-hash caching and pluggable API-key providers.
2. **Living Specs vs Active Changes (Git PR mental model)**:
   - `specs/` holds **Living Specs** organized by system module (`architecture/`, `domains/`, `ui/`, `decisions/`): strictly current effective truth.
   - `specs/changes/chg-<6char>-<slug>/` holds active change packages (`spec.md`, `spec.ts`, optional `evidence/`): the in-flight delta.
   - **No working-tree `specs/archive/` directory**: Every change package is committed to Git `HEAD` before closing; during `vasco spec close <chg-id>`, the delta is verified against `HEAD:` baselines and integrated into the target Living Specs (either already integrated in the working tree or applied via `--apply`), the change directory is deleted via `git rm`, and the closing commit records a `Vasco-Closed: chg-<6char>` trailer. Git history (`C^1` of the `Vasco-Closed:` commit) is the immutable archive (`vasco spec history <chg-id>`).
3. **English in Git is ALWAYS the sole source of truth**:
   - Translations never enter Git.
   - Annotations made in Chinese or Bilingual Comparison mode always anchor to the canonical English source block and explicitly inform the agent that a translation was viewed and all spec edits must be written in English.
4. **Zero-write Matrix coupling**:
   - Matrix never directly mutates `spec.ts` or `spec.md`. Every review action—compiled annotations (`⌘↵`) or Approve (`⌘⇧↵`)—exits through the single Session prompt channel.

---

## 2. Phase 1: Vasco SDD Core Engine (`dravengarden/vasco`)

### 2.1 Module Boundary & API v2 Compatibility Invariants

Vasco's existing architecture (`docs/architecture.md`) enforces:
- `src/dsl/` is strictly zero-dependency and self-contained so consumer repos can mirror it byte-for-byte in CI.
- CLI API version 2 compatibility (`vasco version --format=json` reports `"api_version": 2` and adds `"features": ["spec-v1"]` so consumers such as Matrix can feature-detect safely).
- Static zero-eval TypeScript contract parsing (`src/dsl/inert-parser.ts`) + closed-object schema validation (`src/dsl/schema.ts`).

**Backward compatibility (#6)**:
- **Retain ALL 6 `work-item` subcommands (`list`, `new`, `show`, `path`, `validate`, `rm`) under `api_version: 2`** throughout Phase 1 and Phase 2 so Matrix's `code_context.rs` (`CreateSessionDialog.tsx`), Columbus's 28 active work items, and `plugins/vasco-core/skills/work-item/SKILL.md` remain 100% functional. Removing legacy `work-item` commands happens ONLY after Matrix and Columbus finish migrating and is versioned as an explicit **`api_version: 3`** milestone.
- **Do NOT add a `spec` key to root `vasco.config.ts`** (which uses closed-object validation in `src/dsl/schema.ts` and would cause older `vasco`/`lasso` binaries to fail with `UNKNOWN_KEY`). Instead, repository-level spec configuration lives in a dedicated file **`specs/vasco-spec.ts`** (optional; omitted for zero-config single-repo adoption).

New module layout:

```text
src/
├── dsl/
│   ├── contracts.ts      # Unchanged root WorkspaceConfig / Project / WorkItem (API v2 safe)
│   ├── spec-contracts.ts # NEW: zero-dep SpecConfig (`specs/vasco-spec.ts`) & SpecChange (`spec.ts`)
│   └── ...               # Remains strictly zero-dependency
├── spec/                 # NEW: strictly depends one-way on src/dsl/ (pure core has zero git/fs side effects)
│   ├── pure.ts           # Pure zero-Git/zero-FS parser, canonical digest, index, conflict & anchor logic
│   ├── model.ts          # Parsed LivingSpec, Requirement, DeltaEntry, Anchor, ChangePackage types
│   ├── markdown.ts       # CommonMark-compliant block/heading parser skipping fenced/indented code & HTML
│   ├── digest.ts         # Single canonicalizer & SHA-256 digest (spec.md + spec.ts governance fields)
│   ├── indexer.ts        # <20ms in-memory on-demand index, area matching, query
│   ├── check.ts          # Deterministic validator, baseline-hash conflict check, anchor & bloat detector
│   ├── write-barrier.ts  # Trailer-based diff guard (`%(trailers:...)`, `--no-merges`, `--cc`)
│   ├── lifecycle.ts      # init, new, approve, amend, close, history
│   └── templates.ts      # Built-in 5 kind templates + custom kind template loader
├── core/
│   ├── git.ts            # Hardened read-only Git runner (GIT_OPTIONAL_LOCKS=0, no fsmonitor/hooks/filters/fetch)
│   └── work-items.ts     # Retained full API v2 compat (list|new|show|path|validate|rm) until API v3 retirement
└── main.ts               # Adds `vasco spec ...` + pure stdin entrypoint `vasco spec eval-bundle --stdin`

plugins/
├── vasco-core/
├── vasco-hooks/
└── vasco-spec/           # NEW: portable Claude + Codex + Antigravity skills & lightweight hooks
```

### 2.2 Repository Layout (`specs/`)

Single-repo adoption works with **zero configuration** (defaulting to `specs/` when present) and scales recursively into monorepos and multi-repo Columbus workspaces:

```text
<repo>/
└── specs/
    ├── vasco-spec.ts              # Optional static TS DSL config (areas, custom kinds, visibility, bloat limits)
    ├── README.md                  # Thin root map (not an encyclopedia)
    ├── architecture/              # System boundaries, transport, runtime contracts
    │   └── memory.md
    ├── domains/                   # Domain behavior & business rules
    │   └── managed-calls.md
    ├── ui/                        # Desktop/Mobile interaction & design contracts
    │   └── artifact-browser.md
    ├── decisions/                 # Durable ADRs (append-only or superseded-by links)
    │   └── adr-a1b2c3-spec-source-of-truth.md
    └── changes/                   # ONLY currently in-flight changes; deleted on close
        └── chg-k9m2p4-bilingual-reader/
            ├── spec.md            # Human- & agent-readable change spec (English)
            ├── spec.ts            # Static TS DSL metadata (inert-parsed, no eval)
            └── evidence/          # Optional screenshots, traces, benchmarks
```

**Immutable Git archive semantics (#4, decoupled from `requireApproval`)**:
Keeping closed changes in `changes/archive/` degrades both human scanning and agent `rg`/`glob` retrieval over time. However, "Git history is the archive" ONLY holds if the change package is guaranteed to exist in a retained parent commit before deletion, **for every kind (including `requireApproval: false` custom kinds)**:
1. **Committed pre-close checkpoint (all kinds)**: Before closing, `specs/changes/chg-<id>-<slug>/{spec.md,spec.ts}` MUST already be committed in Git `HEAD` and match the working-tree copy. For kinds with `requireApproval !== false`, `vasco spec approve` writes `approved` (including `blob` OID) into `spec.ts` and this checkpoint commit immediately follows approval.
2. **Pre-close check**: `vasco spec close <chg-id>` **fails closed** unless `HEAD:specs/changes/<dir>/{spec.md,spec.ts}` exists and matches the working-tree files. When `requireApproval !== false`, `close` additionally requires `canonicalSpecDigest(HEAD:spec.md, HEAD:spec.ts) === approved.digest`.
3. **Close commit (unified baseline + integration semantics)**: `vasco spec close <chg-id>` validates all `MODIFIED`/`REMOVED` `@ sha256:...` baselines against committed `HEAD:` Living Specs, verifies that the working-tree Living Specs reflect the integrated delta (or mechanically writes the delta into the working tree when passed `--apply`), verifies required `targets` exist, runs `git rm -r specs/changes/<dir>`, and emits the required `Vasco-Closed: chg-<6char>` trailer for closing commit `C`.
4. **Check-diff verification**: `vasco spec check-diff` verifies for every commit `C` carrying `Vasco-Closed: chg-<6char>` that its first parent `C^1` contains `specs/changes/chg-<6char>-*/{spec.md,spec.ts}` (and matches `approved.digest` whenever `approved` is present or the kind has `requireApproval !== false`).
5. **History retrieval**: `vasco spec history <chg-id>` finds commit `C` via `%(trailers:key=Vasco-Closed,valueonly=true)` (never `--grep`) and reads the archived `spec.md` & `spec.ts` from **`C^1`**.
6. **No-squash invariant**: Branches containing `Vasco-Closed:` commits MUST NOT be squashed across the checkpoint commit and close commit (merge or preserve-commit rebase only).

### 2.3 Change Kinds (5 Built-In + Project Extensibility)

Grounded in empirical analysis of Matrix's 523 docs, recent 120 commits, and Columbus's 28 active work items, **module/layer (`areas` + Living Spec files)** and **change nature (`kind`)** are strictly orthogonal:

| Built-in `kind` | Scope | Required Template Sections | Living Spec Delta on Close |
| :--- | :--- | :--- | :--- |
| `feature` | Product capabilities & UI interaction changes (`ui` is an `area`, never a separate `kind`) | Goal, Delta (`ADDED` / `MODIFIED` / `REMOVED` requirements), Verification (`Verified-by:`) | Required (unless `requireLivingSpecDelta: false` override in config) |
| `bug` | Complex defects, races, production freezes (trivial bugs use direct commit + `Vasco-Sync:`) | Symptom & Reproduction, Root Cause, Fix & Regression Guard | Optional if existing `req-` already stated the invariant; attach regression `Verified-by:` |
| `architecture` | Cross-module boundaries, protocols, large refactors, migrations, retirements | Context, Options & Trade-offs, Decision & Invariants, Migration / Compatibility | Required (`specs/architecture/` and/or `specs/decisions/`) |
| `ops` | Infrastructure, kernel/runtime upgrades, rollouts, data backfills, secrets, observability | Blast Radius, Pre-Flight Checks, Execution / Cutover Plan, Rollback Plan, Post-Deploy Receipt | Optional (update runbook/ops Living Spec if operational invariant changed) |
| `other` | Explicit escape hatch for audits, spikes/experiments, perf investigations, one-off cleanups | Background / Goal, Done Criteria (freeform body) | Optional (no forced fake requirements on close) |

- **`ui` is NOT a `kind`**: Most real features touch both backend and UI; separating `ui` into `areas` (`specs/ui/`) eliminates classification ambiguity.
- **`ops` stays built-in**: Operational/release/infra changes account for ~10–15% of Matrix/Columbus work and require pre-flight, cutover, rollback, and verification discipline.
- **`other` instead of `general`**: Explicit escape hatch prevents lazy default dumping.
- **Extensibility**: Any repo can register custom kinds (e.g., `experiment`, `rfc`) in `specs/vasco-spec.ts`.

### 2.4 Static TypeScript DSL Contracts & Canonical Digest (`src/dsl/spec-contracts.ts`)

All contracts obey Vasco's inert-parser rules (pure static literal AST, closed-object validation, 4-part JSDoc, zero `eval`):

```ts
export const BUILTIN_SPEC_KINDS = defineEnum([
  "feature",
  "bug",
  "architecture",
  "ops",
  "other",
] as const);

export interface SpecAreaConfig {
  /** Glob patterns matching source paths owned by this area. */
  readonly paths: readonly string[];
  /** Living Spec files or directories governing this area (may include transitional `docs/` paths during Phase 2). */
  readonly specs: readonly string[];
  /** When true, multi-file/contract changes in this area warn or require a change spec in CI. */
  readonly requireSpec?: boolean;
}

export interface SpecKindConfig {
  /** Relative path to Markdown template for `vasco spec new --kind=<name>`. */
  readonly template: string;
  /** Whether closing this kind requires a recorded approval digest (default: true). */
  readonly requireApproval?: boolean;
  /** Whether closing requires at least one Living Spec file modification (default varies by kind). */
  readonly requireLivingSpecDelta?: boolean;
}

/** Root spec configuration in `specs/vasco-spec.ts` (separate from `vasco.config.ts` for API v2 compatibility). */
export interface SpecConfig {
  readonly version: 1;
  readonly visibility?: "public" | "private";
  readonly areas?: Readonly<Record<string, SpecAreaConfig>>;
  readonly kinds?: Readonly<Record<string, SpecKindConfig>>;
  readonly bloatLimits?: {
    readonly maxLines?: number; // default: 300
    readonly maxReqs?: number;  // default: 25
  };
}

/** Static metadata in `specs/changes/chg-<6char>-<slug>/spec.ts`.
 *  Prohibition: never store mutable workflow `status` here; status is derived
 *  deterministically from `approved.digest` vs current canonical digest.
 */
export interface SpecChange {
  readonly version: 1;
  /** Prefixed lowercase Crockford Base32 ID: `/^chg-[0-9a-hjkmnp-tv-z]{6}$/`. */
  readonly id: string;
  readonly title: string;
  readonly kind: string; // validated against built-ins ∪ specs/vasco-spec.ts kinds
  readonly areas: readonly string[];
  /** Target Living Spec paths (allowed to be not-yet-created during Draft; must exist on close). */
  readonly targets: readonly string[];
  /** Creation timestamp in RFC 3339 UTC. */
  readonly created: string;
  /** Cross-repo or ADR references (e.g. `columbus:chg-ab12cd`, `adr-x9y8z7`). */
  readonly refs?: readonly string[];
  /** Recorded ONLY when user approves a specific canonical digest. */
  readonly approved?: {
    /** Canonical SHA-256 covering normalized `spec.md` AND governance fields of `spec.ts`. */
    readonly digest: string; // `sha256:<64-hex>`
    /** Git blob OID (`git hash-object`) of the exact approved `spec.md` for `D` diff vs approved. */
    readonly blob: string;   // `<40-hex>` or `<64-hex>` sha256 git object
    readonly at: string;     // RFC 3339 UTC
    readonly by: string;     // human identity
  };
  /** Post-approval amendment intent log (NEVER re-approves a change on its own). */
  readonly amendments?: readonly {
    readonly reason: string;
    readonly at: string;
    readonly priorDigest: string;
  }[];
}
```

**Single Canonicalizer & Tamper-Resistant Approval Digest (#1, #7)**:
`canonicalSpecDigest(specMdBytes, specMeta)` is implemented in one place (`src/spec/digest.ts`) and reused by Vasco CLI and Machine's pure evaluator (the browser NEVER computes approval digests locally):
1. Decode `spec.md` strictly as UTF-8; strip a single leading UTF-8 BOM (`\uFEFF`) if present; do NOT apply Unicode NFC/NFD normalization (preserve exact code points).
2. Normalize `\r\n` and `\r` to `\n`.
3. Strip trailing ASCII horizontal whitespace (`[ \t]+`) from every line; normalize trailing newlines at EOF to exactly one `\n`.
4. Build a canonical JSON object over the governance-relevant metadata fields of `spec.ts`: `{ id, kind, areas: [...sorted], targets: [...sorted], refs: [...sorted] }` (canonical key order, no extra whitespace).
5. Hash `"vasco-spec-v1\0" || canonicalMetaJson || "\0" || normalizedSpecMd` with SHA-256 → `sha256:<64-hex>`.

**Derived Change State (#7)**:
- `Draft`: `approved` is absent.
- `Approved`: `approved` is present AND `approved.digest === canonicalSpecDigest(spec.md, spec.ts)`.
- `Amended (Unapproved)`: `approved` is present AND `approved.digest !== canonicalSpecDigest(spec.md, spec.ts)` (including when `kind`, `areas`, `targets`, `refs`, or `spec.md` changed, or when `vasco spec amend --reason="..."` was recorded).
- **`amend` never restores `Approved`**: `vasco spec amend` only records the reason and `priorDigest`; status stays `Amended (Unapproved)` until the user issues a fresh digest-bound Approve prompt and `vasco spec approve --digest=...` updates `approved`. `plugins/vasco-spec` explicitly prohibits agents from self-computing or supplying `--digest` without user approval.

### 2.5 Living Spec Format, Normative Delta Syntax & `Verified-by:` Anchors

Living Specs are plain, readable English Markdown—**no AI-generated top-of-file summaries**. Structure itself provides 3-level progressive disclosure:

```markdown
# Memory Architecture

How Matrix delegates long-term memory to Zion while isolating provider variants.

### req-a1b2c3 (CR-13): Agent-facing IDs use prefixed Crockford Base32
Opaque non-secret entity IDs MUST be minted via `model::short_id` as prefixed
lowercase Crockford Base32; legacy IDs MUST remain valid forever.
- Verified-by: `test:model::short_id::roundtrip_prefixed_ids`
- Verified-by: `check:test-rust-filter short_id`
```

- **Legacy alias support (#15)**: Headings optionally carry a parenthesized legacy alias `### req-<6char> (CR-13): <title>` so Phase 3 migration of Matrix's `docs/requirements.md` preserves `CR-0`..`CR-13` links (`docs/requirements.md:938` begins at `CR-0`) and `vasco spec query CR-13` lookups without breaking `AGENTS.md`.
- **CommonMark-compliant parser (#5)**: `src/spec/markdown.ts` tracks fenced code blocks (`` ``` `` / `~~~` with matching fence length), indented code blocks, and HTML blocks so heading/requirement examples inside documentation code fences are NEVER parsed as live requirements.
- **Normative Change Delta Syntax with `HEAD:` Baseline Hashes (#5)**:
  In `specs/changes/chg-.../spec.md`, requirement deltas use explicit headings:
  - `### ADDED req-<6char>: <title>`
  - `### MODIFIED req-<6char> @ sha256:<12-hex>: <title>` — `<12-hex>` is the prefix of the canonical SHA-256 hash of the existing Living Spec `req-<6char>` block at draft time (stamped automatically by `vasco spec delta-init` or `vasco spec new`).
  - `### REMOVED req-<6char> @ sha256:<12-hex>: <title>`
  **Consistent baseline comparison rule**: Both `vasco spec check` and `vasco spec close` compare every `@ sha256:<12-hex>` baseline against the **committed `HEAD:` Living Spec** (which becomes `C^1` at close time), NOT against the already-edited working-tree Living Spec:
  - If Session A merged an update to `req-x` into `main` and Session B merged `main`, `HEAD:` now has A's hash ≠ B's `@ sha256:...` baseline → `check` and `close` **fail closed**, preventing silent overwrite.
  - When `HEAD:` matches B's baseline and the agent integrates B's delta into the working-tree Living Spec prior to running `just check` / `vasco spec close`, `check` sees (`HEAD:` == baseline AND working-tree Living Spec reflects the updated/removed requirement) and **passes cleanly**. (Running `vasco spec close --apply` can also apply the delta mechanically before `git rm` if the working tree has not yet edited the Living Spec.)
- **Refactor-Resilient `Verified-by:` Anchors (#17)**:
  1. `test:<identity>` — identity-first (`test:<crate-or-pkg>::<module>::<test_name>`) with optional file hint (`test:<path>::<test_name>`). Deterministic `check` verifies the symbol is immediately preceded by a real test declaration (`#[test]`, `#[tokio::test]`, `#[sqlx::test]`, `test(`, `it(`, `func Test`) and NOT commented out or `#[ignore]`d. If a file-hinted test moved during a structure-ratchet refactor (`just structure-check`), `check` locates the test identity elsewhere, emits a **warning** instead of a hard failure, and offers `vasco spec check --fix-anchors`. `vasco spec audit` can optionally resolve anchors against real runner inventories (`cargo nextest list` / `bun test`).
  2. `story:<path>::<ExportName>` — verifies Storybook file exists and exports `<ExportName>`.
  3. `check:<recipe>` — verifies named recipe exists in `justfile` (or configured CI target).
  4. `manual:<note>` — explicit human verification (requires non-empty note; surfaced in `vasco spec audit`).

### 2.6 On-Demand Indexing, Conflict Detection & Write Barrier

1. **No committed `index.json`**: `vasco spec index`, `context`, and `query` scan `specs/` live (`<20ms`).
2. **Deterministic Validation (`vasco spec check`)**:
   - **Hard errors**:
     - Schema errors in `specs/vasco-spec.ts` or any `spec.ts`.
     - Duplicate `req-<6char>` IDs across **Living Specs** (or duplicate `ADDED req-<6char>` across active changes; `MODIFIED`/`REMOVED` deltas are excluded from duplicate-ID checks against their target Living Spec).
     - Baseline hash mismatch on any `MODIFIED` or `REMOVED` delta (`@ sha256:...` ≠ committed `HEAD:` Living Spec requirement hash; working-tree edits integrating the delta are allowed while `HEAD:` matches the baseline).
     - Two active changes in the same tree declaring `MODIFIED`/`REMOVED` on the same `req-<6char>`.
     - Broken `story:` / `check:` anchors or completely missing `test:` identities.
     - Broken local `refs:` (checked first in active `specs/changes/`, then in `Vasco-Closed:` commit history so closing an upstream change never breaks downstream references — #10).
     - Missing `targets` files at **`vasco spec close`** time (during `Draft`/`Approved`, `targets` may name a not-yet-created Living Spec path under `specs/` — #10).
     - Uncommitted change package during `vasco spec close` (all kinds), or unapproved change when `requireApproval !== false` (#4).
   - **Warnings (non-blocking unless `--strict`)**:
     - Cross-repo `refs:` (`columbus:...`) when running inside a standalone single-repo worktree instead of workspace root (#10).
     - Relocated `test:` file hints (fixable via `--fix-anchors`, #17).
     - Two active changes targeting the same Living Spec file or overlapping `areas`.
     - **L1 Minor GC bloat**: Living Spec exceeds `maxLines` (300) or `maxReqs` (25).
     - Active change stale > 30 days.
   - **Semantic conflicts** remain excluded from `check` and delegated to on-demand `vasco spec audit` / external reviews.
3. **Exact Write-Barrier Semantics (`vasco spec check-diff <base>..HEAD` in `pre-push` & CI — #9)**:
   - Protected paths are derived dynamically from all configured `specs` paths in `specs/vasco-spec.ts` (defaulting to `specs/{architecture,domains,ui,decisions}/`).
   - Run over commits in `<base>..HEAD`:
     - For every non-merge commit (`--no-merges`), inspect its own diff (`git diff-tree --no-commit-id --name-only -r <sha>`). If it touches any protected Living Spec path, require at least one structured trailer parsed via **`git log -1 --format=%(trailers:key=...,valueonly=true)`** (never `--grep`):
       - `Vasco-Closed: chg-<6char>` — AND verify `<sha>^1` contains `specs/changes/chg-<6char>-*/{spec.md,spec.ts}` (matching `approved.digest` when `approved` is present or `requireApproval !== false`) and `<sha>` deletes it;
       - `Vasco-Sync: req-<6char>[, req-...]` — small bugfix / minor contract sync in the same commit;
       - `Vasco-Editorial: <reason>` — pure prose clarification or `Verified-by:` anchor addition.
     - For merge commits, inspect ONLY non-trivial conflict resolutions via `git diff-tree --cc`; clean merges from `origin/main` pass without needing a synthetic trailer.
4. **Hardened Vasco Read-Only Git Runner (#2)**:
   - `src/core/git.ts` separates read-only Git invocations from mutating ones and passes `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_NO_LAZY_FETCH=1`, `GIT_ALLOW_PROTOCOL=""`, `core.fsmonitor=false`, `core.hookspath=/dev/null`, `core.pager=cat`, `log.showsignature=false`, and blanked repository filter keys on worktree-reading commands (`status`, `diff`, `hash-object`).
5. **Right-Sizing Triage & Provider Plugin (`plugins/vasco-spec`)**:
   - No blocking `PreToolUse` edit locks. Portable Claude/Codex/Antigravity skills teach Tier 1 (direct fix + `Vasco-Sync:`/`Verified-by:`) vs Tier 2 (scoped `chg-` + approval checkpoint + `close`) vs Tier 3 (cross-module architecture + design review), forbid self-computing `--digest`, prohibit squashing spec-closing commits, and instruct agents about **bilingual reading** (English in Git is sole source of truth; interpret Chinese annotations against canonical English quotes and edit strictly in English).

### 2.7 CLI Surface (`vasco spec`)

| Command | Purpose |
| :--- | :--- |
| `vasco spec init` | Scaffold `specs/` directory and `specs/README.md` |
| `vasco spec new <slug> --kind=<k> [--area=<a>] [--target=<p>]` | Mint `chg-<6char>`, create `spec.md` from kind template + `spec.ts` |
| `vasco spec delta-init <chg-id> <req-id>...` | Stamp current Living Spec `@ sha256:<prefix>` baseline hashes into `spec.md` |
| `vasco spec index [--json]` | Live 3-layer tree & metadata summary (`<20ms`) |
| `vasco spec context <paths...> [--json]` | Relevant Living Specs, active changes & L1 alerts for touched paths |
| `vasco spec query <text> [--json]` | Lookup by `req-`/`chg-` ID, legacy alias (`CR-13`), title, area, or anchor |
| `vasco spec status [--base=<ref>] [--json]` | Touched/active changes, derived state, canonical digest & `blob` OID |
| `vasco spec approve <chg-id> --digest=<sha256:...>` | Verify digest, write `approved` (`digest`, `blob`, `at`, `by`) to `spec.ts` |
| `vasco spec amend <chg-id> --reason="<why>"` | Log amendment intent (`priorDigest`); keeps state `Amended (Unapproved)` |
| `vasco spec close <chg-id> [--apply]` | Verify `HEAD` checkpoint + approval (if required) + `HEAD:` delta baselines + targets & working-tree integration (or apply via `--apply`) → `git rm` + emit `Vasco-Closed:` |
| `vasco spec history <chg-id>` | Locate `Vasco-Closed:` via `%(trailers)` and read archived snapshot from `C^1` |
| `vasco spec check [--base=<ref>] [--strict] [--fix-anchors] [--json]` | Schema, ID, baseline conflict, anchor, bloat & write-barrier validation |
| `vasco spec eval-bundle --stdin` | Pure zero-Git/zero-FS JSON entrypoint for Matrix Machine (pre-read bytes → parsed index/status/digest) |
| `vasco spec audit [--json]` | Stale changes, `manual:` anchors, unverified `req-`s, `nextest`/runner anchor cross-check, L2 bloat |

---

## 3. Phase 2: Matrix Desktop Spec Review & Bilingual Comparison Layer

*Scope note (#16)*: Phase 2 delivers full Desktop Spec Review and Bilingual Comparison in Cockpit v4. Mobile currently has no `DesktopDocReview` equivalent; a dedicated Mobile interleaved bilingual reader will follow separately under `docs/mobile-spatial-presentation.md` so mobile horizontal swipe performance is never regressed.

### 3.1 Safe Machine Inspection & Pure Read-Only Invariant (#1, #2, #6)

1. **Zero write endpoints for specs**: Matrix never writes `spec.ts` or `spec.md`. All review feedback (`⌘↵`) and preset Approve (`⌘⇧↵`) stage into the bound session's prompt composer via `useReviewTarget`.
2. **Hardened Protocol-70 Read Plane + Isolated Pure Vasco Evaluation (#2 — Zero Machine Wire Churn)**:
   - Machine NEVER executes Vasco's Git subprocesses or bare `git status` on agent-writable worktrees.
   - Instead of bumping the Machine wire protocol or recycling active sessions, Controller reads `specs/` trees, files, worktree/branch changes, `Vasco-Closed:` commits, and `approved.blob` objects exclusively through Matrix's **existing Protocol-70 `CodeOperation` read plane** (`Directory`, `File`, `Changes`, `Repository`, `Commit`, `Blob` in `src/code_adapter.rs`), which already executes through `src/code_review/git.rs` (`GIT_OPTIONAL_LOCKS=0`, `core.fsmonitor=false`, `core.hookspath=/dev/null`, `GIT_NO_LAZY_FETCH=1`, `GIT_ALLOW_PROTOCOL=""`, blanked filters) on every local and remote Machine.
   - Controller passes the pre-read file bundle over stdin to `vasco spec eval-bundle --stdin` using the pinned `$out/libexec/vasco.js` (linked into `cowboy-controller-release` from `inputs.vasco`) launched strictly via Matrix's isolated `@plugin-js` Bun process contract (`src/plugin_process.rs:332-372`: `cwd` set to the immutable Nix package directory—NEVER the untrusted worktree—`--no-install --no-env-file --no-macros --no-addons`, scrubbed environment) with zero repository Git/FS access.
   - Works immediately on all existing Hawk / OVH / Falcon Protocol-70 Machines and deploys via `.#cowboy-controller-release` + `.#cowboy-web-release` with zero active-session churn.
   - `/api/workspaces` surfaces Vasco discovery diagnostics to the UI rather than silently returning an empty list on version/config mismatch (#6).
3. **Snapshot-Pinned Approve (Eliminating TOCTOU — #1)**:
   - Machine returns `{ text, digest, blob_oid, truncated, spec_meta }` in a single response using Vasco's canonicalizer. The browser never computes approval digests.
   - `DesktopDocReview` pins the **currently reviewed snapshot** `(text, digest)`. *(Note: this intentionally supersedes `docs/design/artifact-browser.md:89-91` "The open viewer updates in place" for Markdown review snapshots; Phase 2 updates `docs/design/artifact-browser.md` in the same change.)*
   - When 5-second polling (`useArtifactBrowserController`) observes a new disk `digest`:
     - It does **NOT** silently overwrite the open viewer or update the approval digest;
     - It renders a clear top banner: **"Spec changed on disk — press `D` for diff or reload to review latest"**, and **disables `⌘⇧↵` Approve** until the user explicitly loads and reviews the latest snapshot.
   - When `truncated === true`, `⌘⇧↵` Approve is disabled with an explicit truncation warning.
   - Non-polling document surfaces (`useStageSurfaces.ts`) expose a manual refresh trigger and surface a clear stale-snapshot notice rather than silently letting `vasco spec approve` fail.
   - When approving a non-truncated, current snapshot of `specs/changes/<chg-id>-<slug>/spec.md`, `⌘⇧↵` stages:
     ```text
     Approved specs/changes/chg-k9m2p4-bilingual-reader/spec.md (digest: sha256:9f86d0...).
     Run `vasco spec approve chg-k9m2p4 --digest=sha256:9f86d0...`, commit the approval checkpoint, and proceed with implementation.
     ```
     (If approved from `ZH`-only reading mode, appends `Reviewed via verified Chinese machine translation of canonical EN digest sha256:9f86d0...`; see §3.4 D.)

### 3.2 Reliable Session ↔ Spec Binding (#14)

1. **Content-hash invalidated worktree resolution**:
   - Machine inspects the session worktree via `code_review::git` (against `<merge-base>...HEAD` + working tree status) and invalidates cached `eval-bundle` output whenever any file content hash or `HEAD` OID changes (never relying on `mtime`, which Machine protocol 70 does not guarantee per `artifactModel.ts:30`).
   - Any `chg-*` created or modified in this session's worktree is promoted as the default **Session Active Spec**.
2. **DB-persisted session pin (`active_spec_id`)**:
   - When multiple changes are open or the user pins a specific spec, store `active_spec_id` in **Controller database session metadata** (per `docs/configuration.md:112-115`), keeping Desktop and mobile views consistent rather than drifting in browser `localStorage`.
3. **Post-close read-only snapshot**:
   - Once `vasco spec close` removes `specs/changes/chg-.../`, if `active_spec_id` still points to that ID, Machine resolves the `Vasco-Closed:` commit via `code_review::git` and displays a clean read-only **`Closed in <short-sha>`** banner + archived `C^1` snapshot instead of a broken-path error.
4. **Unified `␣F` switcher (#18)**:
   - Spec switching merges into the existing Artifact Browser `␣F` quick-switcher (ordered: pinned spec → worktree-modified changes → other active changes → Living Specs tree → artifact files), preserving `FOCUS.md:104` single-meaning leader semantics.

### 3.3 Extending `DesktopArtifactBrowser` & `DesktopDocReview`

1. **`specs/` first-class recognition**:
   - Recognize `specs/changes/chg-*/` (`spec.md` pinned first, `spec.ts` rendered as Spec Metadata Card with derived `Draft`/`Approved`/`Amended` badge, `kind`, `areas`, clickable `targets`/`refs`, and `r` to toggle raw TS; `evidence/` below) alongside repo-wide Living Specs tree and transitional `work-items/active/*`.
2. **Deterministic `diff vs approved` (`D` — #8)**:
   - When status is `Amended (Unapproved)`, Machine retrieves `git cat-file blob <approved.blob>` via `code_review::git` as `previousText` so `D` displays the exact diff against the last approved text (with optional Controller snapshot fallback keyed by `(session_id, path, digest)` for pre-commit approvals, and diff vs last viewed snapshot when `Draft`).
3. **Clickable `Verified-by:` anchors**:
   - Render `Verified-by:` lines as status chips (`test`, `story`, `check`, `manual`) with jump-to-file support.

### 3.4 Bilingual & Comparison Reader Design ("中英对照" UX)

#### A. Reading Modes & Account Preference
Three viewing modes in `DesktopDocReview` (covering `specs/` and `docs/`):
- **`EN`** (English Only — default when translation disabled or on first open; 0 LLM calls)
- **`Bilingual`** (中英对照 — synchronized English + Chinese comparison view)
- **`ZH`** (Chinese Only — clean Chinese reading with canonical English anchoring underneath)

Account preference (`doc_translation`, exposed in Settings UI & Matrix MCP):
- `enabled: boolean` (default `false`)
- `default_mode: "en" | "bilingual" | "zh"` (default `"en"`, plus remembers last chosen mode)
- `target_lang: string` (default `"zh-CN"`)
- `provider`: `"codex"` (default, subscription) | `"openai"` | `"deepseek"` | `"gemini"` | `"openai-compatible"`
- `model`: `"gpt-6-luna"` (default for `codex`)
- `reasoning_effort`: `"low"` for `codex` subscription (lowest effort advertised by `codex-cli 0.172.0` `model/list` for `gpt-6-luna`), `"none"` for direct `openai` API-key routes, non-thinking for `deepseek`

#### B. Granular AST Block Segmentation & Markdown Integrity (#16)

Replace naive heading splitting (`annotations.ts:31`) with a remark/mdast segmenter emitting `DocumentBlock[]`:

```ts
export interface DocumentBlock {
  index: number;
  section: string;         // Canonical English heading path
  kind:
    | "heading" | "paragraph" | "listItem" | "blockquote" | "table"
    | "code" | "math" | "html" | "thematicBreak" | "frontmatter" | "definition";
  enMarkdown: string;      // Verbatim canonical English Markdown slice
  lineStart: number;
  lineEnd: number;
  translatable: boolean;   // false for code, mermaid, math ($$), html, frontmatter, thematicBreak, definition
  blockHash: string;       // SHA-256 of canonical enMarkdown
  occurrence: number;      // 0-based disambiguator when identical blocks share a blockHash
}
```

Key Markdown & alignment rules (#16):
- **Fine-grained alignment units & dedicated GFM table renderer**:
  - Lists segment by **top-level list item (`listItem`)**; any single prose block exceeding **1,500 tokens** is deterministically sub-split on sentence boundaries.
  - **Tables (`kind: "table"`)** are kept as structured AST tables (never detached `| a | b |` strings that lose GFM table syntax) and rendered by a dedicated bilingual table component: cells are translated/cached per logical row while rendered inside a single synchronized `<table>` (interleaved EN/ZH `<tr>` rows on narrow/compact views, or paired EN/ZH tables sharing identical CSS subgrid column widths on wide Desktop) so GFM headers, borders, and column widths stay strictly aligned.
- **Non-translatable blocks render verbatim ONCE (full width, never duplicated, never sent to LLM)**: fenced/indented code, Mermaid diagrams, `$$...$$` display math (KaTeX in `MarkdownImpl.tsx:714`), raw HTML blocks, YAML frontmatter, thematic breaks, and reference link/footnote definitions.
- **Document-level definitions injected into every block renderer**: Link reference definitions (`[foo]: https://...`) and footnote definitions collected at document parse time are supplied to each block's `<Markdown>` context so cross-block reference links never break when rendering block-by-block.

#### C. Paired-Row Layout & Scroll-Anchor Stability (#16)

- **Wide Desktop (`>= 960px` viewer width): Paired-Row CSS Grid** — every translatable block renders as a single grid row `[EN column | ZH column]`, locking English block `N` horizontally to Chinese block `N`. Non-translatable blocks (`code`, `math`, diagrams) span `1 / -1` once.
- **Narrow Desktop / Split Pane (`< 960px` viewer width): Interleaved Block-Paired Stack** — each English block followed immediately underneath by its subtly tinted/left-bordered Chinese counterpart; non-translatable blocks render once.
- **Explicit scroll-anchor compensation (no false "zero jump" claim)**: Because a paired row's height is `max(height(EN), height(ZH))`, async Chinese hydration can change row heights—including prefetched rows above the viewport. Before applying each hydrated translation batch, capture the **first visible row's index and `getBoundingClientRect().top`**, then synchronously compensate `scrollContainer.scrollTop += newTop - oldTop` in `useLayoutEffect` so the reading viewport stays rock-steady and the active Vim cursor row is never pushed off-screen.
- **Viewport-first hydration**: English renders at 0ms. Only visible blocks (+ 1 screen below, never prioritizing above-viewport noise) enqueue for translation. Uncached ZH cells show a calm shimmer placeholder; failed blocks show a muted inline retry chip (`R`) while EN stays 100% readable.

#### D. Vim Keymap (`FOCUS.md`-Compliant, Zero Collisions — #18)

All new DocReview bindings are registered through **`useDesktopCommand`** (migrating raw `onKeyDown` handlers cleanly) and verified with `just desktop-browser-gate`:

| Key | Scope | Action |
| :--- | :--- | :--- |
| `j` / `k` | `cockpit.doc` | Next / previous block (paired row in Bilingual mode; upgrades from section granularity) |
| `[[` / `]]` | `cockpit.doc` | Previous / next heading (section-level jump; avoids `FOCUS.md:58-61` `Shift-J/K` reorder conflict) |
| `gg` / `G` | `cockpit.doc` | First / last block |
| `c` | `cockpit.doc` | Add annotation anchored to current block's canonical English source |
| `n` / `N` | `cockpit.doc` | Next / previous annotation in notes rail (scrolls doc to anchored block) |
| `r` / `x` | `cockpit.doc` | Resolve / remove selected annotation |
| `D` | `cockpit.doc` | Toggle Diff (`diff vs approved.blob` for specs, or `diff vs last view`) |
| `t` | `cockpit.doc` | Cycle viewing mode: `EN` → `Bilingual` → `ZH` → `EN` |
| `T` | `cockpit.doc` | Quick-toggle `EN` ↔ preferred translated mode (`Bilingual` by default) |
| `R` | `cockpit.doc` | Retry failed block translation (or force re-translate current block) |
| `␣F` | `cockpit.artifact` | Unified quick-switcher (pinned/active specs + Living Specs + artifact files) |
| `␣Y` | `cockpit.doc` | Copy compiled notes |
| `⌘↵` | `cockpit.doc` | Stage compiled notes to bound session Prompt |
| `⌘⇧↵` | `cockpit.doc` | Stage snapshot-pinned Approve preset prompt (disabled if stale, truncated, or ZH-unverified) |

#### E. Persistent Annotations, Canonical EN Anchoring & Translation Verification (#11, #13)

1. **Annotations survive agent edits (#13)**:
   - Store unsent notes under key **`cowboy:doc-review:v2:<sessionId>:<docPath>`** (keyed by `(session, path)`, NOT content revision!).
   - Each `ReviewNote` captures `{ id, revision, blockHash, occurrence, section, lineRange, quote, translatedQuote?, readingMode, comment, resolved }`, where `quote` is **always** canonical English Markdown.
   - On document reload, re-anchor each note by: (1) exact `(blockHash, occurrence)`, (2) fuzzy `(section, quote)` similarity match, (3) retain visible as **`orphaned`** (per `artifact-browser.md:92-93`) so unsent Chinese comments never disappear from the rail or `⌘↵`.
2. **Agent bilingual awareness**:
   - When any compiled note has `readingMode !== "en"`, `compileReviewText` prepends an explicit note telling the agent that the reviewer read a machine-translated Chinese view and may have annotated in Chinese, while the canonical source of truth in Git is English and all edits must be written in English, and includes a bounded `_(Translated view seen by reviewer: ...)_` excerpt alongside the canonical English `quote`.
3. **Normative translation verification guardrail (#11)**:
   - Before caching or marking a translated block verified, a deterministic validator checks that the ZH output preserves the exact multiset of:
     - RFC 2119 normative keywords (`MUST`, `MUST NOT`, `REQUIRED`, `SHALL`, `SHALL NOT`, `SHOULD`, `SHOULD NOT`, `MAY` — kept verbatim in English or matched via strict canonical keyword policy where `MUST NOT` can never invert to `必须`),
     - `req-*` / `chg-*` / `adr-*` IDs,
     - `Verified-by:` anchors, URLs, and inline code spans.
   - Any block failing validation is marked **`unverified`** (surfaced with an amber badge + one-click EN inspect) and is **NOT written to `doc_translation_cache`**.
   - **ZH-only Approve guardrail**: If viewing in `ZH`-only mode, `⌘⇧↵` Approve is enabled **only when every translatable block in the entire document is `verified`**—any `pending` (unscrolled/not-yet-translated), `unverified`, or `failed` block disables `⌘⇧↵` until full-document translation finishes cleanly or the user switches to `EN`/`Bilingual` to review the canonical English text. When all blocks pass verification in `ZH`-only mode, the Approve preset explicitly notes that review occurred via a verified Chinese machine translation of canonical EN digest `sha256:...`.

---

## 4. Translation Backend, OAuth Guardrails & Caching Architecture

### 4.1 Codex Subscription Zero-Refresh Transport & Mandatory Probe Gate (#3)

- **Default provider**: Existing **Codex subscription (`gpt-6-luna`, `effort: "low"`)** per user preference; API-key providers (`openai` with `reasoning_effort: "none"`, `deepseek` non-thinking, `gemini`, `openai-compatible`) remain first-class configurable alternatives.
- **Unmodified Codex App-Server Ephemeral Execution (Satisfying `docs/requirements.md:213` & Zero-Refresh Invariant)**:
  - The translation path **NEVER** copies or redeems a rotating Codex refresh token, **NEVER** scrapes third-party ChatGPT session cookies, and **NEVER** creates persistent Codex threads or ACP coding sessions.
  - Instead, it runs the pinned unmodified `codex app-server --stdio` under Matrix's existing Machine-hosted portable-account credential guard (`token_refresh: false`, `CODEX_REFRESH_TOKEN_URL_OVERRIDE="http://127.0.0.1:0/cowboy-refresh-refused"`, single committed vault generation, minimum guarded Codex release `>= 3.6.22`), using `thread/start` with `ephemeral: true`, `sandbox: "read-only"`, `approvalPolicy: "never"`, empty temp `cwd`, `features.memories=false`, `analytics.enabled=false`, `mcp_servers={}`, and `turn/start` with `model: "gpt-6-luna"`, `effort: "low"`, and strict JSON `outputSchema`.
  - If the current access token is expired (no active Codex session refreshed it recently), the translator fails closed with `auth_refresh_required` without touching the refresh token; Matrix gracefully degrades the viewer to **English-only** with a muted hint ("Codex token expired — resume a Codex session to refresh or switch translation provider").
- **Phase 2 Probe Gate Receipt (Executed 2026-12-09 against `codex-cli 0.172.0` — PASSED)**:
  1. **Offline zero-refresh guard (`unshare -rn` loopback namespace)**: `refreshable` hit local fake token endpoint twice (`token_requests: 2`), while `refresh_free` (`REFRESH_REFUSED_URL`) recorded `token_requests: 0` and `auth_json_changed: false`.
  2. **`gpt-6-luna` reasoning-effort check (`model/list`)**: `gpt-6-luna` (`GPT-6-Luna`, `defaultServiceTier: "priority"`) advertises `supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"]` (default `"medium"`). `"none"` is NOT supported on Codex subscription; Codex subscription translation therefore uses `effort: "low"`, avoiding guaranteed request rejection.
  3. **Credential-use compliance (`docs/requirements.md:213`)**: Using unmodified pinned `codex app-server` with `ephemeral: true` and `REFRESH_REFUSED_URL` stays strictly inside the official first-party Codex binary without exporting or copying rotating OAuth tokens.

### 4.2 Quota Budgeting, Single-Flight Dedupe & Batching (#12)

- **Per-account concurrency & daily budget in Service config (`docs/configuration.md`)**:
  - Enforce a single **per-provider-account** concurrency cap (default `2` across all tabs/devices for that account) and a configurable **daily translation token budget** (e.g., default `500,000` tokens/day for subscription accounts), integrated with Matrix's usage/quota admission (`docs/usage-execution.md`) and surfaced separately in Usage & Quotas so document reading can never starve 5-hour coding windows.
- **Never waste spent quota on scroll-away**:
  - Only **queued** (not-yet-dispatched) batches are cancelled when the user scrolls away or closes a tab. Any upstream request already in flight completes normally and persists its validated blocks into `doc_translation_cache`.
- **Controller single-flight map**:
  - Concurrent requests for the same `cache_key` (e.g., Desktop + iPhone or rapid tab re-open) coalesce in memory into one upstream request.
- **Batching & prompt-injection hardening**:
  - Group adjacent uncached visible blocks into batches of `~800–1,500` input tokens wrapped in explicit data delimiters (`<block id="b0">...</block>`), zero tools attached, strict system prompt treating block text strictly as opaque data to translate. Each validated block is cached individually.

### 4.3 Persistent Cache in Controller Store (PostgreSQL + SQLite — #11, #12)

Add paired forward migrations respecting each backend's existing sequence (Postgres `migrations/0116_doc_translation_cache.sql` + SQLite `migrations/sqlite/0091_doc_translation_cache.sql`; plus paired `0117_session_active_spec.sql` / SQLite `0092_session_active_spec.sql` for DB-persisted session `active_spec_id` pinning):

```sql
CREATE TABLE doc_translation_cache (
  cache_key        TEXT PRIMARY KEY, -- sha256(block_md || "\0" || target_lang || "\0" || prompt_ver || "\0" || route_hash)
  route_hash       TEXT NOT NULL,    -- sha256(provider_kind || "\0" || base_url || "\0" || model || "\0" || reasoning_effort)
  target_lang      TEXT NOT NULL,
  provider_model   TEXT NOT NULL,    -- human-readable display label (e.g. "codex/gpt-6-luna:none")
  prompt_ver       TEXT NOT NULL,
  translated_md    TEXT NOT NULL,
  byte_len         INTEGER NOT NULL,
  created_at_ms    BIGINT NOT NULL,
  last_accessed_ms BIGINT NOT NULL
);

CREATE INDEX idx_doc_translation_cache_lru ON doc_translation_cache (last_accessed_ms);
CREATE INDEX idx_doc_translation_cache_route ON doc_translation_cache (route_hash);
```

- **Route-scoped primary key (#11)**: Including `route_hash = sha256(provider_kind, base_url, model, reasoning_effort)` prevents an `openai-compatible` endpoint serving a same-named model from poisoning Codex cache entries. Because Matrix is a single-owner instance (`web/AGENTS.md:234`), `owner_scope` is omitted from the PK.
- **Race-safe writes (#12)**: All cache writes use `INSERT INTO doc_translation_cache (...) VALUES (...) ON CONFLICT (cache_key) DO NOTHING`.
- **LRU & hygiene**: Debounced `last_accessed_ms` refresh (only when older than 24h), write-triggered LRU trim (256 MB / 50,000 blocks cap), and Settings / Matrix MCP "Clear translation cache" control (full or scoped by `route_hash`).

---

## 5. Phased Rollout & Migration Strategy

### Phase 1: `dravengarden/vasco` Core SDD Engine
1. Add `src/dsl/spec-contracts.ts` (zero-dep, separate `specs/vasco-spec.ts` config; root `vasco.config.ts` untouched).
2. Implement `src/spec/` (pure zero-Git `pure.ts`, CommonMark parser, single canonical digest, live indexer, baseline-hash conflict detector, trailer write-barrier, identity-based anchor checker, 5 built-in kinds) + hardened read-only `src/core/git.ts` + `vasco spec eval-bundle --stdin`.
3. Expose `vasco spec ...` CLI + `"features": ["spec-v1"]` in `vasco version --format=json` while **retaining all 6 `work-item` subcommands (`list|new|show|path|validate|rm`)** for full API v2 compatibility.
4. Build `plugins/vasco-spec/` (Claude/Codex/Antigravity skills + lightweight `SessionStart` status hint).
5. Pass `nix develop -c just verify` and `nix build .#default`.

### Phase 2: Matrix Pilot + Desktop Spec Review + Bilingual Comparison Reader
1. Pin updated `vasco` via Matrix `flake.nix` input; migrate `code_context.rs` / `CreateSessionDialog.tsx` to `vasco spec` + surface workspace diagnostics.
2. Pilot `specs/` cleanly in Matrix without dual source of truth (#15): create `specs/vasco-spec.ts` + thin `specs/README.md`, either starting on greenfield/un-specced areas (such as Spec Review & Bilingual Reader) or registering existing authoritative `docs/` specs explicitly in area `specs` lists; freeze adding new dated plans/designs to `docs/`.
3. Ship Controller Protocol-70 spec inspection service (using existing `CodeOperation` `Directory`/`File`/`Changes`/`Repository`/`Blob` + isolated `src/plugin_process.rs` `vasco spec eval-bundle --stdin`) and paired DB migration (`0117` / SQLite `0092`) for session `active_spec_id` pin.
4. **Probe Gate (PASSED 2026-12-09 against `codex-cli 0.172.0`)**: Offline zero-refresh guard verified (`refresh_free: {token_requests: 0, auth_json_changed: false}`), `gpt-6-luna` `supportedReasoningEfforts` confirmed as `["low","medium","high","xhigh","max"]` → Codex subscription defaults to `effort: "low"` via unmodified `codex app-server` (`ephemeral: true`, `outputSchema`).
5. Ship Controller translation service (per-account concurrency/daily budget, single-flight dedupe, RFC 2119 verification guardrail) + paired Postgres `0116` / SQLite `0091` `doc_translation_cache` migration + Account Preference UI/MCP discovery.
6. Upgrade `DesktopArtifactBrowser` and `DesktopDocReview` (updating `docs/design/artifact-browser.md:89-91` in the same change and verifying with `just desktop-browser-gate`):
   - Snapshot-pinned `⌘⇧↵` Approve + `truncated` guard + `D` diff via `approved.blob`;
   - `(session, path)` persistent annotations with `(blockHash, occurrence)` re-anchoring & `orphaned` state;
   - AST block-level Paired-Row Side-by-Side / Interleaved Bilingual reader with dedicated bilingual GFM table renderer, scroll-anchor compensation, doc-level link/footnote defs, `[[`/`]]` heading jump, `␣F` unified switcher, `ZH`-only all-verified Approve guard, and `useDesktopCommand` registration.

### Phase 3: Staged Migration of Existing Matrix `docs/` & Columbus `work-items/`
Once `specs/` stabilizes across Phase 2:
1. Migrate Matrix living truth in stages: `docs/requirements.md` (preserving `CR-0`..`CR-13` aliases in `### req-<6char> (CR-n):` headings so `AGENTS.md` and `vasco spec query CR-13` stay unbroken) and active `docs/architecture/*.md` → `specs/architecture/` & `specs/domains/`.
2. Migrate active Matrix UI contracts (`docs/design-primitives.md`, `docs/design/artifact-browser.md`, `docs/mobile-spatial-presentation.md`) → `specs/ui/`.
3. Keep purely historical/runbook/getting-started docs in `docs/` with clear pointers to `specs/`.
4. Migrate/close Columbus's 28 active `work-items/active/` items into `specs/changes/` and update `plugins/vasco-core/skills/work-item/SKILL.md`; only after zero callers remain, retire legacy `work-item` commands in an explicit Vasco **`api_version: 3`** release.

---

## Appendix A: Grounding Context — Current `dravengarden/vasco` Baseline

- **Runtime & tooling**: Bun 1.4.5, Nix flake (`packages.default`, `packages.standalone`), gate `nix develop -c just verify` (`tsgo`, `oxlint`, `oxfmt`, tests, `shellcheck`, `nixfmt`).
- **Existing layout**: `src/dsl/` (strictly zero external dependencies, closed-object validation in `schema.ts`, byte-verified mirrored into consumer workspaces), `src/core/` (`git.ts`, `guard.ts`, `projects.ts`, `root.ts`, `work-items.ts`, `worktree.ts`), `plugins/` (`vasco-core`, `vasco-hooks`).
- **Invariants (`vasco/AGENTS.md`)**: Keep CLI API v2 compatible; keep `src/dsl/` zero-dependency; never reintroduce third-layer package managers, runtime-specific policy forks, or execution-state mirrors.

## Appendix B: Grounding Context — Current Matrix Baseline

- **Existing Desktop Review Infrastructure**: `web/src/desktop/artifacts/*`, `web/src/desktop/docReview/*` (`DesktopDocReview.tsx`, `useDocReviewController.ts`, `annotations.ts`, `useReviewCommands.ts`), `FOCUS.md` command & keybinding rules (`useDesktopCommand`, `just desktop-browser-gate`), `MarkdownImpl.tsx` (KaTeX math rendering).
- **Existing Machine / Store / Auth Constraints**:
  - `src/code_review/git.rs`: hardened read-only Git execution on agent-writable worktrees (`GIT_OPTIONAL_LOCKS=0`, `core.fsmonitor=false`, `core.hookspath=/dev/null`, `GIT_NO_LAZY_FETCH=1`, `GIT_ALLOW_PROTOCOL=""`, blanked filters).
  - `docs/requirements.md:200-213, :1305-1307` & `docs/usage-execution.md:48-57`: single refresh-token consumer invariant (`token_refresh: false`, `REFRESH_REFUSED_URL`, Codex `>= 3.6.22` guarded release, `tools/codex_refresh_guard_probe.py`).
  - Dual database backend: PostgreSQL (`migrations/`) and SQLite (`migrations/sqlite/`) with immutable consolidated baselines; single-owner instance (`web/AGENTS.md:234`).
  - Structure ratchet (`just structure-check`): TS/TSX ≤ 800 lines, Rust ≤ 1,500 lines, functions ≤ 150 lines, TSX hooks ≤ 40.
