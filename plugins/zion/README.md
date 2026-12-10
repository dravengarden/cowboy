# Zion memory backend

Zion declares the shared-memory service as a Cowboy `memory_backend` Plugin:
the `zion_http_v1` protocol implemented by `@cowboy/memory-client`, the four
exact MCP tools (`memory_search`, `memory_get`, `memory_put`, and
`memory_forget`), and support for recall and observations. The MCP server name
is `zion`, and authenticated requests use `X-Zion-Binding`.

No endpoint, credential, project mapping or executable is packaged. The binding
is private to the Machine user that runs the Provider, at
`$XDG_CONFIG_HOME/cowboy/memory/zion/<client>.json` (mode 0600). A session needs
a Machine-published descriptor naming Zion; absent enrollment, an unavailable
backend or an invalid descriptor must not prevent a session from running.

See [session extension Plugins](../../docs/session-extension-plugins.md) and
[upgrade instructions](../../docs/matrix-memory.md#upgrading-to-zion-only-memory).

Build from the repository's pinned shell:

```sh
nix develop -c just plugin-build zion
```
