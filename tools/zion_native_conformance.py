"""Exact packaged native clients against disposable Zion and scripted models.

The caller supplies the independent service source explicitly. No production
configuration, credentials, history, memories or network endpoints are used.
Legacy Matrix inputs retain their namespace and historical receipt schema.
"""
import argparse
import json
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import threading
import time

from execution_environment_probe import Executor, require
from execution_environment_codex_turn_probe import Api, final
from execution_environment_claude_probe import Claude, ScriptedApi, WorkspaceFixture, tool
from execution_worker_conformance import complete_turn
from plugin_runtime_conformance import closed_environment
from zion_execution_fixture import (MEMORY_TOOLS, LEGACY_TOOLS, initialize_backend,
                                   memory_source, write_binding)


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--zion-source", type=Path)
    source.add_argument("--matrix-source", type=Path, help="Legacy Matrix service and native artifacts")
    parser.add_argument("--native-root", type=Path, required=True)
    parser.add_argument("--receipt", type=Path, required=True)
    parser.add_argument("--code-mode", action="store_true", help="Exercise the historical Matrix Python retrieval surface")
    parser.add_argument("--codeact", action="store_true", help="Exercise the historical Matrix CodeAct surface")
    parser.add_argument("--runtime-config", type=Path)
    args = parser.parse_args()
    if args.zion_source and (args.code_mode or args.codeact):
        parser.error("Zion declares only the four core memory tools; use --matrix-source for historical retrieval")
    if args.codeact and args.runtime_config is None:
        parser.error("CodeAct requires an exact contained runtime")
    return args


def valid_tool_inventory(backend, names, extended=False):
    names = set(names)
    if backend == "zion":
        return names == set(MEMORY_TOOLS)
    if extended:
        return names == set(LEGACY_TOOLS)
    return names in (set(MEMORY_TOOLS), set(LEGACY_TOOLS))


def check_codex_inventory(client, thread, backend, extended):
    inventory = client.request("mcpServerStatus/list", {"threadId": thread})
    servers = [server for server in inventory["data"]
               if server["name"] in ("zion", "matrix") and server.get("tools")]
    require(len(servers) == 1 and servers[0]["name"] == backend,
            f"Native {backend} must expose exactly one memory server")
    tools = servers[0]["tools"]
    names = [tool["name"] for tool in (tools.values() if isinstance(tools, dict) else tools)]
    require(valid_tool_inventory(backend, names, extended), f"Native {backend} tool inventory differs: {names}")


def check_claude_inventory(requests, backend, extended):
    prefix = f"mcp__{backend}__"
    advertised = {definition["name"] for request in requests for definition in request.get("tools", [])
                  if definition.get("name", "").startswith(("mcp__zion__", "mcp__matrix__"))}
    require(all(name.startswith(prefix) for name in advertised),
            "Native Claude exposed both memory namespaces")
    require(valid_tool_inventory(backend, [name.removeprefix(prefix) for name in advertised], extended),
            f"Native Claude {backend} tool inventory differs: {sorted(advertised)}")


