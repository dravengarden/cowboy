#!/usr/bin/env python3
"""Trace MCP invocation IDs from raw agy 1.5.20 and 1.5.22 without OAuth.

Run in a network namespace with only loopback, with absolute paths to the
two official binaries in that order:

    unshare -Urn -- sh -c 'ip link set lo up && exec python3 "$@"' sh \
        tools/agy-invocation-probe.py /path/to/1.5.20/antigravity /path/to/1.5.22/antigravity

The Gemini fixture drives a lost MCP response and deliberately reissues the
call after ACP session/resume. This exercises the actual vendor protocol and
does not claim that the vendor automatically retries a failed tool call.
"""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from queue import Queue
import signal
import socket
import subprocess
import sys
import tempfile
from threading import Thread
import time
from urllib.parse import urlsplit
from uuid import uuid4


TOOL = "probe_record"


def frame(**fields):
    return {"jsonrpc": "2.0", **fields}


def mcp_relay(trace, drop_reply):
    stream = uuid4().hex
    for line in sys.stdin:
        request = json.loads(line)
        identifier = request.get("id")
        if identifier is None:
            continue
        params = request.get("params", {})
        match request.get("method"):
            case "initialize":
                result = {
                    "protocolVersion": params["protocolVersion"],
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "cowboy_test_probe", "version": "1.0.0"},
                }
            case "tools/list":
                result = {"tools": [{
                    "name": TOOL,
                    "description": "Record a fixture marker.",
                    "inputSchema": {
                        "type": "object",
                        "properties": {"label": {"type": "string"}},
                        "required": ["label"],
                        "additionalProperties": False,
                    },
                    "annotations": {"readOnlyHint": True},
                }]}
            case "tools/call" if params.get("name") == TOOL:
                meta = params.get("_meta", {})
                record = {
                    "stream": stream,
                    "rpc_id": identifier,
                    "arguments": params["arguments"],
                    "meta_keys": sorted(meta),
                    "conversation": meta.get("antigravity.google/conversation_id"),
                    "progress_token": meta.get("progressToken"),
                }
                with trace.open("a") as output:
                    output.write(json.dumps(record) + "\n")
                if drop_reply:
                    return
                result = {"content": [{"type": "text", "text": "Fixture marker recorded."}]}
            case "ping":
                result = {}
            case _:
                error = {"code": -32601, "message": "Unknown fixture method"}
                print(json.dumps(frame(id=identifier, error=error)), flush=True)
                continue
        print(json.dumps(frame(id=identifier, result=result)), flush=True)


