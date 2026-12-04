#!/usr/bin/env python3
"""Probe the pinned Claude CLI against a scripted loopback Messages API.

Run in the pinned shell with --claude pointing at the signed release's CLI.
The disposable home and the fake API key isolate the fixture from real sessions.
"""
import argparse
import hashlib
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import uuid

from execution_environment_claude_probe import ApiHandler, ScriptedApi
from plugin_runtime_conformance import closed_environment, stop_group


class RetryHandler(ApiHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path.split("?")[0] == "/v1/messages":
            self.server.attempts.append(json.loads(body))
        encoded = b'{"type":"error","error":{"type":"overloaded_error","message":"fixture overload"}}'
        self.send_response(529)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


def cli(binary, workspace, env, *args, timeout=50):
    process = subprocess.Popen(
        [str(binary), *args], cwd=workspace, env=env, stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True,
    )
    try:
        out, error = process.communicate(timeout=timeout)
        return process.returncode, out, error
    finally:
        stop_group(process)


def transcripts(config):
    return {file.relative_to(config).as_posix(): hashlib.sha256(file.read_bytes()).hexdigest()
            for file in config.glob("projects/**/*.jsonl")}


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()[:16]


def probe_mcp(binary, workspace, env, base, delay, timeout_ms):
    marker = workspace / "tool-started"
    marker.unlink(missing_ok=True)
    config = {"mcpServers": {"fixture": {"command": sys.executable, "args": [
        str(Path(__file__).with_name("planner_heartbeat_mcp_fixture.py").resolve()),
        str(delay), str(marker),
    ]}}}
    tool_name = "mcp__fixture__wait"
    received = {}

    def invoke(requests):
        assert tool_name in [tool["name"] for tool in requests[-1]["tools"]]
        return [{"type": "tool_use", "name": tool_name, "id": "toolu_fixture", "input": {}}]

    def finish(requests):
        received["latency"] = round(time.monotonic() - float(marker.read_text()), 2)
        received["completed"] = "WAIT_FINISHED" in json.dumps(requests[-1]["messages"][-1])
        return [{"type": "text", "text": "ok"}]

    api = ScriptedApi([invoke, finish], native_titles=True)
    try:
        native_env = dict(env, ANTHROPIC_BASE_URL=f"http://127.0.0.1:{api.server_port}")
        if timeout_ms is not None:
            native_env["MCP_TOOL_TIMEOUT"] = str(timeout_ms)
        code, out, error = cli(
            binary, workspace, native_env, *base, "--mcp-config", json.dumps(config),
            "--allowedTools", tool_name, "--settings", '{"disableAllHooks":true}',
            "Call the fixture wait tool.", timeout=100,
        )
        assert code == 0 and not api.failure and received, (out, error, api.failure)
        return received
    finally:
        api.close()


def probe_turn_limit(binary, workspace, env, base, native, baseline):
    marker = workspace / "tool-executed"
    response = [{"type": "tool_use", "name": "Bash", "id": "toolu_turn_limit",
                 "input": {"command": f"touch {marker}"}}]
    api = ScriptedApi([response], native_titles=True)
    try:
        native_env = dict(env, ANTHROPIC_BASE_URL=f"http://127.0.0.1:{api.server_port}")
        code, _, _ = cli(
            binary, workspace, native_env, *base, "--resume", native,
            "--no-session-persistence", "--max-turns", "1", "--allowedTools", "Bash",
            "--settings", '{"disableAllHooks":true}', "Reply ok.",
        )
        assert not api.failure and api.requests, api.failure
        request = api.requests[0]
        return {
            "attempts": len(api.requests), "exit_code": code, "tool_executed": marker.exists(),
            "same_tools": baseline.get("tools") == request.get("tools"),
            "same_system": baseline.get("system") == request.get("system"),
        }
    finally:
        api.close()


def run(binary):
    with tempfile.TemporaryDirectory(prefix="cowboy-claude-cache-spike-") as directory:
        root = Path(directory)
        workspace = root / "workspace"
        workspace.mkdir()
        env = closed_environment(root / "home")
        config = Path(env["CLAUDE_CONFIG_DIR"])
        config.mkdir()
        marker = workspace / "hook-ran"
        settings = config / "settings.json"
        settings.write_text(json.dumps({"hooks": {"UserPromptSubmit": [{
            "hooks": [{"type": "command", "command": f"touch {marker}"}],
        }]}}))
        env.update(
            ANTHROPIC_API_KEY="offline-fixture-not-a-credential",
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="1",
            CLAUDE_CODE_DISABLE_AUTO_MEMORY="1",
            DISABLE_AUTO_COMPACT="1",
            CLAUDE_CODE_MAX_RETRIES="0",
        )
        assert cli(binary, workspace, env, "--version")[1].split()[0] == "2.1.333"
        base = ["--print", "--output-format", "json", "--model", "claude-sonnet-4-6",
                "--strict-mcp-config"]
        native = str(uuid.uuid4())
        api = ScriptedApi([[{"type": "text", "text": "ok"}]] * 8, native_titles=True)
        try:
            env["ANTHROPIC_BASE_URL"] = f"http://127.0.0.1:{api.server_port}"
            code, out, error = cli(binary, workspace, env, *base, "--session-id", native,
                                   "Remember the disposable prefix.")
            assert code == 0 and api.requests and not api.failure, (out, error, api.failure)
            assert marker.exists(), "fixture hook did not execute on the ordinary turn"
            marker.unlink()
            before = transcripts(config)
            assert before, "fixture failed to materialize the native conversation"
            baseline = api.requests[0]
            prior_count = len(api.requests)
            restricted = ["--resume", native, "--no-session-persistence", "--tools", "",
                          "--settings", '{"disableAllHooks":true}']
            code, out, error = cli(binary, workspace, env, *base, *restricted, "Reply ok.")
            assert not api.failure, api.failure
            attempts = api.requests[prior_count:]
            assert code == 0 and attempts, (out, error)
            refresh = attempts[0]
            assert not marker.exists()
            result = {
                "restricted_success_attempts": len(attempts),
                "prefix_includes_original_user_message": any(
                    "Remember the disposable prefix" in json.dumps(message)
                    for message in refresh["messages"][:-1]),
                "same_tools": baseline.get("tools", []) == refresh.get("tools", []),
                "same_system": baseline.get("system") == refresh.get("system"),
                "system_hashes": [fingerprint(request.get("system")) for request in (baseline, refresh)],
                "base_tool_count": len(baseline.get("tools") or []),
                "restricted_tool_count": len(refresh.get("tools") or []),
                "transcript_unchanged": before == transcripts(config),
                "hook_executed": marker.exists(),
                "extra_title_attempts": len(api.title_requests),
                "token_count_requests": len(api.token_requests),
            }
        finally:
            api.close()

        api = ThreadingHTTPServer(("127.0.0.1", 0), RetryHandler)
        api.attempts = []
        thread = threading.Thread(target=api.serve_forever, daemon=True)
        thread.start()
        try:
            env["ANTHROPIC_BASE_URL"] = f"http://127.0.0.1:{api.server_port}"
            code, _, _ = cli(binary, workspace, env, *base, *restricted, "Reply ok.")
            result["overload_attempts_with_max_retries_zero"] = len(api.attempts)
            result["overload_exit_code"] = code
        finally:
            api.shutdown()
            api.server_close()
            thread.join(timeout=5)
        result["preserve_tools_with_one_turn_limit"] = probe_turn_limit(binary, workspace, env, base, native, baseline)
        result["mcp_2s_override"] = probe_mcp(binary, workspace, env, base, 5, 2000)
        result["mcp_default_76s_probe"] = probe_mcp(binary, workspace, env, base, 76, None)
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--claude", type=Path, required=True)
    print(json.dumps(run(parser.parse_args().claude.resolve()), indent=2))
