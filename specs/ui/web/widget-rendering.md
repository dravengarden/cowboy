---
description: Read before changing widget admission, rendering, retired app receipts or signed MCP view compatibility.
---

# Structured widgets and retained compatibility

### req-4083bv: Widget documents are typed JSON, never executable apps

Admit bounded nested `cowboy.widget/1` and flat
`cowboy.widget/json-render/1` publish/replace input through the same
canonical validator, raw and canonical 24KiB bounds. Read and patch the
canonical representation. Render host-owned component keys and validated
data props; no executable control/style/state-binding channel.
Report/table/choice rendering retains the visible authored data and
explicit human decision semantics, not hidden instructions/remote fetches.

Executable `app`, `dom_app`, `mcp_app`, `html_app` are not new publish
inputs and never start a runtime; historical documents show inert fallback.
Do not restore app frame routes, DOM/QuickJS/Worker runtime, tool dispatch
or old browser version enrollment. An old browser retry may observe the
exact recorded user-prompt occurrence via the retained app receipt path;
changed occurrence content conflicts, previously unrecorded sends return
`app_retired`, never a newly admitted app message.

Source: `components/server-runtime/src/widgets.rs`,
`components/server-runtime/src/widgets/json_render.rs`,
`components/server-agent-api/src/server/agent_api/widget_app_messages.rs`,
`web/src/widgets/widgetDocument.ts`.

- Verified-by: `test:components/server-runtime/src/widgets.rs::retired_widgets_cannot_be_created_and_patch_keeps_their_fallback`
- Verified-by: `test:web/src/widgets/widgetDocument.test.ts::retired executable widgets parse as their inert fallback`
- Verified-by: `test:web/src/widgets/WidgetView.test.ts::choices render their question and option labels, never option values`
- Verified-by: `test:web/src/widgets/WidgetView.test.ts::images in the inline carrier show their alt text, never a remote fetch`

### req-kmv9f2: Retained signed MCP view contracts do not confer executable authority

The retained `mcp_server` SDK can decode optional signed static
`apps` metadata for compatible releases: bounded ui:// resources whose
exact HTML bytes are signed (at most eight, 512KiB each, 2MiB aggregate),
closed declared tool visibility (model/app/both), read-only hint and
resource references. Reject unsafe, dangling, duplicate or unknown
declarations; packages without `apps` keep the old shape. An app-only
tool is never granted to the model; signed discovery and Machine preparation
enforce the exact model-visible subset. Signature or metadata alone
does not grant a view capability, start a frame, authorize dynamic
server-generated HTML or widen an existing MCP binding.

Source: `components/plugin-sdk/src/mcp_server.rs`,
`components/machine/src/machine_plugins/mcp_servers.rs`.

- Verified-by: `test:components/plugin-sdk/src/mcp_server.rs::apps_declare_signed_views_and_visibility`
- Verified-by: `test:components/plugin-sdk/src/mcp_server.rs::apps_reject_unsafe_or_dangling_declarations`
- Verified-by: `test:components/machine/src/machine_plugins/mcp_servers.rs::app_only_tools_are_never_granted_to_the_agent`

### req-934h0v: Retained frame defenses are not retired-app admission

The live editor extension sandbox (not a widget runtime) is opaque
`sandbox="allow-scripts"`, hash-authorized static boot, frame-source-bound
handoff and owned MessagePort/Worker lifetime. Never grant app document
origin, storage or native IPC to untrusted content. Preserve
req-a8k3sm document isolation and req-n9s002 main-frame native gates.
Retained app-shell/signed-view header helpers remain deny-by-default with
their own hashed scripts, response sandbox, empty connection allowlist,
no-store and independently disabled powerful features. They are not a
live route or browser admission claim. Any future executable surface would
require a separately reviewed, supported-engine/profile isolation and
explicit scoped consent design, not resurrection of historic Phase A/B/C
admission flags, leases or network capabilities.

Source: `web/src/editorPlugins/sandbox.ts`,
`components/server-auth/src/server/web_security.rs`.

- Verified-by: `test:web/src/editorPlugins/sandboxBoot.test.ts::the sandbox boot text survives as one inline block`
- Verified-by: `test:components/server-auth/src/server/web_security.rs::the_app_shell_denies_every_destination_and_hashes_its_script`
- Verified-by: `test:components/server-auth/src/server/web_security.rs::a_signed_view_runs_only_its_own_inline_code_and_reaches_nothing`

### req-ytv13c: Shared widget/request kit has one dense presentation vocabulary

Permission/questions/call cards, delegated inputs and published report
widgets compose the shared host kit. UI face (not reading font); compact
option/field rows 28px, answer chips 24px with honest disabled keycaps,
max request/report widths 760/960 design px and bounded internal scrolling.
Risk tone on the relevant kind/status glyph, not the whole card;
question has no risk tier. Option lists keep stable 1–9 keys scoped to the
focused list, not global tab numbers. Mod+Enter submits a focused form,
never a permission approval; reserved Answer letters keep their grammar.
Mobile keeps shared touch targets, overlays and explicit consent.

Source: `web/src/ui/workbench/WidgetFrame.tsx`,
`web/src/ui/workbench/OptionList.tsx`,
`web/src/ui/workbench/WidgetChip.tsx`.

- Verified-by: `test:web/src/ui/workbench/widgetKit.test.ts::widget frame geometry, surface and evidence measure are the canonical kit`
- Verified-by: `test:web/src/ui/workbench/widgetKit.test.ts::chips retain the same geometry and inactive keycaps when disabled, across all variants`
- Verified-by: `test:web/src/ui/workbench/widgetKit.test.ts::option list has native radio/checkbox controls, stable selection and scope, and touch targets`
- Verified-by: `test:web/src/desktop/commands/widgetFormKeys.test.ts::digits act only inside their list, use physical codes and focus the picked input`
