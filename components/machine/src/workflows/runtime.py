"""Stage 4 Cowboy Target-hosted Python workflow runtime.

Loaded read-only from /tmp/cowboy-wf/inputs/runtime.py inside the confined
cowboy-wf-<id>.service unit. Implements native Antigravity run-workflow
primitives (top-level await, trailing repr, args, CONVERSATION_ID, STEP_INDEX,
WORKSPACES, log, phase, trajectory, agent single-shot & multi-turn, parallel
with fail-fast CancelRpc, pipeline, and confined call_tool).
"""

import ast
import asyncio
import contextvars
import fcntl
import hashlib
import json
import os
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time
import traceback
import uuid
import weakref

INPUTS_DIR = "/tmp/cowboy-wf/inputs"
BRIDGE_SOCKET = "/tmp/cowboy-wf/bridge/s"
MAX_RPC_FRAME_BYTES = 2 * 1024 * 1024
ERROR_SENTINEL = "__COWBOY_WF_ERROR__:"

_ACTIVE_RPC_SET = contextvars.ContextVar("_cowboy_active_rpcs", default=None)
_READ_DIGESTS = {}
_BRIDGE = None
_TRAJECTORY_DATA = []
_CURRENT_PHASE = None
_AGENT_HANDLES = []
_PENDING_CLOSES = []


class ToolError(Exception):
    """Error raised by call_tool or agent RPC failures."""

    def __init__(self, tool, message, denied=False):
        super().__init__(message)
        self.tool = tool
        self.message = message
        self.denied = bool(denied)


class Step(dict):
    """Frozen trajectory step dictionary supporting attribute access."""

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc


