"""Drive the assembled Claude v2 adapter inside the existing Keeper fixtures."""
import json
from pathlib import Path
import threading
import time

from execution_environment_claude_probe import ScriptedApi, tool
from execution_environment_probe import Executor, ProbeFailure, require


class AcpV2(Executor):
    def __init__(self, launcher, runtime, environment, *args):
        self.updates = []
        super().__init__([str(launcher), *args], 60, cwd=runtime, environment={
            **environment, "COWBOY_CLAUDE_ACP_V2": "1",
        })

    def send(self, frame):
        super().send({"jsonrpc": "2.0", **frame})

    def frame(self, deadline):
        frame = super().frame(deadline)
        if frame.get("method") == "session/update":
            self.updates.append(frame["params"]["update"])
        require(not ("method" in frame and "id" in frame), "unexpected ACP client operation")
        if frame.get("error"):
            print("Claude v2 rejection:", json.dumps(frame["error"])[:1600])
        return frame

    def until(self, start, predicate, timeout=45):
        deadline = time.monotonic() + timeout
        while True:
            for update in self.updates[start:]:
                if predicate(update):
                    return update
            start = len(self.updates)
            self.frame(deadline)

    def start(self, runtime):
        init = self.request("initialize", {
            "protocolVersion": 2, "info": {"name": "cowboy-fixture", "version": "1"},
        })
        require(init.get("protocolVersion") == 2, "packaged adapter did not negotiate v2")
        result = self.request("session/new", {"cwd": str(runtime), "mcpServers": []})
        return init, result["sessionId"]

    def prompt(self, session, key, text, nonce=None):
        params = {
            "sessionId": session, "idempotencyKey": key, "prompt": [{"type": "text", "text": text}],
        }
        if nonce is not None:
            params["_meta"] = {"cowboy.dev/attemptNonce": nonce}
        receipt = self.request("session/prompt", params)
        require(bool(receipt.get("messageId")), "missing native insertion receipt")


def idle(update):
    return update.get("sessionUpdate") == "state_update" and update.get("state") == "idle"


def mirror_report(update):
    if update.get("sessionUpdate") == "_cowboy/keeper_tasks":
        return update.get("report") or {}
    return {}


def wait_for_model_request_count(api, desired, timeout=20):
    deadline = time.monotonic() + timeout
    while len(api.requests) < desired:
        require(time.monotonic() < deadline, "expected autonomous Claude model request did not arrive")
        time.sleep(0.05)
    require(len(api.requests) == desired, "unexpected additional Claude model request")


def bound_adapter(launcher, runtime, target, environment):
    """Two native background mirrors and a Target-first ACP Stop."""
    api = ScriptedApi([
        tool("Bash", {"command": "printf a > phase2-a; sleep 90", "run_in_background": True}),
        tool("Bash", {"command": (
            "printf b > phase2-b; while [ ! -f phase2-release ]; do sleep 0.1; done; "
            "printf done > phase2-natural"
        ), "run_in_background": True}),
        [{"type": "text", "text": "Both fixture jobs started."}],
        [{"type": "text", "text": "Natural completion observed."}],
    ], native_titles=True)
    env = {**environment, "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{api.server_port}"}
    client = AcpV2(launcher, runtime, env)
    try:
        init, session = client.start(runtime)
        require(init.get("_meta", {}).get("cowboy.dev/keeperTasks") == {"v": 1},
                "packaged adapter withheld its keeper task controls")
        client.request("session/set_config_option", {
            "sessionId": session, "configId": "mode", "type": "id", "value": "bypassPermissions",
        })
        before = len(client.updates)
        client.prompt(session, "two-jobs", "Run the fixture commands in the background.")
        client.until(before, idle)
        report = mirror_report(client.until(before, lambda u: sum(
            task.get("can_cancel_terminal", False)
            for task in mirror_report(u).get("tasks", [])
        ) == 2))
        for name in ("phase2-a", "phase2-b"):
            require((target / name).is_file(), f"missing Target process marker {name}")
        (target / "claude-v2-reconnect-request").write_text("close after both tasks started")
        deadline = time.monotonic() + 35
        while not (target / "claude-v2-reconnect-resumed").is_file():
            require(time.monotonic() < deadline, "waiters did not reconnect to their keeper")
            time.sleep(0.05)
        ready = sorted(report["tasks"], key=lambda task: task["assignment_generation"])
        stop = {
            "owner": session,
            "id": ready[0]["task_id"],
            "generation": ready[0]["assignment_generation"],
        }
        primary_requests = len(api.requests)
        result = client.request("_cowboy/stopKeeperTask", stop)
        require(result == {}, "missing native TaskStop acknowledgement")
        client.until(before, lambda update: any(task["task_id"] == stop["id"] and
            task["status"] == "stopped" for task in mirror_report(update).get("tasks", [])))
        time.sleep(1.0)
        require(len(api.requests) == primary_requests,
                "owner cancellation started a Claude completion turn")
        before_natural = len(client.updates)
        (target / "phase2-release").write_text("release")
        wait_for_model_request_count(api, primary_requests + 1)
        client.until(before_natural, idle)
        require((target / "phase2-natural").read_text() == "done", "second Target job did not exit")
        require(len(api.requests) == primary_requests + 1 and api.failure is None,
                "natural completion did not yield exactly one model request")
        steer(client, api, session)
        post_edit_nonce(client, api, init, session, env, target)
        return ["v2_normal_turn", "v2_keeper_reconnect_preserves_both_assignments",
                "v2_target_first_stop_zero_completion_turns",
                "v2_natural_exit_one_autonomous_turn", "v2_sibling_remained_live",
                "v2_steering_during_foreground_turn", "v2_bound_post_edit_diagnostics"]
    except ProbeFailure:
        print("Recent v2 updates:", [entry.get("sessionUpdate") for entry in client.updates[-20:]])
        print("Fixture server:", api.failure, "requests:", len(api.requests))
        raise
    finally:
        client.close()
        api.close()


