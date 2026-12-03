import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { dirname, join } from "node:path";

export const mirrorBridgePath = (nonceFile) =>
  nonceFile ? join(dirname(nonceFile), "keeper-tasks.json") : null;

async function post(file, path, body) {
  const bridge = JSON.parse(await readFile(file, "utf8"));
  if (typeof bridge.socketPath !== "string" || typeof bridge.token !== "string") {
    throw new Error("Target task bridge is unavailable");
  }
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: bridge.socketPath,
        path,
        method: "POST",
        headers: { authorization: `Bearer ${bridge.token}` },
      },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk) => {
          if (text.length + chunk.length > 262144) {
            req.destroy(new Error("Target task response is too large"));
          } else {
            text += chunk;
          }
        });
        res.on("end", () => {
          try {
            if (res.statusCode !== 200) throw new Error("Target task control was refused");
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error);
          }
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(16000, () => req.destroy(new Error("Target task control timed out")));
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

export function keeperMirrorHooks(nonceFile) {
  const file = mirrorBridgePath(nonceFile);
  if (!file) return {};
  return {
    observeKeeperTasks(owner, publish) {
      let closed = false;
      let timer;
      let fingerprint;
      const poll = async () => {
        const snapshot = await post(file, "/keeper-task-list", { id: owner }).catch(() => null);
        if (closed) return;
        const current = JSON.stringify(snapshot);
        if (current !== fingerprint) {
          fingerprint = current;
          publish(snapshot);
        }
        timer = setTimeout(poll, 2000).unref();
      };
      void poll();
      return () => {
        closed = true;
        clearTimeout(timer);
      };
    },

    async stopKeeperTask(target, stopNative) {
      const receipt = await post(file, "/keeper-task-stop", target);
      const nativeTaskId = receipt.nativeTaskId;
      if (typeof nativeTaskId !== "string" || !nativeTaskId) {
        throw new Error("Target termination is unconfirmed");
      }
      await stopNative(nativeTaskId);
      for (let attempt = 0; attempt < 3; attempt++) {
        const committed = await post(file, "/keeper-task-ack", { ...target, nativeTaskId }).catch(
          () => null,
        );
        if (committed?.acknowledged === true) return;
      }
      throw new Error("Native stop receipt is unconfirmed");
    },
  };
}
