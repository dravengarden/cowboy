# Matrix Living Specs

This directory is the canonical English source of truth for Matrix specifications
managed by Vasco SDD (`vasco spec`).

## Structure

- `specs/vasco-spec.ts` — repository area map, custom kinds, and bloat limits
- `specs/architecture/` — cross-module system boundaries and runtime invariants
- `specs/domains/` — domain behavior and API contracts
- `specs/ui/` — Desktop and Mobile UX / interaction contracts
- `specs/decisions/` — durable architecture decision records (ADRs)
- `specs/changes/` — active in-flight change packages (deleted on `vasco spec close`;
  immutable history lives in Git via `vasco spec history <chg-id>`)

## Pilot Note (Phase 2)

New Matrix changes flow through `specs/changes/` and Living Specs under `specs/`.
Historical guides, runbooks, and pre-pilot documents remain under `docs/` until
Phase 3 staged migration; do not add new dated plan/design files under `docs/`.