class _BridgeClient:
    """Async length-prefixed JSON RPC client over /tmp/cowboy-wf/bridge/s."""

    def __init__(self, socket_path, workflow_id, run_incarnation, rpc_token):
        self.socket_path = socket_path
        self.workflow_id = workflow_id
        self.run_incarnation = run_incarnation
        self.rpc_token = rpc_token
        self._reader = None
        self._writer = None
        self._reader_task = None
        self._connect_lock = asyncio.Lock()
        self._write_lock = asyncio.Lock()
        self._pending = {}
        self._closed = False

    async def _ensure_connected(self, deadline=None):
        if self._writer is not None and not self._writer.is_closing():
            return
        async with self._connect_lock:
            if self._writer is not None and not self._writer.is_closing():
                return
            last_err = None
            attempt = 0
            effective_deadline = (
                deadline if deadline is not None else time.monotonic() + 25.0
            )
            while True:
                try:
                    reader, writer = await asyncio.open_unix_connection(
                        self.socket_path, limit=MAX_RPC_FRAME_BYTES + 4096
                    )
                    auth = {
                        "type": "auth",
                        "workflow_id": self.workflow_id,
                        "run_incarnation": self.run_incarnation,
                        "rpc_token": self.rpc_token,
                    }
                    await self._write_frame_raw(writer, auth)
                    ack = await self._read_frame_raw(reader)
                    if not isinstance(ack, dict) or not ack.get("ok"):
                        writer.close()
                        raise PermissionError(
                            f"workflow bridge auth failed: {ack!r}"
                        )
                    self._reader = reader
                    self._writer = writer
                    self._reader_task = asyncio.create_task(self._read_loop(reader))
                    return
                except PermissionError:
                    raise
                except Exception as exc:
                    last_err = exc
                    remaining = effective_deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    delay = min(0.25 * (attempt + 1), 1.5)
                    await asyncio.sleep(min(delay, remaining))
                    attempt += 1
            raise ConnectionError(f"failed to connect workflow bridge: {last_err}")

    async def _write_frame_raw(self, writer, obj):
        payload = json.dumps(obj, separators=(",", ":")).encode("utf-8")
        if len(payload) > MAX_RPC_FRAME_BYTES:
            raise ValueError("workflow RPC frame exceeds 2 MiB limit")
        writer.write(struct.pack(">I", len(payload)) + payload)
        await writer.drain()

    async def _read_frame_raw(self, reader):
        header = await reader.readexactly(4)
        (length,) = struct.unpack(">I", header)
        if length == 0 or length > MAX_RPC_FRAME_BYTES:
            raise RuntimeError(f"invalid bridge frame length: {length}")
        body = await reader.readexactly(length)
        return json.loads(body.decode("utf-8"))

    async def _read_loop(self, reader):
        try:
            while True:
                msg = await self._read_frame_raw(reader)
                if not isinstance(msg, dict):
                    continue
                if msg.get("type") == "reply":
                    rpc_id = msg.get("rpc_id")
                    fut = self._pending.pop(rpc_id, None)
                    if fut is not None and not fut.done():
                        fut.set_result(msg.get("response"))
        except Exception as exc:
            self._writer = None
            for rpc_id, fut in list(self._pending.items()):
                if not fut.done():
                    fut.set_exception(ConnectionError(f"bridge disconnected: {exc}"))
            self._pending.clear()

    async def call(self, request, rpc_id=None, track_cancel=True):
        rpc_id = rpc_id or f"rpc-{uuid.uuid4().hex[:16]}"
        loop = asyncio.get_running_loop()
        active_set = _ACTIVE_RPC_SET.get()
        if track_cancel and active_set is not None:
            active_set.add(rpc_id)
        try:
            # Retry controller_disconnected and transient local bridge reconnects
            # idempotently under the same rpc_id for up to 180 s (matching the
            # workflow heartbeat lease and routine Controller deploy restarts).
            retry_deadline = time.monotonic() + 180.0
            attempt = 0
            while True:
                try:
                    await self._ensure_connected(deadline=retry_deadline)
                    fut = loop.create_future()
                    self._pending[rpc_id] = fut
                    frame = {
                        "type": "rpc",
                        "rpc_id": rpc_id,
                        "request": request,
                    }
                    async with self._write_lock:
                        await self._write_frame_raw(self._writer, frame)
                    resp = await fut
                    if (
                        isinstance(resp, dict)
                        and resp.get("kind") == "error"
                        and resp.get("code") == "controller_disconnected"
                        and time.monotonic() < retry_deadline
                    ):
                        delay = min(0.5 * (2 ** min(attempt, 4)), 5.0)
                        remaining = retry_deadline - time.monotonic()
                        if remaining > 0:
                            await asyncio.sleep(min(delay, remaining))
                            attempt += 1
                            continue
                    return resp
                except ConnectionError:
                    self._pending.pop(rpc_id, None)
                    remaining = retry_deadline - time.monotonic()
                    if remaining <= 0:
                        raise
                    delay = min(0.5 * (2 ** min(attempt, 4)), 5.0)
                    await asyncio.sleep(min(delay, remaining))
                    attempt += 1
        finally:
            if track_cancel and active_set is not None:
                active_set.discard(rpc_id)

    async def cancel_rpc(self, target_rpc_id):
        try:
            await self.call(
                {"op": "cancel_rpc", "target_rpc_id": target_rpc_id},
                track_cancel=False,
            )
        except Exception:
            pass

    async def close(self):
        self._closed = True
        if self._reader_task is not None:
            self._reader_task.cancel()
        if self._writer is not None:
            try:
                self._writer.close()
                await self._writer.wait_closed()
            except Exception:
                pass


def _unwrap_rpc(resp, tool_name):
    if not isinstance(resp, dict):
        raise ToolError(tool_name, f"invalid bridge response: {resp!r}")
    kind = resp.get("kind")
    if kind == "error":
        raise ToolError(
            tool_name,
            resp.get("message", "workflow RPC failed"),
            denied=bool(resp.get("denied", False)),
        )
    return resp


async def log(*items):
    message = " ".join(str(x) for x in items)
    resp = await _BRIDGE.call({"op": "log", "body": message, "phase_name": _CURRENT_PHASE})
    _unwrap_rpc(resp, "log")


async def phase(name):
    if not isinstance(name, str) or not name.strip():
        raise ValueError("phase name must be a non-empty string")
    global _CURRENT_PHASE
    _CURRENT_PHASE = name.strip()
    resp = await _BRIDGE.call({"op": "phase", "name": _CURRENT_PHASE})
    _unwrap_rpc(resp, "phase")


