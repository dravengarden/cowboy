"""Exact packaged native clients against disposable Zion and scripted models.

The recipe builds the independent Rust service before isolating the network.
No production configuration, credentials, history, memories or endpoints are used.
"""
import argparse
import json
from pathlib import Path
import socket
import subprocess
import tempfile

from execution_environment_probe import Executor, require
from execution_environment_codex_turn_probe import Api, final
from execution_environment_claude_probe import Claude, ScriptedApi, WorkspaceFixture, tool
from execution_worker_conformance import complete_turn
from plugin_runtime_conformance import closed_environment
from zion_execution_fixture import MEMORY_TOOLS, ZionService


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zion-binary", type=Path, required=True)
    parser.add_argument("--native-root", type=Path, required=True)
    parser.add_argument("--receipt", type=Path, required=True)
    return parser.parse_args()


def valid_tool_inventory(names):
    return set(names) == set(MEMORY_TOOLS)


def check_codex_inventory(client, thread):
    inventory = client.request("mcpServerStatus/list", {"threadId": thread})
    servers = []
    for server in inventory["data"]:
        tools = server.get("tools") or []
        names = [tool["name"] for tool in (tools.values() if isinstance(tools, dict) else tools)]
        if server["name"] == "zion" or any(name.startswith("memory_") for name in names):
            servers.append((server["name"], names))
    require(len(servers) == 1 and servers[0][0] == "zion",
            "Native Codex must expose exactly one Zion memory server")
    require(valid_tool_inventory(servers[0][1]), f"Native Zion tool inventory differs: {servers[0][1]}")


def check_claude_inventory(requests):
    prefix = "mcp__zion__"
    names = {definition.get("name", "") for request in requests for definition in request.get("tools", [])}
    # The separate Matrix control-plane MCP server is not a memory backend.
    control_tools = {f"mcp__matrix__{family}_{tool}" for family in ("matrix", "cowboy")
                     for tool in ("status", "read", "execute", "receipt")}
    advertised = {name for name in names - control_tools
                  if name.startswith((prefix, "mcp__matrix__", "mcp__blitz__"))
                  or (name.startswith("mcp__") and "__memory_" in name)}
    require(all(name.startswith(prefix) for name in advertised),
            "Native Claude exposed a non-Zion memory namespace")
    require(valid_tool_inventory([name.removeprefix(prefix) for name in advertised]),
            f"Native Claude Zion tool inventory differs: {sorted(advertised)}")


