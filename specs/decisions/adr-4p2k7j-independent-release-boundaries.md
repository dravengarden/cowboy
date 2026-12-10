---
description: Read before collapsing Controller, Web, Machine and Plugin deployment lifecycles into a shared upgrade.
---

# ADR: Independent release boundaries

## Status

Accepted (records existing implementation).

## Context

A Controller restart need not invalidate running Machine workers, a Web
release need not restart the Controller, and publication of a signed Plugin
need not change any installation.

## Decision

Retain independent immutable component artifacts and a single generic Plugin
lifecycle, using exact generation identities instead of mutable global
runtime dependencies. Keep the worker bundle maintenance boundary separate
from resident Machine upgrades.

## Consequences

Activation must be verified separately from publication. A retained
generation needs its exact compatible interfaces and runtime bytes.
See [Component releases](../architecture/platform-releases.md) and
[Plugin releases](../domains/plugin-releases.md) for the enforceable
contracts; `flake.nix` and the Plugin SDK implement the split.