async def trajectory(last=None, types=None, tools=None, min_index=None, max_index=None):
    req = {
        "op": "trajectory",
        "last": int(last) if last is not None else None,
        "types": list(types) if types is not None else None,
        "tools": list(tools) if tools is not None else None,
        "min_index": int(min_index) if min_index is not None else None,
        "max_index": int(max_index) if max_index is not None else None,
    }
    resp = _unwrap_rpc(await _BRIDGE.call(req), "trajectory")
    return [Step(dict(s)) for s in resp.get("steps", [])]


def _schedule_agent_close(agent_id, create_rpc_id=None):
    if not agent_id and not create_rpc_id:
        return
    try:
        loop = asyncio.get_running_loop()
        task = loop.create_task(
            _BRIDGE.call(
                {
                    "op": "agent_close",
                    "agent_id": agent_id or "",
                    "create_rpc_id": create_rpc_id,
                },
                track_cancel=False,
            )
        )
        _PENDING_CLOSES.append(task)
    except RuntimeError:
        pass


class AgentHandle:
    """Multi-turn workflow child agent handle."""

    def __init__(self, *, standing_prompt=None, schema=None, role=None, type_name="self", workspace="inherit", model=None):
        self._standing_prompt = standing_prompt
        self._default_schema = schema
        self._role = role
        self._type_name = type_name
        self._workspace = workspace
        self._model = model
        self._create_rpc_id = f"rpc-create-{uuid.uuid4().hex[:12]}"
        self._attempted_turn = False
        self.agent_id = None
        self.branch_name = None
        self.head_commit = None
        self._closed = False
        self._finalizer = None

    async def __call__(self, prompt, *, schema=None):
        if self._closed:
            raise RuntimeError("AgentHandle is already closed")
        self._attempted_turn = True
        if self._finalizer is None:
            self._finalizer = weakref.finalize(
                self, _schedule_agent_close, None, self._create_rpc_id
            )
        use_schema = schema if schema is not None else self._default_schema
        req = {
            "op": "agent_turn",
            "agent_id": self.agent_id,
            "create_rpc_id": self._create_rpc_id,
            "standing_prompt": self._standing_prompt,
            "prompt": str(prompt),
            "schema": use_schema if use_schema is not None else None,
            "role": self._role,
            "type_name": self._type_name,
            "workspace": self._workspace,
            "model": self._model,
            "phase_name": _CURRENT_PHASE,
        }
        resp = _unwrap_rpc(await _BRIDGE.call(req), "agent")
        if self.agent_id is None and resp.get("agent_id"):
            self.agent_id = resp.get("agent_id")
            if self._finalizer is not None:
                self._finalizer.detach()
            self._finalizer = weakref.finalize(
                self, _schedule_agent_close, self.agent_id, self._create_rpc_id
            )
        self.branch_name = resp.get("branch_name") or self.branch_name
        self.head_commit = resp.get("head_commit") or self.head_commit
        return resp.get("result")

    async def close(self):
        if self._closed:
            return
        self._closed = True
        if self._finalizer is not None:
            self._finalizer.detach()
        if self.agent_id or self._attempted_turn:
            await _BRIDGE.call(
                {
                    "op": "agent_close",
                    "agent_id": self.agent_id or "",
                    "create_rpc_id": self._create_rpc_id,
                },
                track_cancel=False,
            )


class _LazySingleShotAgent:
    """Lazy awaitable returned by agent(prompt, ...)."""

    def __init__(self, *, prompt, schema, role, type_name, workspace, model):
        self._req = {
            "op": "agent_run",
            "prompt": str(prompt),
            "schema": schema if schema is not None else None,
            "role": role,
            "type_name": type_name,
            "workspace": workspace,
            "model": model,
            "phase_name": None,
        }

    async def _run(self):
        req = dict(self._req)
        req["phase_name"] = _CURRENT_PHASE
        resp = _unwrap_rpc(await _BRIDGE.call(req), "agent")
        if resp.get("branch_name") or resp.get("head_commit"):
            return {
                "result": resp.get("result"),
                "agent_id": resp.get("agent_id"),
                "branch_name": resp.get("branch_name"),
                "head_commit": resp.get("head_commit"),
            }
        return resp.get("result")

    def __await__(self):
        return self._run().__await__()