def run_native(args, root, service):
    runtime = root / "workspace"
    runtime.mkdir()
    marker = "ZION-SHARED-619"
    text = f"The release protocol requires receipt marker {marker}."
    memory_id = service.seed("codex", "fixture-host", text)
    qualified = "mcp__zion__memory_get"
    memory_arguments = {"id": memory_id}

    def enroll(environment, provider):
        service.enroll(environment, provider, [
            {"path": str(runtime), "machine": "fixture-host", "project": "fixture"},
        ])

    checks = []
    native = args.native_root.resolve()
    for provider, adapter in [("codex", "codex-adapter/bin/codex-acp"), ("claude", "claude-adapter/bin/claude-agent-acp")]:
        environment = closed_environment(root / (provider + "-probe-home"))
        enroll(environment, provider)
        result = subprocess.run([str(native / adapter), "--version"], env=environment, cwd=root,
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        require(result.returncode == 0, "Artifact version probe requires session bindings when Zion is enabled")
    checks.append("enrolled_artifact_probes_need_no_native_session_binding")

    codex = native / "codex/package/vendor/x86_64-unknown-linux-musl/bin/codex"
    # The packaged entrypoint resolves its own exact split Node runtime. Do not
    # bypass it with the development shell's (separately versioned) node.
    launcher = native / "codex-adapter/bin/codex-acp"
    api = Api([{"type": "custom_tool_call", "call_id": "memory-read", "name": "exec", "namespace": "functions", "input": "text(await tools." + qualified + "(" + json.dumps(memory_arguments) + "));"}, final("memory-done")])
    environment = closed_environment(root / "codex-home")
    enroll(environment, "codex")
    environment.update({"COWBOY_OFFLINE_FIXTURE_KEY": "fake-fixture", "COWBOY_PRIVATE_CODEX_EXECUTABLE": str(codex), "COWBOY_PRIVATE_CODEX_ARGUMENTS": "[]"})
    home = Path(environment["CODEX_HOME"])
    home.mkdir(parents=True)
    (home / "config.toml").write_text('model = "gpt-6-astra"\nmodel_provider = "fixture"\n[model_providers.fixture]\nname = "Fixture"\n' + f'base_url = "http://127.0.0.1:{api.server_port}/v1"\nwire_api = "responses"\nenv_key = "COWBOY_OFFLINE_FIXTURE_KEY"\nrequest_max_retries = 0\nstream_max_retries = 0\n')
    client = Executor([str(launcher), "--cowboy-private-cli", "app-server"], 60, environment=environment, cwd=runtime)
    try:
        client.request("initialize", {"clientInfo": {"name": "zion-acceptance", "version": "1"}})
        client.send({"method": "initialized", "params": {}})
        thread = client.request("thread/start", {"cwd": str(runtime), "approvalPolicy": "never", "sandbox": "danger-full-access"})["thread"]["id"]
        check_codex_inventory(client, thread)
        previous = service.captured_turns()
        complete_turn(client, thread, "Find the release protocol marker.")
        encoded = json.dumps(api.requests)
        require(marker in json.dumps(api.requests[0]), "Codex automatic recall missing")
        require(qualified in encoded, "Codex memory tool name missing")
        require(any(marker in str(item.get("output")) for request in api.requests for item in request.get("input", []) if item.get("type") in ("function_call_output", "custom_tool_call_output")), "Codex MCP did not return memory data")
        checks.append("packaged_codex_native_http_mcp_and_recall")
        service.wait_for_capture(previous)
        checks.append("packaged_codex_completed_turn_capture")
    finally:
        client.close()
        api.close()

    api = ScriptedApi([tool(qualified, memory_arguments)])
    environment = closed_environment(root / "claude-home")
    enroll(environment, "claude")
    environment.update({"ANTHROPIC_BASE_URL": f"http://127.0.0.1:{api.server_port}", "ANTHROPIC_API_KEY": "fake-fixture", "COWBOY_PRIVATE_CLAUDE_EXECUTABLE": str(native / "claude/package/claude"), "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"})
    client = Claude(str(native / "claude-adapter/bin/cowboy-configured-cli"), environment, runtime, WorkspaceFixture(runtime), aliases=False, bound_native=True)
    try:
        client.ready()
        previous = service.captured_turns()
        result = client.prompt(text="Find the release protocol marker.")
        require(not result.get("is_error"), "Claude native turn failed")
        check_claude_inventory(api.requests)
        require(marker in json.dumps(api.requests[0]), "Claude automatic recall missing")
        encoded = json.dumps(api.requests)
        require(qualified in encoded, "Claude memory tool name missing")
        outputs = [b for r in api.requests for m in r.get("messages", []) for b in (m.get("content") if isinstance(m.get("content"), list) else []) if b.get("type") == "tool_result"]
        require(any(marker in json.dumps(b) for b in outputs), "Claude MCP did not return memory data")
        checks.append("packaged_claude_native_http_mcp_and_shared_recall")
        service.wait_for_capture(previous)
        checks.append("packaged_claude_completed_turn_capture")
    finally:
        client.close()
        api.close()
    return checks


def main():
    args = parse_args()
    require([name for _, name in socket.if_nameindex()] == ["lo"], "loopback namespace required")
    require(not args.receipt.exists(), "new receipt required")
    with tempfile.TemporaryDirectory(prefix="zion-native-") as directory:
        root = Path(directory)
        service = ZionService(args.zion_binary, root)
        try:
            require(service.storage_schema == 3, "Zion schema-3 fixture instance required")
            binding = {"project": "fixture", "machine": "fixture-host", "session": "route-probe"}
            headers = {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + service.clients["codex"]["token"],
                "X-Zion-Binding": json.dumps(binding),
            }
            initialize = json.dumps({
                "jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {"protocolVersion": "2025-11-25"},
            })
            service.http("POST", "/mcp", headers=headers, body=initialize)
            for path in ("/mcp/direct", "/mcp/blitz"):
                service.http("POST", path, headers=headers, body=initialize, expected_status=404)
            checks = ["zion_schema_3_and_canonical_mcp_route_only", *run_native(args, root, service)]
        finally:
            service.close()

    report = {"schema": "cowboy.zion-native-conformance/v1", "accepted": True,
              "retrieval_mode": "memory_get", "mcp_server": "zion",
              "backend_binary": str(args.zion_binary.resolve()),
              "backend_version": service.version, "storage_schema": service.storage_schema,
              "checks": checks, "not_checked": ["remote execution placement", "live model quality", "native-memory baseline"]}
    args.receipt.parent.mkdir(parents=True, exist_ok=True)
    with args.receipt.open("x") as receipt:
        receipt.write(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
