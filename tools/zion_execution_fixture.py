"""Disposable Zion fixture for the network-isolated native execution gates.

The Rust executable is built outside the namespace. All instance, client and
session files below belong only to the fixture; no real enrollment is read.
"""
import atexit
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import time

from execution_environment_probe import require
from plugin_runtime_conformance import closed_environment, stop_group

MEMORY_TOOLS = ("memory_search", "memory_get", "memory_put", "memory_forget")
SERVER = "zion"


def write_binding(environment, provider, config):
    path = Path(environment["XDG_CONFIG_HOME"]) / "cowboy" / "memory" / SERVER / f"{provider}.json"
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with open(path, "x", opener=_private_file) as binding:
        json.dump(config, binding)
    # An enrollment alone does not enable memory; exercise the session
    # descriptor the Machine publishes when the installed plugin is active.
    descriptor = path.parent / "session-extensions.json"
    with open(descriptor, "x", opener=_private_file) as output:
        json.dump({
            "schema": 1,
            "memory": {
                "plugin": {"id": SERVER},
                "protocol": "zion_http_v1",
                "tools": list(MEMORY_TOOLS),
                "enable_tools": True,
                "enable_recall": True,
                "observe": True,
            },
        }, output)
    environment["COWBOY_SESSION_EXTENSIONS"] = str(descriptor)
    return path


def _private_file(path, flags):
    return os.open(path, flags, 0o600)


class ZionService:
    """Run the fixture through the real Rust CLI and HTTP API, never Python imports."""

    def __init__(self, binary, root):
        require([name for _, name in socket.if_nameindex()] == ["lo"], "loopback namespace required")
        self.binary = Path(binary).resolve(strict=True)
        require(self.binary.is_file() and os.access(self.binary, os.X_OK),
                "built Zion executable required")
        self.root = root
        instance = root / "zion-instance"
        require(not instance.exists(), "fresh Zion instance required")
        environment = closed_environment(root / "zion-service-home")
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            self.port = listener.getsockname()[1]
        command = [str(self.binary)]
        subprocess.run([*command, "init", "--instance", str(instance), "--owner", "fixture",
                        "--project", "fixture", "--port", str(self.port)],
                       env=environment, cwd=root, stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, check=True, timeout=30)
        access = json.loads((instance / ".zion" / "access.json").read_text())
        self.clients = {client["provider"]: client for client in access["clients"]}
        self.storage_schema = json.loads((instance / "instance.json").read_text())["storage_schema"]
        self.version = json.loads(subprocess.check_output(
            [*command, "version"], env=environment, cwd=root, timeout=30,
            stdin=subprocess.DEVNULL))["version"]
        self.endpoint = f"http://127.0.0.1:{self.port}"
        self.process = subprocess.Popen(
            [*command, "serve", "--instance", str(instance), "--bind", "127.0.0.1",
             "--port", str(self.port)], env=environment, cwd=root,
            start_new_session=True, stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        atexit.register(self.close)
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                require(self.process.poll() is None, "Zion fixture service exited")
                try:
                    if self.http("GET", "/healthz")["ready"] is True:
                        break
                except OSError:
                    time.sleep(0.05)
            else:
                require(False, "Zion fixture service did not become ready")
        except BaseException:
            self.close()
            raise

    def close(self):
        if self.process is not None:
            stop_group(self.process)
            self.process = None
            atexit.unregister(self.close)

    def http(self, method, path, *, headers=None, body=None, expected_status=200):
        # HTTPConnection stays on the fixture loopback; no proxy or redirect.
        connection = HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request(method, path, body, headers or {})
            response = connection.getresponse()
            require(response.status == expected_status,
                    f"Zion fixture {path} returned HTTP {response.status}, expected {expected_status}")
            return json.loads(response.read())
        finally:
            connection.close()

    def call(self, action, provider, binding, payload):
        return self.http("POST", "/v1/" + action, headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + self.clients[provider]["token"],
            "X-Zion-Binding": json.dumps(binding),
        }, body=json.dumps({"binding": binding, "payload": payload}))

    def seed(self, provider, machine, text):
        binding = {"project": "fixture", "machine": machine, "session": "source-session"}
        observation = self.call("observe", provider, binding, {
            "turn": "seed", "learn": False,
            "events": [{"id": "source", "role": "user", "text": text}],
        })
        record = self.call("put", provider, binding, {
            "operation": "seed", "scope": "project", "topic": "fixture-memory",
            "kind": "fact", "title": "Fixture memory", "body": text, "expected_revision": 0,
            "sources": [{"event": observation["events"][0], "quote": text}],
        })
        require(re.fullmatch(r"mem-[0123456789abcdefghjkmnpqrstvwxyz]{8}", record["id"]),
                "Zion fixture did not produce a typed memory ID")
        return record["id"]

    def enroll(self, environment, provider, projects):
        return write_binding(environment, provider, {
            "schema": 1, "provider": provider, "endpoint": self.endpoint,
            "token": self.clients[provider]["token"],
            "state_dir": str(self.root / "zion-delivery"),
            "projects": projects,
        })

    def captured_turns(self):
        status = self.call("status", "operator", {
            "project": "fixture", "machine": "fixture-host", "session": "operator",
        }, {})
        return sum(status["jobs"].values())

    def wait_for_capture(self, previous):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if self.captured_turns() > previous:
                return
            time.sleep(0.05)
        require(False, "Native turn was not durably captured by Zion")


class ZionFixture:
    def __init__(self, inputs, root, descriptor_path, provider, environment):
        require("matrix_source" not in inputs,
                "matrix_source is retired; remove it and use zion_source for memory conformance")
        self.enabled = bool(inputs.get("zion_source"))
        self.allowed_tools = set()
        if not self.enabled:
            return
        binary = os.environ.get("ZION_FIXTURE_BINARY")
        require(binary, "build the requested Zion source before entering the network namespace")
        self.service = ZionService(binary, root)
        descriptor = json.loads(descriptor_path.read_text())["binding"]
        machine = descriptor["environment"]["machine_id"]
        self.marker = "ZION_REMOTE_PROOF"
        # Zion excludes binding identities such as project "fixture" from recall anchors.
        text = f"The offline tool run for this fixture release requires memory marker {self.marker}."
        self.id = self.service.seed(provider, machine, text)
        self.arguments = {"id": self.id}
        self.tool_name = "mcp__zion__memory_get"
        self.allowed_tools = {"mcp__zion__" + name for name in MEMORY_TOOLS}
        self.service.enroll(environment, provider, [
            {"workspace": descriptor["workspace"]["id"], "machine": machine, "project": "fixture"},
        ])
        self.before = self.service.captured_turns()

    def accept(self, requests):
        if not self.enabled:
            return []
        require(requests and self.marker in json.dumps(requests[0]),
                "Automatic Zion recall missing before the first native tool call")
        self.service.wait_for_capture(self.before)
        outputs = [item for request in requests for item in request.get("input", [])
                   if item.get("type") in ("custom_tool_call_output", "function_call_output")
                   and item.get("call_id") == "fixture-memory"]
        outputs += [block for request in requests for message in request.get("messages", [])
                    for block in (message.get("content") if isinstance(message.get("content"), list) else [])
                    if block.get("type") == "tool_result"]
        require(self.marker in json.dumps(outputs), "Remote memory tool returned no scoped data")
        return ["zion_memory_uses_runtime_service_with_bound_target_scope",
                "zion_remote_turns_are_durably_captured"]
