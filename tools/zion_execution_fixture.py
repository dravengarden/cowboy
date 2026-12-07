"""Optional independent Zion (or legacy Matrix) fixture for native execution gates.

The service source is supplied explicitly; the fixture never reads a real
enrollment, instance, journal or credential. Legacy Matrix inputs retain the
old MCP namespace and receipt identifiers.
"""
import atexit
from importlib import import_module
import json
import os
from pathlib import Path
import sys
import threading

from execution_environment_probe import require

MEMORY_TOOLS = ("memory_search", "memory_get", "memory_put", "memory_forget")
LEGACY_TOOLS = (*MEMORY_TOOLS, "memory_read", "memory_execute", "memory_receipt")


def memory_source(inputs):
    zion = inputs.get("zion_source")
    matrix = inputs.get("matrix_source")
    require(not (zion and matrix), "choose one Zion or legacy Matrix source")
    return ("zion", zion) if zion else ("matrix", matrix)


def initialize_backend(source, instance, backend):
    """Load only the independent checkout explicitly supplied by the caller."""
    src = Path(source).resolve() / "src"
    packages = ("zion_memory", "matrix_memory") if backend == "zion" else ("matrix_memory", "zion_memory")
    package = next((name for name in packages if (src / name / "__init__.py").is_file()), None)
    require(package is not None, "memory source has no Zion or Matrix service package")
    sys.path.insert(0, str(src))
    modules = {}
    for name in ("cli", "model", "service", "store"):
        module = import_module(f"{package}.{name}")
        require(Path(module.__file__).resolve().is_relative_to(src), "memory module outside supplied source")
        modules[name] = module
    modules["cli"].initialize(instance, "fixture", ["fixture"], 7331)
    store = modules["store"].Store(instance)
    # The transition may preserve the old on-disk instance layout as well as
    # the old Python import name. Only inspect the new disposable instance.
    state = next((instance / name for name in (".zion", ".matrix")
                  if (instance / name / "access.json").is_file()), None)
    require(state is not None, "memory fixture initialization did not create access configuration")
    access = modules["store"].load(state / "access.json")
    return package, state, store, access, modules["model"].Principal, modules["service"]


def write_binding(environment, root, backend, provider, config):
    if backend == "zion":
        # Exercise the canonical lookup, not the legacy environment override.
        path = Path(environment["XDG_CONFIG_HOME"]) / "cowboy" / "memory" / "zion" / f"{provider}.json"
    else:
        path = root / f"{provider}-matrix.json"
        environment["COWBOY_MATRIX_CONFIG"] = str(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with open(path, "x", opener=_private_file) as binding:
        json.dump(config, binding)
    return path


def _private_file(path, flags):
    return os.open(path, flags, 0o600)


class ZionFixture:
    def __init__(self, inputs, root, descriptor_path, provider, environment):
        self.backend, source = memory_source(inputs)
        self.enabled = bool(source)
        self.allowed_tools = set()
        if not self.enabled:
            return
        instance = root / f"{self.backend}-instance"
        _, state, self.store, access, Principal, service = initialize_backend(source, instance, self.backend)
        # Historical Matrix receipts may still exercise the old CodeAct
        # surface. Zion's declaration exposes only the four core tools.
        self.codeact = self.backend == "matrix" and bool(os.environ.get("MATRIX_TEST_RUNTIME"))
        if self.codeact:
            # This gate owns a PID namespace; the host manager's private socket
            # cannot validate its peer PID there. Use the authenticated user bus.
            os.environ["SYSTEMCTL_FORCE_BUS"] = "1"
            (state / "runtime.json").write_bytes(Path(os.environ["MATRIX_TEST_RUNTIME"]).read_bytes())
        self.server = service.Server(("127.0.0.1", 0), service.Application(self.store, access))
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        atexit.register(self.server.server_close)
        atexit.register(self.server.shutdown)
        descriptor = json.loads(descriptor_path.read_text())["binding"]
        client = next(c for c in access["clients"] if c["provider"] == provider)
        binding = Principal.from_config(client).bind({"project": "fixture", "machine": descriptor["environment"]["machine_id"], "session": "source-session"})
        self.marker = self.backend.upper() + "_REMOTE_PROOF"
        text = f"This fixture release requires memory marker {self.marker}."
        observation = self.store.observe(binding, {"turn": "seed", "learn": False, "events": [{"id": "source", "role": "user", "text": text}]})
        record = self.store.put(binding, {"operation": "seed", "scope": "project", "topic": "fixture-memory", "kind": "fact", "title": "Fixture memory", "body": text, "expected_revision": 0, "sources": [{"event": observation["events"][0], "quote": text}]})
        self.id = record["id"]
        self.tool = "memory_get"
        self.arguments = {"id": self.id}
        if self.codeact:
            self.tool = "memory_execute"
            payload = {"scope": "project", "topic": "codeact-proof", "kind": "fact", "title": "CodeAct proof", "body": text, "expected_revision": 0, "sources": [{"event": observation["events"][0], "quote": text}]}
            self.arguments = {"operation": "remote-native-codeact", "code": "const found=await memory.search({query:" + json.dumps(self.marker) + "}); const read=await memory.read({refs:found.hits.map(h=>h.ref),snapshot:found.snapshot}); await memory.put(" + json.dumps(payload) + "); return await shell.exec({command:'jq',args:['-r','.items[0].record.body'],stdin:JSON.stringify(read)});"}
        prefix = f"mcp__{self.backend}__"
        self.tool_name = prefix + self.tool
        # The historical Matrix artifacts may advertise the older surface.
        tools = LEGACY_TOOLS if self.backend == "matrix" else MEMORY_TOOLS
        self.allowed_tools = {prefix + name for name in tools}
        write_binding(environment, root, self.backend, provider, {
            "schema": 1, "provider": provider, "endpoint": f"http://127.0.0.1:{self.server.server_port}",
            "token": client["token"], "state_dir": str(root / f"{self.backend}-delivery"),
            "projects": [{"workspace": descriptor["workspace"]["id"], "machine": descriptor["environment"]["machine_id"], "project": "fixture"}],
        })

    def accept(self, requests):
        if not self.enabled:
            return []
        require(requests and self.marker in json.dumps(requests[0]),
                f"Automatic {self.backend} recall missing before the first native tool call")
        require(bool(self.store.status()["jobs"]), "Native remote turn was not captured")
        outputs = [item for request in requests for item in request.get("input", [])
                   if item.get("type") in ("custom_tool_call_output", "function_call_output")
                   and item.get("call_id") == "fixture-memory"]
        outputs += [block for request in requests for message in request.get("messages", [])
                    for block in (message.get("content") if isinstance(message.get("content"), list) else [])
                    if block.get("type") == "tool_result"]
        require(self.marker in json.dumps(outputs), "Remote memory tool returned no scoped data")
        checks = [f"{self.backend}_memory_uses_runtime_service_with_bound_target_scope",
                  f"{self.backend}_remote_turns_are_durably_captured"]
        if self.codeact:
            require(self.store.sequence == 2, "Remote CodeAct batch was not committed once: "
                    + json.dumps({"sequence": self.store.sequence, "fixture_outputs": outputs})[:6000])
            checks.append(f"{self.backend}_remote_native_codeact_reads_shell_and_atomic_commit")
        return checks
