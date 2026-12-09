#!/usr/bin/env bash
# Every Markdown page below docs/ must be reachable from docs/INDEX.md, and
# every local link in traversed index/docs pages must resolve. Uses Vasco's
# DocGraph reachability gate when available, with a pure-bash BFS fallback.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
docs="$root/docs"
index="$docs/INDEX.md"

sed -n '2,12p' "$index" | grep -Eq '^type:[[:space:]]*docs_index[[:space:]]*$' \
    || { echo "docs/INDEX.md: front matter must declare type: docs_index" >&2; exit 1; }

if command -v vasco >/dev/null 2>&1 \
    && vasco version --format=json 2>/dev/null | grep -Fq '"doc-index-v1"'; then
    exec vasco --root "$root" check --only=index
fi

declare -A visited=()
declare -a queue=("$(realpath -m -- "$index")")
visited["$(realpath -m -- "$index")"]=1
status=0

while ((${#queue[@]} > 0)); do
    current="${queue[0]}"
    queue=("${queue[@]:1}")
    current_dir="$(dirname "$current")"
    while IFS= read -r link; do
        target="${link#](}"
        target="${target%)}"
        target="${target%%#*}"
        [[ -z "$target" ]] && continue
        case "$target" in
            http://* | https://* | mailto:*) continue ;;
        esac
        resolved="$(realpath -m -- "$current_dir/$target")"
        if [[ ! -e "$resolved" ]]; then
            if [[ "$(basename "$current")" == "INDEX.md" ]]; then
                echo "${current#"$root"/}: broken local link: $target" >&2
                status=1
            fi
            continue
        fi
        if [[ "$resolved" == "$docs"/*.md && -z "${visited[$resolved]+present}" ]]; then
            visited["$resolved"]=1
            queue+=("$resolved")
        fi
    done < <(grep -o '\]([^)[:space:]]*)' "$current" || true)
done

pages=0
while IFS= read -r page; do
    pages=$((pages + 1))
    resolved="$(realpath -m -- "$page")"
    if [[ -z "${visited[$resolved]+present}" ]]; then
        echo "docs/INDEX.md: unreachable Markdown page: ${page#"$docs"/}" >&2
        status=1
    fi
done < <(cd "$root" && git ls-files -z -- 'docs/*.md' 'docs/**/*.md' | tr '\0' '\n' | grep -v '^docs/INDEX.md$' | sed "s#^#$root/#")

[[ $status -eq 0 ]] && echo "docs index ok: $pages reachable Markdown pages"
exit "$status"