def steer(client, api, session):
    entered = threading.Event()
    release = threading.Event()

    def first(_requests):
        entered.set()
        require(release.wait(5), "fixture steering release did not arrive")
        return [{"type": "text", "text": "Initial answer."}]

    start = len(client.updates)
    api.steps.extend([first, [{"type": "text", "text": "Steering received."}]])
    client.prompt(session, "steered-turn", "Start the steerable fixture turn.")
    require(entered.wait(10), "Claude never started the steerable round")
    timer = threading.Timer(0.5, release.set)
    timer.start()
    try:
        response = client.request("_session/steering", {
            "sessionId": session,
            "prompt": [{"type": "text", "text": "fixture checkpoint instruction"}],
            "_meta": {"steering": {"idleBehavior": "promptRequired", "priority": "next"}},
        })
    finally:
        release.set()
        timer.cancel()
    require(response.get("outcome") == "injected", "Claude did not accept v2 steering")
    client.until(start, idle)
    require(any("fixture checkpoint instruction" in str(item) for item in api.requests),
            "the scoped steering instruction never reached the model fixture")


def post_edit_nonce(client, api, init, session, environment, target):
    require(init.get("_meta", {}).get("cowboy.dev/postEditDiagnostics"),
            "assembled adapter did not advertise post-edit diagnostics")
    nonce = "phase2-v2-post-edit-fixture"
    nonce_file = None
    edited = target / "phase2-diagnostic.txt"
    checked = target / "phase2-diagnostic-checked"
    diagnostic = "Phase 2 target diagnostic fixture"

    def after_edit(requests):
        nonlocal nonce_file
        for path in Path(environment["TMPDIR"]).glob("cowboy-claude-nonce-*/turn-nonce.json"):
            if json.loads(path.read_text()) == {"supported": True, "sessionId": session, "turnNonce": nonce}:
                nonce_file = path
                break
        require(nonce_file and (nonce_file.stat().st_mode & 0o777) == 0o600,
                "private post-edit nonce was gone before the write completed")
        require(edited.read_text() == "fixture\n", "post-edit fixture did not write on the target")
        require(nonce not in str(requests), "post-edit nonce reached the model fixture")
        deadline = time.monotonic() + 5
        while not checked.is_file():
            require(time.monotonic() < deadline, "diagnostics did not reach the bound worker for the edit")
            time.sleep(0.025)
        return [{"type": "text", "text": "Target edit complete."}]

    api.steps.extend([tool("Write", {"file_path": str(edited), "content": "fixture\n"}), after_edit])
    start = len(client.updates)
    client.prompt(session, "post-edit", "Write the fixture file.", nonce)
    client.until(start, idle)
    require(api.failure is None and nonce_file, "post-edit nonce fixture did not complete")
    deadline = time.monotonic() + 5
    while json.loads(nonce_file.read_text()).get("turnNonce") is not None:
        require(time.monotonic() < deadline, "post-edit nonce outlived the ACP turn")
        time.sleep(0.05)
    if diagnostic not in str(api.requests):
        api.steps.append([{"type": "text", "text": "Target diagnostic checkpoint complete."}])
        start = len(client.updates)
        client.prompt(session, "post-edit-checkpoint", "Continue after the fixture edit.")
        client.until(start, idle)
    require(diagnostic in str(api.requests) and nonce not in str(api.requests),
            "the scoped advisory diagnostic was not delivered through the native session")


def managed_adapter(launcher, runtime, environment):
    """Use the same read-only binding and round fixture through the ACP launcher."""
    api = ScriptedApi([
        tool("Bash", {"command": "touch managed-v2-forbidden; printf 'write=%s' $?"}),
        tool("StructuredOutput", {"verdict": "approve"}),
    ], native_titles=True)
    env = {**environment, "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{api.server_port}"}
    client = AcpV2(Path(launcher), runtime, env, "--cowboy-managed-profile=read-only-v1")
    try:
        init, session = client.start(runtime)
        require("steering" not in init.get("_meta", {}), "managed adapter advertised steering")
        reply = client.request("session/set_config_option", {
            "sessionId": session, "configId": "mode", "type": "id", "value": "bypassPermissions",
        }, expect_error=True)
        require(reply == -32602, "managed adapter accepted mode widening")
        before = len(client.updates)
        client.prompt(session, "managed-v2", "Review the snapshot.")
        outcome = client.until(before, idle)
        require(outcome.get("stopReason") == "end_turn", "managed v2 prompt did not finish")
        require(any("write=1" in str(value) for value in api.requests), "missing keeper read-only evidence")
        require(any('"verdict":"approve"' in str(update)
                    for update in client.updates[before:]), "missing structured v2 result")
        return ["v2_managed_mode_widening_refused", "v2_managed_target_is_read_only",
                "v2_managed_structured_output"]
    finally:
        client.close()
        api.close()
