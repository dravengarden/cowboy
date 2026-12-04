#!/usr/bin/env python3
"""Single local MCP tool that returns after the requested fixture delay."""
import json
from pathlib import Path
import sys
import time


def serve(delay, marker):
    for line in sys.stdin:
        request = json.loads(line)
        method = request["method"]
        if "id" not in request:
            continue
        if method == "initialize":
            result = {
                "protocolVersion": request["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "cache-spike", "version": "1"},
            }
        elif method == "tools/list":
            result = {"tools": [{"name": "wait", "description": "Wait in the test fixture",
                                 "inputSchema": {"type": "object", "properties": {}}}]}
        elif method == "tools/call":
            marker.write_text(str(time.monotonic()))
            time.sleep(delay)
            result = {"content": [{"type": "text", "text": "WAIT_FINISHED"}]}
        else:
            result = {}
        print(json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": result}), flush=True)


if __name__ == "__main__":
    serve(float(sys.argv[1]), Path(sys.argv[2]))