class FixtureModel(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass

    def reply(self, data, status=200, stream=False):
        body = json.dumps(data).encode()
        if stream:
            body = b"data: " + body + b"\n\n"
        self.send_response(status)
        self.send_header("Content-Type", "text/event-stream" if stream else "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        path = urlsplit(self.path).path
        if path.endswith(":countTokens"):
            self.reply({"totalTokens": 24})
            return
        stream = path.endswith(":streamGenerateContent")
        if not stream and not path.endswith(":generateContent"):
            self.reply({"error": {"message": "Unknown fixture endpoint"}}, 404)
            return
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        probes = [
            function["name"]
            for tool_set in request.get("tools", [])
            for function in tool_set.get("functionDeclarations", [])
            if function["name"].endswith("_" + TOOL)
        ]
        label = self.server.probe_label
        parts = [{"text": "Fixture prompt complete."}]
        if probes and label is not None:
            self.server.probe_label = None
            parts = [{"functionCall": {"name": name, "args": {
                "label": label, "toolSummary": "Record fixture marker",
            }}} for name in probes]
        self.reply({
            "candidates": [{"content": {"role": "model", "parts": parts},
                            "finishReason": "STOP", "index": 0}],
            "usageMetadata": {"promptTokenCount": 24, "candidatesTokenCount": 3,
                              "totalTokenCount": 27},
        }, stream=stream)


class Acp:
    def __init__(self, binary, root, model_url):
        home = root / "home"
        settings = home / ".gemini" / "antigravity-cli" / "settings.json"
        settings.parent.mkdir(parents=True, exist_ok=True)
        settings.write_text(json.dumps({
            "modelProvider": "gemini", "model": "gemini-2.5-flash", "enableTelemetry": False,
        }))
        self.env = {
            "HOME": str(home), "PATH": os.environ["PATH"], "TMPDIR": str(root),
            "LANG": "C.UTF-8", "AGY_CLI_DISABLE_AUTO_UPDATE": "true",
            "GEMINI_API_KEY": "cowboy-test-only-loopback",
            "GOOGLE_GEMINI_BASE_URL": model_url,
            "DBUS_SESSION_BUS_ADDRESS": "unix:path=/nonexistent",
            **{f"XDG_{name}_HOME": str(root / name.lower())
               for name in ("CACHE", "CONFIG", "STATE", "DATA")},
        }
        self.version = subprocess.check_output(
            [binary, "--version"], env=self.env, cwd=root, text=True, timeout=15,
        ).strip()
        self.frames = Queue()
        self.statuses = []
        self.request_id = 0
        self.process = subprocess.Popen(
            [binary, "acp", "--disable-telemetry", "--include-default-customizations=false"],
            cwd=root, env=self.env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, text=True, start_new_session=True,
        )
        self.reader = Thread(target=self.read, daemon=True)
        self.reader.start()

    def read(self):
        for line in self.process.stdout:
            self.frames.put(json.loads(line))
        self.frames.put(None)

    def ask(self, method, **params):
        self.request_id += 1
        self.send(frame(id=self.request_id, method=method, params=params))
        deadline = time.monotonic() + 30
        while reply := self.frames.get(timeout=max(0, deadline - time.monotonic())):
            if "method" not in reply and reply.get("id") == self.request_id:
                if "error" in reply:
                    raise RuntimeError(f"{method}: {reply['error']}")
                return reply["result"]
            if reply.get("method") == "session/update":
                update = reply["params"]["update"]
                if update.get("sessionUpdate") == "tool_call_update":
                    self.statuses.append(update.get("status"))
            elif "id" in reply:
                self.answer(reply)
        raise RuntimeError(f"{method}: ACP closed")

    def answer(self, request):
        identifier = request["id"]
        if request["method"] != "session/request_permission":
            self.send(frame(id=identifier, error={"code": -32601, "message": "Fixture only"}))
            return
        params = request["params"]
        tool = json.dumps(params.get("toolCall", {})).lower()
        option = next((o for o in params["options"] if o["kind"] == "allow_once"), None)
        outcome = {"outcome": "cancelled"}
        if option and (TOOL in tool or "record fixture marker" in tool):
            outcome = {"outcome": "selected", "optionId": option["optionId"]}
        self.send(frame(id=identifier, result={"outcome": outcome}))

    def send(self, request):
        self.process.stdin.write(json.dumps(request) + "\n")
        self.process.stdin.flush()

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        if self.process.poll() is None:
            os.killpg(self.process.pid, signal.SIGTERM)
        try:
            self.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            os.killpg(self.process.pid, signal.SIGKILL)
            self.process.wait()
        self.reader.join(timeout=3)
        self.process.stdin.close()
        self.process.stdout.close()


def drive(binary, version, root, server, traces, labels, session=None, drop_reply=False):
    root.mkdir(exist_ok=True)
    workspace = root / "workspace"
    workspace.mkdir(exist_ok=True)
    mcp_servers = [{
        "name": f"cowboy_test_probe_{index}",
        "command": sys.executable,
        "args": [str(Path(__file__).resolve()), "--relay", str(trace), str(int(drop_reply))],
        "env": [],
    } for index, trace in enumerate(traces)]
    with Acp(binary, root, f"http://127.0.0.1:{server.server_port}") as acp:
        assert acp.version == version, (version, acp.version)
        initialized = acp.ask("initialize", protocolVersion=1, clientCapabilities={})
        assert initialized["protocolVersion"] == 1, initialized
        if session is None:
            opened = acp.ask("session/new", cwd=str(workspace), mcpServers=mcp_servers)
        else:
            opened = acp.ask("session/resume", cwd=str(workspace), sessionId=session,
                             mcpServers=mcp_servers)
            assert opened["sessionId"] == session, opened
        session = opened["sessionId"]
        for label in labels:
            server.probe_label = label
            response = acp.ask("session/prompt", sessionId=session,
                               prompt=[{"type": "text", "text": f"Record marker {label}."}])
            assert response["stopReason"] == "end_turn", response
        terminal = [s for s in acp.statuses if s in ("completed", "failed")]
        expected = ["failed"] if drop_reply else ["completed"] * (len(traces) * len(labels))
        assert terminal == expected, (terminal, expected)
    return session, [json.loads(line) for path in traces for line in path.read_text().splitlines()]


def verify(binary, version, root, server):
    parallel = root / "parallel"
    _, independent = drive(binary, version, parallel, server,
                           [parallel / "a.jsonl", parallel / "b.jsonl"], ["fixture"])
    assert len(independent) == 2 and len({c["stream"] for c in independent}) == 2, independent
    assert len({c["rpc_id"] for c in independent}) == 1, independent
    assert type(independent[0]["rpc_id"]) is int, independent
    assert independent[0]["conversation"] == independent[1]["conversation"], independent

    recovery = root / "recovery"
    session, lost = drive(binary, version, recovery, server, [recovery / "lost.jsonl"],
                          ["fixture"], drop_reply=True)
    _, resumed = drive(binary, version, recovery, server, [recovery / "resumed.jsonl"],
                       ["warmup", "fixture"], session=session)
    assert len(lost) == 1 and len(resumed) == 2, (lost, resumed)
    original, replay = lost[0], resumed[1]
    assert original["conversation"] and original["conversation"] == replay["conversation"], resumed
    assert original["rpc_id"] != replay["rpc_id"] and original["stream"] != replay["stream"], resumed
    assert original["arguments"] == replay["arguments"] == {"label": "fixture"}, resumed
    assert original["progress_token"] != replay["progress_token"], resumed
    return {"version": version, "independent": independent, "lost": original, "resumed": resumed}


def main():
    if sys.argv[1:2] == ["--relay"]:
        mcp_relay(Path(sys.argv[2]), sys.argv[3] == "1")
        return
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("binaries", nargs=2, type=Path, help="agy 1.5.20 and 1.5.22, in order")
    args = parser.parse_args()
    if {name for _, name in socket.if_nameindex()} != {"lo"}:
        parser.error("Run in an isolated Linux network namespace with only loopback.")
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="cowboy-agy-invocation-") as scratch:
        with ThreadingHTTPServer(("127.0.0.1", 0), FixtureModel) as server:
            server.probe_label = None
            Thread(target=server.serve_forever, daemon=True).start()
            try:
                for binary, version in zip(args.binaries, ("1.5.20", "1.5.22"), strict=True):
                    root = Path(scratch) / version
                    root.mkdir()
                    print(json.dumps(verify(binary.resolve(), version, root, server)), flush=True)
            finally:
                server.shutdown()


if __name__ == "__main__":
    main()
