#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
app_root="$(cd "$script_dir/.." && pwd)"
app_bundle="${1:-$app_root/dist/Matrix Manager.app}"

swift test --package-path "$app_root"
test -x "$app_bundle/Contents/MacOS/CowboyInstaller"
test -x "$app_bundle/Contents/Resources/bin/cowboy"
test -x "$app_bundle/Contents/Resources/bin/cowboy-machine"
test -x "$app_bundle/Contents/Resources/bin/cowboy-machine-install"
test -x "$app_bundle/Contents/Resources/bin/cowboy-code-adapter"
test -x "$app_bundle/Contents/Resources/bin/cowboy-acp-worker"
test -s "$app_bundle/Contents/Resources/Cowboy.icns"
test "$(plutil -extract CFBundleIdentifier raw "$app_bundle/Contents/Info.plist")" = \
    "xyz.stormbird.matrix.manager"
test "$(plutil -extract CFBundleDisplayName raw "$app_bundle/Contents/Info.plist")" = \
    "Matrix Manager"
test "$(plutil -extract CFBundleIconFile raw "$app_bundle/Contents/Info.plist")" = \
    "Cowboy.icns"
test "$(plutil -extract LSUIElement raw "$app_bundle/Contents/Info.plist")" = "true"
test "$(plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.0 raw "$app_bundle/Contents/Info.plist")" = \
    "xyz.stormbird.matrix.manager"
test "$(plutil -extract CFBundleURLTypes.0.CFBundleURLSchemes.1 raw "$app_bundle/Contents/Info.plist")" = \
    "xyz.stormbird.cowboy.manager"
codesign --verify --deep --strict --verbose=2 "$app_bundle"
"$app_bundle/Contents/Resources/bin/cowboy" --version
