#!/usr/bin/env bash
# Print the parent for disposable build and test directories.
set -euo pipefail

fast0=/srv/storage/fast0
host="$(hostname -s)"
if [[ "$host" == hawk || "$host" == falcon || "$(pwd -P)/" == "$fast0/"* ]]; then
  if [[ -n "${TMPDIR:-}" ]] && scratch="$(cd -- "$TMPDIR" && pwd -P)" &&
    [[ "$scratch/" == "$fast0/"* && -w "$scratch" ]] &&
    mountpoint -q "$fast0" && [[ "$(stat -c %d "$scratch")" == "$(stat -c %d "$fast0")" ]]; then
    printf '%s\n' "$scratch"
  else
    echo "Set TMPDIR to a writable directory on mounted $fast0 before running Matrix gates or builds" >&2
    exit 1
  fi
else
  (cd -- "${TMPDIR:-/tmp}" && pwd -P)
fi