def agent(prompt=None, *, schema=None, role=None, type_name="self", workspace="inherit", model=None):
    if prompt is None:
        handle = AgentHandle(
            schema=schema,
            role=role,
            type_name=type_name,
            workspace=workspace,
            model=model,
        )
        _AGENT_HANDLES.append(weakref.ref(handle))
        return handle
    return _LazySingleShotAgent(
        prompt=prompt,
        schema=schema,
        role=role,
        type_name=type_name,
        workspace=workspace,
        model=model,
    )


async def parallel(items, fn):
    items_list = list(items)
    if not items_list:
        return []
    rpc_sets = [set() for _ in items_list]

    async def _run_one(idx, item):
        token = _ACTIVE_RPC_SET.set(rpc_sets[idx])
        try:
            res = fn(item)
            if asyncio.iscoroutine(res) or hasattr(res, "__await__"):
                return await res
            return res
        finally:
            _ACTIVE_RPC_SET.reset(token)

    tasks = [asyncio.create_task(_run_one(i, item)) for i, item in enumerate(items_list)]
    pending = set(tasks)
    first_exc = None
    while pending:
        done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if not t.cancelled():
                exc = t.exception()
                if exc is not None and first_exc is None:
                    first_exc = exc
        if first_exc is not None:
            for p in pending:
                p.cancel()
            to_cancel = []
            for s in rpc_sets:
                to_cancel.extend(list(s))
            if to_cancel:
                await asyncio.gather(
                    *(_BRIDGE.cancel_rpc(rid) for rid in to_cancel),
                    return_exceptions=True,
                )
            await asyncio.gather(*pending, return_exceptions=True)
            raise first_exc
    return [t.result() for t in tasks]


async def pipeline(items, fn):
    results = []
    for item in items:
        res = fn(item)
        if asyncio.iscoroutine(res) or hasattr(res, "__await__"):
            res = await res
        results.append(res)
    return results


def _resolve_workspace_path(path_arg):
    if not isinstance(path_arg, str) or not path_arg:
        raise ToolError("call_tool", "path must be a non-empty string")
    if os.path.isabs(path_arg):
        return os.path.realpath(path_arg)
    return os.path.realpath(os.path.join(os.getcwd(), path_arg))


def _sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def _tool_read_file(path, start_line=None, end_line=None):
    real = _resolve_workspace_path(path)
    try:
        with open(real, "rb") as f:
            raw = f.read()
    except OSError as exc:
        raise ToolError("ReadFile", str(exc)) from exc
    _READ_DIGESTS[real] = _sha256_bytes(raw)
    text = raw.decode("utf-8", errors="replace")
    lines = text.splitlines()
    s = max(1, int(start_line)) if start_line is not None else 1
    e = min(len(lines), int(end_line)) if end_line is not None else len(lines)
    if s > len(lines):
        return ""
    return "\n".join(f"{i}\t{lines[i - 1]}" for i in range(s, e + 1))


def _tool_list_directory(path="."):
    real = _resolve_workspace_path(path)
    try:
        entries = sorted(os.listdir(real))[:2000]
    except OSError as exc:
        raise ToolError("ListDirectory", str(exc)) from exc
    out = []
    for name in entries:
        full = os.path.join(real, name)
        out.append(f"{name}/" if os.path.isdir(full) else name)
    return "\n".join(out)


def _tool_search_files(pattern=None, path=".", glob=None, ignore_case=False):
    real = _resolve_workspace_path(path)
    rg = shutil.which("rg")
    if rg:
        cmd = [rg, "--color=never"]
        if pattern is None:
            cmd.append("--files")
            if glob:
                cmd.extend(["--glob", str(glob)])
            cmd.append(real)
        else:
            cmd.extend(["--line-number", "--no-heading", "--with-filename"])
            if ignore_case:
                cmd.append("--ignore-case")
            if glob:
                cmd.extend(["--glob", str(glob)])
            cmd.extend(["-e", str(pattern), "--", real])
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if proc.returncode in (0, 1):
            lines = proc.stdout.splitlines()[:500]
            return "\n".join(lines)
        raise ToolError("SearchFiles", proc.stderr.strip() or f"rg exited {proc.returncode}")
    # Pure Python fallback when rg is unavailable
    flags = re.IGNORECASE if ignore_case else 0
    rx = re.compile(str(pattern), flags) if pattern is not None else None
    matches = []
    for root_dir, _, files in os.walk(real):
        for fname in sorted(files):
            full = os.path.join(root_dir, fname)
            if rx is None:
                matches.append(full)
            else:
                try:
                    with open(full, "r", encoding="utf-8", errors="replace") as f:
                        for lineno, line in enumerate(f, 1):
                            if rx.search(line):
                                matches.append(f"{full}:{lineno}:{line.rstrip()}")
                                if len(matches) >= 500:
                                    return "\n".join(matches)
                except OSError:
                    continue
            if len(matches) >= 500:
                return "\n".join(matches)
    return "\n".join(matches)


