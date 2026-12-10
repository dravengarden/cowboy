---
description: Read before adding a Service or Device setting, changing config discovery, reload behavior or typed configuration writes.
---

# Platform configuration

### req-4p2k7d: One schema per enforcing process

Service and Device each own one independent TOML document (schema 1).
Identity, wiring and secrets remain CLI/environment inputs; user-edited
runtime state belongs to its durable application owner, not a parallel
behavioral environment variable.

- Under the Service data directory or Machine state directory, prefer
  `config/matrix-service.toml` or `config/matrix-device.toml`, with legacy
  Cowboy filenames retained for compatibility.
- Each schema declaration supplies the kind, bounds, default, reload class
  and description. Typed keys, CLI schema/explain output and checked-in
  examples derive from the same declarations.
- Missing files yield defaults. Invalid schema, syntax, names, bounds or
  units produce diagnostics instead of silently accepting the candidate.

Source: `src/config.rs`, `src/config/schema.rs`, `src/config/compat.rs`.

- Verified-by: `test:src/config/tests.rs::every_typed_key_matches_a_declared_field_of_its_kind`
- Verified-by: `test:src/config/tests.rs::checked_in_examples_match_the_schema`
- Verified-by: `test:src/config/tests.rs::missing_file_yields_defaults_and_valid_values_override_them`
- Verified-by: `test:src/config/tests.rs::ranges_units_schema_and_syntax_are_enforced`

### req-4p2k7e: Validated reload and serialized writes

A running process applies only valid live-class changes; restart-class
values stay effective at their startup values until restart.

- Poll interval is five seconds. Validate a candidate with
  `cowboy config check` before installation; preserve the previous valid
  document and bounded history.
- Typed agent patches compare the observed persisted revision, serialize
  competing writers and recheck original authority after waiting.
- New settings expose scoped discovery/control through the existing typed
  API, or document a concrete exception; a writable policy is not implied
  by its discoverability.

Source: `src/config/handle.rs`, `src/config/cli.rs`.

- Verified-by: `test:src/config/tests.rs::reload_applies_live_fields_and_holds_restart_fields`
- Verified-by: `test:src/config/tests.rs::install_validates_keeps_history_and_rejects_unsafe_files`
- Verified-by: `test:src/config/tests.rs::agent_patch_compares_persisted_revision_and_serializes_competing_writers`
- Verified-by: `test:src/config/tests.rs::patch_rechecks_original_authority_after_waiting_for_the_shared_writer`
