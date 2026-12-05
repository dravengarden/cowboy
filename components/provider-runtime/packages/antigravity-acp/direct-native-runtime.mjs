// A colocated session uses the Machine's real cwd and agy's own tools.
// There is no keeper, execution connection, facade socket or remote projection.
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { AgyLog } from "./evidence.mjs";

export function nativeWorktree(cwd) {
  if (!isAbsolute(cwd) || realpathSync(cwd) !== cwd || !lstatSync(cwd).isDirectory()) {
    throw new Error("direct-native execution needs its canonical session worktree");
  }
  return cwd;
}

// The split profile's static denies for native file/command tools must not
// prevent the direct-native hook's owner permission flow. URL denials remain:
// we do not claim that a normal same-user worker has confined URL fetching.
export function nativeSettingsBytes(rawSettings) {
  const settings = JSON.parse(rawSettings.toString("utf8"));
  settings.permissions.deny = settings.permissions.deny.filter(
    (rule) => !["read_file(*)", "write_file(*)", "command(*)", "unsandboxed(*)"].includes(rule),
  );
  // Under the same-user native trust decision this is not a restricted
  // filesystem role; the live hook still gates native mutations.
  settings.allowNonWorkspaceAccess = true;
  return Buffer.from(
    `${JSON.stringify(settings, null, 2)}
`,
    "utf8",
  );
}

export function nativeRuntime({ cwd, home, agyPid }) {
  return {
    managed: false,
    urlFetchConfined: false,
    sessionCwd(requested) {
      if (requested !== cwd)
        throw new Error("direct-native session cwd differs from the bound worktree");
      return nativeWorktree(cwd);
    },
    agentCwd: (cwd) => cwd,
    attach() {},
    // The proxy's shared turn/permission lifecycle has no forwarded effects
    // to settle in this mode. These methods do not claim native processes
    // exited: the t4 unsynchronized worker pin is never released by the proxy.
    facade: {
      root: cwd,
      beginTurn() {},
      endTurn: async () => {},
      quiesce() {},
      settled: async () => true,
      hasOpenCommands: () => false,
    },
    evidence: new AgyLog(join(home, ".gemini", "antigravity-cli", "log"), agyPid),
  };
}