def _atomic_locked_write(real_path, transform_fn, tool_name, expected_digest=None):
    parent = os.path.dirname(real_path) or "."
    os.makedirs(parent, exist_ok=True)
    # Place the advisory lock in the target file's parent directory (NOT private /tmp)
    # so concurrent workflows operating on the same workspace path share one lock.
    lock_path = os.path.join(
        parent,
        f".cowboy-wf-lock-{hashlib.sha256(os.path.basename(real_path).encode('utf-8')).hexdigest()[:16]}.lock",
    )
    with open(lock_path, "a+") as lock_f:
        fcntl.flock(lock_f.fileno(), fcntl.LOCK_EX)
        existing_mode = None
        current_bytes = None
        if os.path.exists(real_path):
            st = os.stat(real_path)
            existing_mode = st.st_mode & 0o7777
            with open(real_path, "rb") as f:
                current_bytes = f.read()
            cur_digest = _sha256_bytes(current_bytes)
            if expected_digest is None:
                raise ToolError(
                    tool_name,
                    f"file {real_path} exists and must be read with ReadFile before writing",
                )
            if cur_digest != expected_digest:
                raise ToolError(
                    tool_name,
                    f"concurrent modification conflict on {real_path}: file changed since ReadFile",
                )
        new_bytes, summary = transform_fn(current_bytes)
        fd, tmp_path = tempfile.mkstemp(prefix=".cowboy-wf-tmp-", dir=parent)
        try:
            with os.fdopen(fd, "wb") as tf:
                tf.write(new_bytes)
                tf.flush()
                os.fsync(tf.fileno())
            if existing_mode is not None:
                os.chmod(tmp_path, existing_mode)
            os.replace(tmp_path, real_path)
        except Exception:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
    _READ_DIGESTS[real_path] = _sha256_bytes(new_bytes)
    return summary


def _tool_write_file(path, content):
    real = _resolve_workspace_path(path)
    expected = _READ_DIGESTS.get(real)
    data = str(content).encode("utf-8")
    return _atomic_locked_write(
        real,
        lambda _cur: (data, f"Wrote {len(data)} bytes to {real}"),
        "WriteFile",
        expected_digest=expected,
    )


def _tool_edit_file(path, old_string, new_string, replace_all=False):
    real = _resolve_workspace_path(path)
    expected = _READ_DIGESTS.get(real)
    if expected is None:
        raise ToolError(
            "EditFile",
            f"file {real} must be read with ReadFile before editing",
        )

    def _apply_edit(current_bytes):
        if current_bytes is None:
            raise ToolError("EditFile", f"file {real} does not exist")
        text = current_bytes.decode("utf-8")
        count = text.count(old_string)
        if count == 0:
            raise ToolError("EditFile", "old_string not found in file")
        if count > 1 and not replace_all:
            raise ToolError(
                "EditFile",
                f"old_string matched {count} times; pass replace_all=True or disambiguate",
            )
        updated = (
            text.replace(old_string, new_string)
            if replace_all
            else text.replace(old_string, new_string, 1)
        )
        return updated.encode("utf-8"), f"Updated {real} ({count if replace_all else 1} replacement(s))"

    return _atomic_locked_write(real, _apply_edit, "EditFile", expected_digest=expected)


async def _terminate_process_group(proc):
    if proc.returncode is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    except OSError:
        try:
            proc.terminate()
        except ProcessLookupError:
            return
    try:
        await asyncio.wait_for(proc.wait(), timeout=2.0)
        return
    except asyncio.TimeoutError:
        pass
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    except OSError:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
    if proc.stdout is not None:
        try:
            proc.stdout.feed_eof()
        except Exception:
            pass
    try:
        await asyncio.wait_for(proc.wait(), timeout=2.0)
    except asyncio.TimeoutError:
        pass


