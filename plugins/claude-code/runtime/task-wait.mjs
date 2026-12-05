// The runtime-local command behind a native background task that stands for
// a target command left running. Native owns the task: its registry, its
// completion notification (into a running turn, or a turn of its own when the
// session is idle) and TaskStop. This process only waits for the target
// command and ends with its exit status.
import { readFile } from "node:fs/promises";
import { request } from "node:http";
import { pathToFileURL } from "node:url";

function post(context, path, value) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: context.socketPath,
        path,
        method: "POST",
        headers: { authorization: `Bearer ${context.bridgeToken}` },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error("Task status unavailable"));
          return;
        }
        const chunks = [];
        res.on("data", (data) => chunks.push(data));
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch (error) {
            reject(error);
          }
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(35000, () => req.destroy(new Error("Task status timed out")));
    req.on("error", reject);
    req.end(JSON.stringify(value));
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Resolves with the exit status to report, or never for a stopped command:
// TaskStop also stops this task, and natively a stopped task sends nothing.
const forever = () => new Promise(() => setInterval(() => {}, 1 << 30));

export async function waitFor(id, { post: send, pause = sleep, hold = forever }) {
  let afterSeq = null;
  for (;;) {
    try {
      const reply = await send("/task-wait", { id, afterSeq });
      if (reply.stopped || reply.terminationCause === "owner_cancelled") return hold();
      if (reply.closed && !reply.gone && !reply.unavailable) {
        return Number.isSafeInteger(reply.exitCode) ? reply.exitCode : 1;
      }
      if (Number.isSafeInteger(reply.afterSeq)) {
        afterSeq = reply.afterSeq;
        continue;
      }
    } catch {
      // A reconnect provides no evidence about the status of the Target process.
    }
    await pause(1000);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await waitFor(process.argv[2], {
    post: async (path, value) => {
      const context = JSON.parse(await readFile(process.env.COWBOY_CLAUDE_CONTEXT, "utf8"));
      return post(context, path, value);
    },
  });
  process.exit(code);
}
