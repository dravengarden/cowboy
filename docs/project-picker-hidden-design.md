# Hiding machine-registered projects from human pickers

Status: design, revision 1 (2026-12-04). Implementation pending.

## Problem

Integrations register many Cowboy projects programmatically. Open Design on
Hawk registers one non-Git project per design project (`id` `od-<uuid>`,
label `open-design/<uuid>`) through `cowboy operator project-register`, and
creates its sessions with `cowboy serve-acp --workspace od-<uuid>`. These
projects flood the human-facing project pickers (new session, session context,
folder defaults, Code/Review directory, mobile Code context) even though no
person picks them.

Goal: an operator rule that keeps matching projects out of human pickers,
while they stay fully usable for programmatic creation, sessions in them keep
showing normally, and a person can still reach them on demand.

Non-goals: any change to the Machine wire protocol, `projects.json`,
`MachineWorkspace`, project placement policy, admission, preparation or
execution. Hiding is presentation only.

## Rule

New Service configuration key `projects.picker_hidden`
(`Kind::Patterns`, at most 64 items, live reload, default `[]`), for example:

```toml
[projects]
picker_hidden = ["od-*"]
```

Each item is either an exact project ID or an ID prefix followed by a single
trailing `*`. Items are validated with the project-ID alphabet
`[A-Za-z0-9._-]` plus the optional trailing `*`; any other `*`, an empty
item, or a lone `*` is rejected (a lone `*` would hide every project). Matching
is against the project **ID only**, never the label. Implement the matcher as a
small pure function with unit tests (exact, prefix, non-match, case
sensitivity: byte-exact).

The key is operator-owned and needs no UI (see `docs/configuration.md`
placement rules). Rollback: an older Controller refuses unknown keys, so
remove the key before rolling the Controller back.

## Controller

`MachineSummary` (the browser-facing projection in
`components/wire/src/machine_protocol.rs`, not `MachineWorkspace`) gains

```rust
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub picker_hidden_workspaces: Vec<String>,
```

filled in `machine_connection.rs` where the summary is built, as the IDs of
that Machine's `workspaces` matching the rule. Old Web builds ignore the field.
Publish the machines snapshot again when the config value changes, so a live
edit takes effect without waiting for an unrelated inventory change.

Controller admission, Code reads, MCP bindings and execution keep reading the
unfiltered inventory; nothing there changes.

## Web

Never remove entries from data; mark them and filter only when building
visible rows.

- `projectPlacement.ts` `projectChoices()` and `directoryProjects.ts`
  `directoryProjects()` add `hidden: boolean` to every entry, derived from
  `MachineSummary.picker_hidden_workspaces`.
- `WorkspacePicker.tsx` and `directoryProjectRows()` /
  `ReviewDirectoryPicker.tsx`:
  - leave hidden entries out of the default tree/rows;
  - still match them in free-text search, labelled "Hidden";
  - always render the currently selected entry, even when hidden;
  - footer row "Show N hidden projects" toggles component-local state for that
    picker instance only (not persisted). Desktop and mobile share it.
- `newSessionProject.ts` `defaultNewSessionProject()`: the automatic fallback
  skips hidden entries; an explicit per-device preference or a folder hint may
  still select one.
- `review/reviewContextModel.ts` `buildReviewContextProjects` (mobile Code
  context): omit a hidden registered workspace unless it has sessions or is the
  current project.
- Management screens keep listing everything: `MachineProjects.tsx` and
  `settings/SettingsMachinesPanel.tsx` show a "Hidden from pickers" caption on
  matching rows.
- Lookups for an existing session's project must keep using the full list
  (`reviewDirectoryDefault.ts`, `useReviewWorkspaceBinding.ts`,
  `useReviewContextActions.ts`, `registeredReviewWorkspace`,
  `CreateSessionDialog.tsx` current value, the "Project unavailable" check in
  `FolderDefaultsEditor.tsx`, `useProjectPlacement.ts` hinted/folder projects).

Session lists label sessions from session metadata and group by folders, so
sessions in hidden projects keep showing unchanged.

## Tests

- Rust: config key schema/validation (`src/config/tests.rs`), the regenerated
  `config/cowboy-service.example.toml`, matcher unit tests, summary
  projection (field filled, empty when no rule, unknown IDs ignored).
- Web unit: `projectPlacement.test.ts`, `directoryUx.test.ts`,
  `newSessionProject.test.ts`, review context model.
- Browser conformance fixtures: `workspacePickerBrowserConformance.tsx` and
  `projectPlacementBrowserConformance.tsx` gain hidden rows covering default
  hiding, search, selected-hidden, and the "Show N hidden" toggle on desktop
  and mobile widths.

## Docs

`docs/configuration.md` (settings table + short section) and
`docs/native-projects.md` (hidden projects are presentation-only; sessions,
admission and the management screens are unchanged; how to reveal them).

## Columbus follow-up

Set `projects.picker_hidden = ["od-*"]` in Hawk's Cowboy Service config. A
daily Columbus timer already removes `od-*` registrations whose Open Design
project directory was deleted.
