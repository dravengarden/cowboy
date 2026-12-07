# Matrix Machine Packaging Templates

Canonical Matrix Machine service templates and transition notes for existing
Cowboy Machine installations (canonical Controller origin:
`https://matrix.stormbird.xyz`).

## Templates

- macOS LaunchAgent: `xyz.stormbird.matrix-machine.plist` (label
  `xyz.stormbird.matrix-machine`)
- Linux user systemd unit: `matrix-machine.service`
- Legacy transition templates retained for compatibility during Phase B:
  `xyz.stormbird.cowboy-machine.plist` and `cowboy-machine.service`

## Migrating an existing macOS LaunchAgent (`xyz.stormbird.cowboy-machine` → `xyz.stormbird.matrix-machine`)

Matrix Manager (`apps/macos-installer`) detects and controls both
`xyz.stormbird.matrix-machine` and existing `xyz.stormbird.cowboy-machine`
LaunchAgents so upgrades do not lose control of running Machines. To switch an
existing user LaunchAgent over to the Matrix label without losing Machine
identity or state:

1. Unload the legacy LaunchAgent (single-service or per-service `<svc-id>`):
   ```sh
   launchctl bootout "gui/$(id -u)/xyz.stormbird.cowboy-machine"
   rm -f "$HOME/Library/LaunchAgents/xyz.stormbird.cowboy-machine.plist"
   ```
2. Install the Matrix LaunchAgent plist with your real `$HOME` path substituted
   for `__HOME__`:
   ```sh
   sed "s|__HOME__|$HOME|g" packaging/xyz.stormbird.matrix-machine.plist \
     > "$HOME/Library/LaunchAgents/xyz.stormbird.matrix-machine.plist"
   launchctl bootstrap "gui/$(id -u)" \
     "$HOME/Library/LaunchAgents/xyz.stormbird.matrix-machine.plist"
   ```
3. Verify the running service:
   ```sh
   launchctl print "gui/$(id -u)/xyz.stormbird.matrix-machine"
   ```

Existing state directories under `~/.local/state/cowboy-machine` remain readable
without re-enrollment; `cowboy-machine-launch` continues to point at the
enrolled state directory until refreshed.