def run_native(args, root, backend, store, access, server, Principal):
    runtime = root / "workspace"
    runtime.mkdir()
    clients = {c["provider"]: c for c in access["clients"]}
    binding = Principal.from_config(clients["codex"]).bind({"project": "fixture", "machine": "fixture-host", "session": "source"})
    marker = backend.upper() + "-SHARED-619"
    text = f"The release protocol requires receipt marker {marker}."
    source = store.observe(binding, {"turn": "seed", "learn": False, "events": [{"id": "u1", "role": "user", "text": text}]})
    note = {"scope": "project", "topic": "release-marker", "kind": "fact", "title": "Release protocol", "body": text, "sources": [{"event": source["events"][0], "quote": marker}]}
    receipt = store.put(binding, {**note, "operation": "seed", "expected_revision": 0})
    memory_tool = "memory_search" if args.code_mode else "memory_get"
    memory_arguments = {"code": "for m in search('release')['results'][:1]: emit({'id':m['id'],'body':get(m['id'])['body']})"} if args.code_mode else {"id": receipt["id"]}
    if args.codeact:
        memory_tool = "memory_execute"
        memory_arguments = {"operation": "native-codeact", "code": "const s = await memory.search({query:'release'}); const r = await memory.read({refs:s.hits.map(h=>h.ref),snapshot:s.snapshot}); await memory.put(" + json.dumps({**note, "topic": "codeact-proof", "expected_revision": 0}) + "); return await shell.exec({command:'jq',args:['-r','.items[0].record.body'],stdin:JSON.stringify(r)});"}
    qualified = f"mcp__{backend}__{memory_tool}"

    def enroll(environment, provider):
        write_binding(environment, Path(environment["HOME"]), backend, provider, {
            "schema": 1, "provider": provider, "endpoint": f"http://127.0.0.1:{server.server_port}",
            "token": clients[provider]["token"], "state_dir": str(root / "delivery"),
            "projects": [{"path": str(runtime), "machine": "fixture-host", "project": "fixture"}],
        })

    checks = []
    native = args.native_root.resolve()
    for provider, adapter in [("codex", "codex-adapter/bin/codex-acp"), ("claude", "claude-adapter/bin/claude-agent-acp")]:
        environment = closed_environment(root / (provider + "-probe-home"))
        enroll(environment, provider)
        result = subprocess.run([str(native / adapter), "--version"], env=environment, cwd=root,
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        require(result.returncode == 0, f"Artifact version probe requires session bindings when {backend} is enabled")
    checks.append("enrolled_artifact_probes_need_no_native_session_binding")

    codex = native / "codex/package/vendor/x86_64-unknown-linux-musl/bin/codex"
    launcher = native / "codex-adapter/app/cowboy-launch.mjs"
    api = Api([{"type": "custom_tool_call", "call_id": "memory-read", "name": "exec", "namespace": "functions", "input": "text(await tools." + qualified + "(" + json.dumps(memory_arguments) + "));"}, final("memory-done"), final("corrected"), final("forgotten")])
    environment = closed_environment(root / "codex-home")
    enroll(environment, "codex")
    environment.update({"COWBOY_OFFLINE_FIXTURE_KEY": "fake-fixture", "COWBOY_PRIVATE_CODEX_EXECUTABLE": str(codex), "COWBOY_PRIVATE_CODEX_ARGUMENTS": "[]"})
    home = Path(environment["CODEX_HOME"])
    home.mkdir(parents=True)
    (home / "config.toml").write_text('model = "gpt-6-astra"\nmodel_provider = "fixture"\n[model_providers.fixture]\nname = "Fixture"\n' + f'base_url = "http://127.0.0.1:{api.server_port}/v1"\nwire_api = "responses"\nenv_key = "COWBOY_OFFLINE_FIXTURE_KEY"\nrequest_max_retries = 0\nstream_max_retries = 0\n')
    client = Executor([shutil.which("node"), str(launcher), "--cowboy-private-cli", "app-server"], 60, environment=environment, cwd=runtime)
    try:
        client.request("initialize", {"clientInfo": {"name": f"{backend}-acceptance", "version": "1"}})
        client.send({"method": "initialized", "params": {}})
        thread = client.request("thread/start", {"cwd": str(runtime), "approvalPolicy": "never", "sandbox": "danger-full-access"})["thread"]["id"]
        check_codex_inventory(client, thread, backend, args.codeact)
        complete_turn(client, thread, "Find the release protocol marker.")
        encoded = json.dumps(api.requests)
        require(marker in json.dumps(api.requests[0]), "Codex automatic recall missing")
        require(qualified in encoded, "Codex memory tool name missing")
        require(any(marker in str(item.get("output")) for request in api.requests for item in request.get("input", []) if item.get("type") in ("function_call_output", "custom_tool_call_output")), "Codex MCP did not return memory data")
        checks.append("packaged_codex_native_http_mcp_and_recall")
        if args.codeact:
            require(store.sequence == 2, "Codex CodeAct mutation was not committed exactly once")
            checks.append("packaged_codex_ts_compile_batched_read_lazy_shell_and_atomic_commit")
        # Automatic capture includes the actual public final message, no helper history scan.
        deadline = time.monotonic() + 3
        while not store.status()["jobs"] and time.monotonic() < deadline:
            time.sleep(0.05)
        require(bool(store.status()["jobs"]), "native turn was not queued")
        checks.append("packaged_codex_completed_turn_capture")
    finally:
        client.close()
        api.close()

    if args.codeact:
        memory_arguments = {**memory_arguments, "language": "js", "operation": "claude-native-codeact", "code": memory_arguments["code"].replace('"topic": "codeact-proof"', '"topic": "claude-codeact-proof"')}
    api = ScriptedApi([tool(qualified, memory_arguments)])
    environment = closed_environment(root / "claude-home")
    enroll(environment, "claude")
    environment.update({"ANTHROPIC_BASE_URL": f"http://127.0.0.1:{api.server_port}", "ANTHROPIC_API_KEY": "fake-fixture", "COWBOY_PRIVATE_CLAUDE_EXECUTABLE": str(native / "claude/package/claude"), "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"})
    client = Claude(str(native / "claude-adapter/bin/cowboy-configured-cli"), environment, runtime, WorkspaceFixture(runtime), aliases=False, bound_native=True)
    try:
        client.ready()
        result = client.prompt(text="Find the release protocol marker.")
        require(not result.get("is_error"), "Claude native turn failed")
        check_claude_inventory(api.requests, backend, args.codeact)
        require(marker in json.dumps(api.requests[0]), "Claude automatic recall missing")
        encoded = json.dumps(api.requests)
        require(qualified in encoded, "Claude memory tool name missing")
        outputs = [b for r in api.requests for m in r.get("messages", []) for b in (m.get("content") if isinstance(m.get("content"), list) else []) if b.get("type") == "tool_result"]
        require(any(marker in json.dumps(b) for b in outputs), "Claude MCP did not return memory data")
        checks.append("packaged_claude_native_http_mcp_and_shared_recall")
        if args.codeact:
            require(store.sequence == 3, "Claude CodeAct mutation was not committed exactly once")
            checks.append("packaged_claude_js_batched_read_lazy_shell_and_atomic_commit")
    finally:
        client.close()
        api.close()
    return checks


def main():
    args = parse_args()
    require([name for _, name in socket.if_nameindex()] == ["lo"], "loopback namespace required")
    require(not args.receipt.exists(), "new receipt required")
    backend, source = memory_source(vars(args))
    with tempfile.TemporaryDirectory(prefix=f"{backend}-native-") as directory:
        root = Path(directory)
        package, state, store, access, Principal, service = initialize_backend(source, root / "instance", backend)
        if args.codeact:
            (state / "runtime.json").write_bytes(args.runtime_config.read_bytes())
        server = service.Server(("127.0.0.1", 0), service.Application(store, access))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            checks = run_native(args, root, backend, store, access, server, Principal)
        finally:
            server.shutdown()
            server.server_close()

    report = {"schema": f"cowboy.{backend}-native-conformance/v1", "accepted": True,
              "retrieval_mode": "matrix-ts-v1" if args.codeact else "matrix-python-v1" if args.code_mode else "memory_get",
              "checks": checks, "not_checked": ["remote execution placement", "live model quality", "native-memory baseline"]}
    if backend == "zion":
        report.update({"backend_package": package, "mcp_server": backend})
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    with args.receipt.open("x") as receipt:
        receipt.write(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
