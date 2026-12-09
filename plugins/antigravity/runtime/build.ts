// Antigravity Agent Plugin runtime builder. Delegates immutable upstream and
// owned Node component assembly to the shared provider-runtime builder, then
// adds the plugin-private static musl `cowboy-agy-relay` binary and wraps
// `agy-proxy` with V8 `--optimize-for-size` and host-scoped jemalloc.
import { readdirSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
// Same allocator policy proven on OVH Node 24 adapters (plugins/claude-code/runtime/build.ts):
// preloaded for the proxy Node process only and never leaked to `agy`.
const JEMALLOC_CONF =
  "background_thread:true,narenas:1,dirty_decay_ms:1000,muzzy_decay_ms:0,thp:never";
const repository = resolve(root, "../../..");
const base = (process.argv.slice(2)[0] ?? "").replace(/\/+$/, "");
if (!base.startsWith("https://") || base.includes("latest")) {
  throw new Error("Immutable HTTPS base required");
}
const output = `${repository}/dist/plugins/antigravity/runtime`;
const matrixPath = `${output}/runtime-artifacts.json`;
await mkdir(join(repository, "dist"), { recursive: true });
const stage = await mkdtemp(join(repository, "dist", "antigravity-runtime-"));
const { env: environment } = await resolveBuildContext(repository, stage);
let complete = false;
try {
  await run(
    process.execPath,
    ["run", "components/provider-runtime/build.ts", "plugins/antigravity", base],
    repository,
  );
  const relayBuild = JSON.parse(
    await outputOf("nix", ["build", "--no-link", "--json", ".#cowboy-agy-relay-portable"]),
  );
  const relay = `${relayBuild[0].outputs.out}/bin/cowboy-agy-relay`;
  const matrix = JSON.parse(await readFile(matrixPath, "utf8"));
  await rm(matrixPath);
  for (const target of matrix) {
    const name = `${target.os}-${target.architecture}`;
    const runtimeStage = `${stage}/${name}`;
    const destination = `${runtimeStage}/provider_adapter-antigravity-proxy/content`;
    const archive = `${output}/${name}/agy-proxy.tar.gz`;
    await mkdir(destination, { recursive: true });
    await run("tar", ["-xzf", archive, "-C", destination]);
    const digests: Record<string, string> = {};
    const prefix =
      '#!/bin/sh\nset -eu\ncase "$0" in */*) cowboy_dir=${0%/*} ;; *) cowboy_dir=. ;; esac\n' +
      'cowboy_root=$(CDPATH= cd -- "$cowboy_dir/.." && pwd)\n' +
      'if [ -x "$cowboy_root/runtime/node" ]; then\n' +
      '  cowboy_node="$cowboy_root/runtime/node"\n' +
      'elif [ -x "$cowboy_root/../../acp_runtime-node/bin" ]; then\n' +
      '  cowboy_node="$cowboy_root/../../acp_runtime-node/bin"\n' +
      "else\n" +
      '  echo "Matrix Node.js runtime missing" >&2\n' +
      "  exit 127\n" +
      "fi\n" +
      'if [ -z "${LD_PRELOAD-}" ]; then\n' +
      "  for cowboy_jemalloc in /usr/lib/x86_64-linux-gnu/libjemalloc.so.2 /usr/lib/aarch64-linux-gnu/libjemalloc.so.2; do\n" +
      '    if [ -r "$cowboy_jemalloc" ]; then\n' +
      `      LD_PRELOAD=$cowboy_jemalloc MALLOC_CONF=${JEMALLOC_CONF} COWBOY_NODE_ALLOCATOR=jemalloc\n` +
      "      export LD_PRELOAD MALLOC_CONF COWBOY_NODE_ALLOCATOR\n" +
      "      break\n" +
      "    fi\n" +
      "  done\n" +
      "fi\n";
    await writeFile(
      `${destination}/bin/agy-proxy`,
      `${prefix}exec "$cowboy_node" --optimize-for-size "$cowboy_root/app/cowboy-launch.mjs" "$@"\n`,
      { mode: 0o755 },
    );
    await writeFile(
      `${destination}/bin/cowboy-configured-cli`,
      `${prefix}exec "$cowboy_node" --optimize-for-size "$cowboy_root/app/cowboy-launch.mjs" --cowboy-private-cli "$@"\n`,
      { mode: 0o755 },
    );
    if (name === "linux-x86_64") {
      await copyFile(relay, `${destination}/bin/cowboy-agy-relay`);
      await chmod(`${destination}/bin/cowboy-agy-relay`, 0o755);
      digests["cowboy-agy-relay"] = await sha256(relay);
      await run(`${destination}/bin/cowboy-agy-relay`, ["--version"]);
    }
    await writeFile(
      `${destination}/antigravity-execution.json`,
      `${JSON.stringify(
        {
          schema: "cowboy.antigravity-execution/v1",
          binaries: digests,
        },
        null,
        2,
      )}\n`,
    );
    const names = [...readdirSync(destination, { withFileTypes: true })]
      .map((entry) => entry.name)
      .sort();
    await run("tar", [
      "--sort=name",
      "--mtime=@0",
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "--format=gnu",
      "-cf",
      `${destination}.tar`,
      "-C",
      destination,
      ...names,
    ]);
    await run("gzip", ["-n", "-9", "-f", `${destination}.tar`]);
    await rename(`${destination}.tar.gz`, archive);
    const digest = await sha256(archive);
    const component = target.components.find(
      (item: { dependency: string }) => item.dependency === "cowboy-antigravity-acp",
    );
    if (!component) throw new Error("Antigravity proxy adapter component missing");
    component.artifact_digest = `sha256:${digest}`;
    component.artifact_url = `${base}/${digest}/agy-proxy.tar.gz`;
    if (name === "linux-x86_64") {
      const nodeBin = `${output}/${name}/node`;
      const nodeComponent = target.components.find(
        (item: { kind: string; slot: string }) =>
          item.kind === "acp_runtime" && item.slot === "node",
      );
      if (!nodeComponent) throw new Error("Antigravity split Node component missing");
      const probeSpec = `${stage}/probe-spec.json`;
      await writeFile(
        probeSpec,
        JSON.stringify({
          temporary: stage,
          items: [
            {
              requirement: {
                kind: "acp_runtime",
                slot: "node",
                dependency: nodeComponent.dependency,
                command: nodeComponent.command,
              },
              path: nodeBin,
              digest: nodeComponent.artifact_digest.replace(/^sha256:/, ""),
              format: "raw",
              probe: nodeComponent.probe.args,
            },
            {
              requirement: {
                kind: "provider_adapter",
                slot: component.slot,
                dependency: component.dependency,
                command: component.command,
              },
              path: archive,
              digest,
              format: "tar_gz",
              entrypoint: component.entrypoint,
              probe: component.probe.args,
            },
          ],
        }),
      );
      await run(
        process.execPath,
        ["components/provider-runtime/build-helpers.ts", "--probe", probeSpec],
        repository,
      );
    }
  }
  await writeFile(matrixPath, `${JSON.stringify(matrix, null, 2)}\n`);
  complete = true;
} finally {
  if (!complete) {
    await rm(matrixPath).catch((error) => {
      if (!((error as { code?: string }).code === "ENOENT")) throw error;
    });
  }
  await rm(stage, { recursive: true });
}

async function run(command: string, args: string[], cwd = repository) {
  const code = await Bun.spawn({
    cmd: [command, ...args],
    cwd,
    env: environment,
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  }).exited;
  if (code !== 0) throw new Error(`${command} failed (${code})`);
}

async function outputOf(command: string, args: string[]) {
  const child = Bun.spawn({
    cmd: [command, ...args],
    cwd: repository,
    env: environment,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error(`${command} failed`);
  return text;
}

async function sha256(path: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await readFile(path)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function resolveBuildContext(
  repo: string,
  stageDir: string,
): Promise<{ cacheRoot: string; env: Record<string, string>; npmCi: string[] }> {
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      "components/provider-runtime/cache.ts",
      "--resolve-env",
      repo,
      stageDir,
    ],
    cwd: repo,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error("Could not resolve provider runtime build cache");
  return JSON.parse(text);
}
