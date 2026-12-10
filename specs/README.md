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

## Living Spec index

<!-- vasco:auto-index:start -->

## specs/architecture

- [Component releases and convergence](architecture/platform-releases.md) — Read before changing component release outputs, worker retention, boot admission or host recovery.
- [Platform topology](architecture/platform-topology.md) — Read before changing Controller routing, Machine placement, composition proposals or cross-process wire contracts.

## specs/decisions

- [ADR: Independent release boundaries](decisions/adr-4p2k7j-independent-release-boundaries.md) — Read before collapsing Controller, Web, Machine and Plugin deployment lifecycles into a shared upgrade.

## specs/domains

- [Document translation](domains/doc-translation.md) — Read before changing block translation, viewport scheduling, deterministic verification or the Controller translation cache.
- [Platform configuration](domains/platform-configuration.md) — Read before adding a Service or Device setting, changing config discovery, reload behavior or typed configuration writes.
- [Plugin releases](domains/plugin-releases.md) — Read before changing Plugin kinds, component pins, signed releases, Catalog selection or Machine installation.
- [Agent Provider contracts](domains/provider-contracts.md) — Read before changing Provider authoring, native runtime bindings, typed UI, Provider variants or model selection.

## specs/domains/accounts

- [Account preferences, controls and Operator delegation](domains/accounts/preferences-and-controls.md) — Read before changing account preference scopes or writes, Provider account controls, rate limits, logout or host Operator delegation.
- [Product authentication and security](domains/accounts/product-auth-and-security.md) — Read before changing product sign-in, sessions, passkeys, OIDC, device credentials, transport security, the Provider credential vault or Machine enrollment.
- [Provider accounts and isolation](domains/accounts/provider-accounts-and-isolation.md) — Read before changing Provider sign-in, named-account credential storage, generation delivery, retention or per-account Machine admission.

## specs/ui

- [Spec review](ui/spec-review.md) — Review session-scoped spec inspection, immutable snapshots, annotation identity and approval when changing the document reader.

<!-- vasco:auto-index:end -->