async def _tool_run_command(command, timeout_seconds=120):
    timeout = max(1, min(int(timeout_seconds), 600))
    proc = await asyncio.create_subprocess_shell(
        str(command),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
        start_new_session=True,
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError as exc:
        await _terminate_process_group(proc)
        raise ToolError("RunCommand", f"command timed out after {timeout}s") from exc
    except asyncio.CancelledError:
        await _terminate_process_group(proc)
        raise
    text = out.decode("utf-8", errors="replace")
    if proc.returncode != 0:
        raise ToolError("RunCommand", f"exit {proc.returncode}: {text[-4000:]}")
    return text


async def call_tool(name, **kwargs):
    if name in ("ReadFile", "read_file"):
        return _tool_read_file(
            kwargs.get("path") or kwargs.get("Path"),
            start_line=kwargs.get("start_line") or kwargs.get("StartLine"),
            end_line=kwargs.get("end_line") or kwargs.get("EndLine"),
        )
    if name in ("ListDirectory", "list_directory"):
        return _tool_list_directory(kwargs.get("path") or kwargs.get("Path") or ".")
    if name in ("SearchFiles", "search_files"):
        return _tool_search_files(
            pattern=kwargs.get("pattern"),
            path=kwargs.get("path") or ".",
            glob=kwargs.get("glob"),
            ignore_case=bool(kwargs.get("ignore_case", False)),
        )
    if name in ("WriteFile", "write_file"):
        return _tool_write_file(
            kwargs.get("path") or kwargs.get("Path"),
            kwargs.get("content") if "content" in kwargs else kwargs.get("Content", ""),
        )
    if name in ("EditFile", "edit_file"):
        return _tool_edit_file(
            kwargs.get("path") or kwargs.get("Path"),
            kwargs.get("old_string") if "old_string" in kwargs else kwargs.get("Target", ""),
            kwargs.get("new_string") if "new_string" in kwargs else kwargs.get("Replacement", ""),
            replace_all=bool(kwargs.get("replace_all", False)),
        )
    if name in ("RunCommand", "run_command"):
        return await _tool_run_command(
            kwargs.get("command") or kwargs.get("CommandLine"),
            timeout_seconds=kwargs.get("timeout_seconds", 120),
        )
    if name == "cowboy_read":
        code = kwargs.get("code") or ""
        resp = _unwrap_rpc(
            await _BRIDGE.call({"op": "cowboy_read", "code": str(code)}),
            "cowboy_read",
        )
        return resp.get("output")
    raise ToolError(
        str(name),
        f"tool {name!r} is not permitted in Target-hosted workflow scripts",
        denied=True,
    )


MAX_SCRIPT_PATH_FILE_BYTES = 512 * 1024


def _load_workflow_script(meta):
    mode = meta.get("script_source_mode")
    if mode == "path":
        raw_path = meta.get("script_path")
        if not isinstance(raw_path, str) or not raw_path.strip() or "\x00" in raw_path:
            raise ValueError("script_path is invalid")
        candidate = raw_path if os.path.isabs(raw_path) else os.path.join(os.getcwd(), raw_path)
        real = os.path.realpath(candidate)
        allowed_roots = []
        for ws in meta.get("workspaces") or []:
            if isinstance(ws, str) and ws:
                allowed_roots.append(os.path.realpath(ws))
        ws_root = meta.get("workspace_root")
        if isinstance(ws_root, str) and ws_root:
            allowed_roots.append(os.path.realpath(ws_root))
        if not allowed_roots:
            allowed_roots.append(os.path.realpath(os.getcwd()))
        if not any(os.path.commonpath([real, root]) == root for root in allowed_roots):
            raise PermissionError(
                f"script_path {raw_path!r} resolves outside authorized workspace"
            )
        if not os.path.isfile(real):
            raise FileNotFoundError(f"script_path {raw_path!r} is not a regular file")
        with open(real, "rb") as f:
            raw_bytes = f.read(MAX_SCRIPT_PATH_FILE_BYTES + 1)
        if len(raw_bytes) > MAX_SCRIPT_PATH_FILE_BYTES:
            raise ValueError("script_path exceeds 512 KiB limit")
        return raw_bytes.decode("utf-8")
    with open(os.path.join(INPUTS_DIR, "script.py"), "r", encoding="utf-8") as f:
        return f.read()


def _compile_workflow_script(source, filename="<workflow>"):
    tree = ast.parse(source, filename=filename, mode="exec")
    body = list(tree.body)
    if body and isinstance(body[-1], ast.Expr):
        last_expr = body.pop()
        ret_node = ast.Return(value=last_expr.value)
        ast.copy_location(ret_node, last_expr)
        body.append(ret_node)
    elif not body:
        body.append(ast.Pass())

    fn_def = ast.AsyncFunctionDef(
        name="__cowboy_workflow_main__",
        args=ast.arguments(
            posonlyargs=[],
            args=[],
            vararg=None,
            kwonlyargs=[],
            kw_defaults=[],
            kwarg=None,
            defaults=[],
        ),
        body=body,
        decorator_list=[],
        returns=None,
        type_comment=None,
    )
    fn_def.lineno = 1
    fn_def.col_offset = 0
    module = ast.Module(body=[fn_def], type_ignores=[])
    ast.fix_missing_locations(module)
    return compile(module, filename, "exec")


def _extract_error_line(exc, filename="<workflow>"):
    if isinstance(exc, SyntaxError) and exc.filename == filename and exc.lineno:
        return int(exc.lineno)
    tb = exc.__traceback__
    found = None
    while tb is not None:
        if tb.tb_frame.f_code.co_filename == filename:
            found = int(tb.tb_lineno)
        tb = tb.tb_next
    return found


async def _run():
    global _BRIDGE, _TRAJECTORY_DATA

    with open(os.path.join(INPUTS_DIR, "meta.json"), "r", encoding="utf-8") as f:
        meta = json.load(f)

    _TRAJECTORY_DATA = list(meta.get("trajectory", []))
    _BRIDGE = _BridgeClient(
        BRIDGE_SOCKET,
        meta["workflow_id"],
        meta["run_incarnation"],
        meta["rpc_token"],
    )

    script_globals = {
        "__name__": "__main__",
        "__file__": meta.get("script_path") or "<workflow>",
        "args": meta.get("args", {}),
        "CONVERSATION_ID": meta.get("conversation_id", ""),
        "STEP_INDEX": int(meta.get("step_index", 0)),
        "WORKSPACES": tuple(meta.get("workspaces", [os.getcwd()])),
        "Step": Step,
        "ToolError": ToolError,
        "log": log,
        "phase": phase,
        "trajectory": trajectory,
        "agent": agent,
        "parallel": parallel,
        "pipeline": pipeline,
        "call_tool": call_tool,
    }

    exit_code = 0
    try:
        script_source = _load_workflow_script(meta)
        code = _compile_workflow_script(script_source, filename="<workflow>")
        exec(code, script_globals)
        result = await script_globals["__cowboy_workflow_main__"]()
        if result is not None:
            print(repr(result))
    except BaseException as exc:
        if isinstance(exc, SystemExit):
            exit_code = exc.code if isinstance(exc.code, int) else 1
        else:
            exit_code = 1
            err_line = _extract_error_line(exc, filename="<workflow>")
            err_msg = f"{type(exc).__name__}: {exc}"
            traceback.print_exc(file=sys.stderr)
            sentinel = json.dumps(
                {"error_line": err_line, "error_message": err_msg[:4096]},
                separators=(",", ":"),
            )
            sys.stderr.write(f"\n{ERROR_SENTINEL}{sentinel}\n")
            sys.stderr.flush()
    finally:
        for ref in _AGENT_HANDLES:
            h = ref()
            if h is not None and not h._closed and (h.agent_id or h._attempted_turn):
                try:
                    await h.close()
                except Exception:
                    pass
        if _PENDING_CLOSES:
            await asyncio.gather(*_PENDING_CLOSES, return_exceptions=True)
        await _BRIDGE.close()

    return exit_code


if __name__ == "__main__":
    sys.exit(asyncio.run(_run()))
