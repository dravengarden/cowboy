#!/usr/bin/env bash
# Every Markdown page below docs/ must be reachable from docs/INDEX.md, and
# every local link must resolve. The pinned Vasco gate also checks doc
# formatting, Living Specs and required area coverage. Legacy description
# warnings are intentionally non-blocking.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
index="$root/docs/INDEX.md"

sed -n '2,12p' "$index" | grep -Eq '^type:[[:space:]]*docs_index[[:space:]]*$' \
    || { echo "docs/INDEX.md: front matter must declare type: docs_index" >&2; exit 1; }

# The pinned dev shell supplies Vasco. Missing/old CLI is a gate failure:
# the former reachability-only fallback cannot enforce spec registration.
exec vasco --root "$root" check --require-specs
