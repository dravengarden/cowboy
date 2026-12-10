# Zion memory backend

Zion declares the shared-memory service as a Cowboy `memory_backend` Plugin:
the `zion_http_v1` protocol implemented by `@cowboy/memory-client`, the four
exact MCP tools (`memory_search`, `memory_get`, `memory_put`, and
`memory_forget`), and support for recall and observations.

No endpoint, credential, project mapping or executable is packaged. The binding
is private to the Machine user that runs the Provider, at
`$XDG_CONFIG_HOME/cowboy/memory/zion/<provider>.json` (mode 0600). The client
and Machine relay also accept the legacy `cowboy/memory/matrix/<provider>.json`
binding, and retain the older standalone Matrix enrollment fallback.
A malformed or unsafe preferred binding disables memory instead of silently
selecting another credential.

Zion and the legacy Matrix memory Plugin name the same backend. When both
Plugins are active, new session descriptors select Zion alone; tools, recall
and observation continue through one client. A Matrix-only installation still
works, including its original protocol and MCP server name. During the
transition, requests use `X-Zion-Binding` and its identical legacy
`X-Matrix-Binding` alias where the backend needs the binding header. No
observation or other effect is retried merely to switch header names.

Memory remains optional: absent enrollment, an unavailable backend or an
invalid descriptor must not prevent a session from running. See
[session extension Plugins](../../docs/session-extension-plugins.md).

The independently maintained [Zion source](https://github.com/dravengarden/zion) is public (MIT).
Build the Matrix Plugin from the repository's pinned shell:

```sh
nix develop -c just plugin-build zion
```
