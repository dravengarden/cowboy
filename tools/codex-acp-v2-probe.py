#!/usr/bin/env python3
"""Run the pinned Codex ACP v2 stack against a loopback Responses fixture.

Use an isolated Linux network namespace with only loopback. Pass the built
codex-acp 2.13.0 index.js and the exact native Codex CLI from the Cowboy lock.
The managed probe uses the built adapter's read-only launch profile.
"""
import argparse
from pathlib import Path
import json
import socket
import subprocess
import shutil
import tempfile
import time

from execution_environment_codex_turn_probe import Api, final
from execution_environment_probe import Executor
from plugin_runtime_conformance import closed_environment

OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {"result": {"type": "string"}},
    "required": ["result"],
    "additionalProperties": False,
}

def drive(executor, method, params, *, keep=None):
    executor.request_id += 1
    rid = executor.request_id
    executor.send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
    deadline = time.monotonic() + 45
    while True:
        reply = executor.frame(deadline)
        if keep is not None:
            keep.append(reply)
        if reply.get("id") == rid and "method" not in reply:
            return reply

def idle(executor, states):
    deadline = time.monotonic() + 45
    while True:
        message = executor.frame(deadline)
        if message.get("method") != "session/update":
            continue
        event = message["params"]["update"]
        if event.get("sessionUpdate") == "state_update":
            states.append({key: val for key, val in event.items() if key in ("state", "stopReason", "background")})
            if event["state"] == "idle" and "stopReason" in event:
                return event

def probe(command, codex, profile):
    message = final("first")
    if profile:
        message["content"][0]["text"] = '{"result":"fixture"}'
    api = Api([message])
    try:
        with tempfile.TemporaryDirectory(prefix="cowboy-codex-acp-v2-") as path:
            work = Path(path)
            cwd = work / "workspace"
            cwd.mkdir()
            env = closed_environment(work / "home")
            codex_home = Path(env["CODEX_HOME"])
            codex_home.mkdir()
            (codex_home / "config.toml").write_text(
                'model = "gpt-6-astra"\nmodel_provider = "cowboy_fixture"\napproval_policy = "never"\n'
                '[features]\nremote_control = false\nshell_snapshot = false\n'
                '[model_providers.cowboy_fixture]\nname = "Offline fixture"\n'
                f'base_url = "http://127.0.0.1:{api.server_port}/v1"\n'
                'wire_api = "responses"\nenv_key = "COWBOY_OFFLINE_FIXTURE_KEY"\n'
                'request_max_retries = 0\nstream_max_retries = 0\n')
            env.update(CODEX_PATH=str(codex), MODEL_PROVIDER="cowboy_fixture",
                       CODEX_EXEC_SERVER_URL="none", COWBOY_OFFLINE_FIXTURE_KEY="loopback")
            if profile:
                env.update(COWBOY_PRIVATE_MANAGED_PROFILE=profile)
            hello = {"protocolVersion": 2, "info": {"name": "cowboy-v2-fixture", "version": "1"}}
            executor = Executor(command, 45, environment=env, cwd=cwd)
            try:
                init = drive(executor, "initialize", hello)
                assert init.get("result", {}).get("protocolVersion") == 2, init
                new = drive(executor, "session/new", {"cwd": str(cwd), "mcpServers": []})
                session = new.get("result", {}).get("sessionId")
                assert session, new
                args = {"sessionId": session, "idempotencyKey": "cowboy-stable-fixture-1",
                        "prompt": [{"type": "text", "text": "Reply with the fixture string."}]}
                if profile:
                    args["_meta"] = {"cowboy.dev/managedCall": {
                        "callId": "fixture", "inputRevision": "1", "outputSchema": OUTPUT_SCHEMA}}
                preack = []
                prompt = drive(executor, "session/prompt", args, keep=preack)
                assert "result" in prompt, prompt
                states = [{k:v for k, v in event.items() if k in ("state", "stopReason", "background")}
                          for frame in preack
                          if (event := frame.get("params", {}).get("update", {})).get("sessionUpdate") == "state_update"]
                end = idle(executor, states)
                assert end.get("stopReason") == "end_turn", end
                assert len(api.requests) == 1 and api.failure is None, (len(api.requests), api.failure)
                if profile:
                    assert api.requests[0]["text"]["format"]["schema"] == OUTPUT_SCHEMA
            finally:
                executor.close()
            replay = Executor(command, 45, environment=env, cwd=cwd)
            try:
                assert drive(replay, "initialize", hello)["result"]["protocolVersion"] == 2
                replay_events = []
                resume = drive(replay, "session/resume", {
                    "cwd": str(cwd), "sessionId": session, "replayFrom": {"type": "start"},
                }, keep=replay_events)
                assert "result" in resume, resume
                retained = [frame["params"]["update"]["messageId"] for frame in replay_events
                            if frame.get("params", {}).get("update", {}).get("sessionUpdate")
                            in ("user_message", "user_message_chunk")]
                replayed = drive(replay, "session/prompt", args, keep=replay_events)
                assert prompt["result"] == replayed["result"], (prompt, replayed)
                after_retry = []
                assert "result" in drive(replay, "session/resume", {
                    "cwd": str(cwd), "sessionId": session,
                }, keep=after_retry)
                retry_states = [frame["params"]["update"]["state"] for frame in after_retry
                                if frame.get("params", {}).get("update", {}).get("sessionUpdate") == "state_update"]
                assert prompt["result"]["messageId"] in retained, (profile, len(retained))
                assert retry_states == ["idle"], (profile, retry_states)
                assert len(api.requests) == 1 and api.failure is None, (
                    profile, len(api.requests), api.failure, retry_states,
                )
                print(json.dumps({"profile": profile, "protocol_version": 2,
                                  "attempts": 2, "model_requests": len(api.requests),
                                  "states": states,
                                  "initial_request_settled": bool(prompt["result"]["messageId"]),
                                  "resume_events": [frame.get("params", {}).get("update", {}).get("sessionUpdate")
                                                    for frame in replay_events if frame.get("method") == "session/update"]}))
            finally:
                replay.close()
    finally:
        api.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--adapter", required=True, type=Path)
    parser.add_argument("--codex", required=True, type=Path)
    args = parser.parse_args()
    if {name for _, name in socket.if_nameindex()} != {"lo"}:
        parser.error("Run in an isolated Linux network namespace with only loopback.")
    node = shutil.which("node")
    if not node:
        parser.error("Run with the repository's pinned Node.")
    command = [node, str(args.adapter.resolve())]
    codex = args.codex.resolve()
    with tempfile.TemporaryDirectory(prefix="cowboy-codex-acp-version-") as scratch:
        env = closed_environment(Path(scratch))
        Path(env["CODEX_HOME"]).mkdir()
        adapter_version = subprocess.check_output([*command, "--version"], env=env, text=True).strip()
        native_version = subprocess.check_output([codex, "--version"], env=env, text=True).strip()
        assert adapter_version == "@agentclientprotocol/codex-acp 2.13.0", adapter_version
        assert native_version == "codex-cli 0.173.0", native_version
    for profile in (None, "read-only-v1"):
        probe(command, codex, profile)


if __name__ == "__main__":
    main()
