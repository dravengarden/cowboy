import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { portableUsage, probe } from "./auth-probe.mjs";

async function fixture(t, token) {
  const home = await mkdtemp(join(tmpdir(), "agy-auth-probe-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const dir = join(home, ".gemini", "antigravity-cli");
  await mkdir(dir, { recursive: true });
  const file = join(dir, "antigravity-oauth-token");
  await writeFile(file, typeof token === "string" ? token : JSON.stringify(token), { mode: 0o600 });
  return { home, file };
}

test("an expired access token needs no remote probe and is left untouched", async (t) => {
  const { home, file } = await fixture(t, {
    token: {
      refresh_token: "synthetic-refresh",
      access_token: "synthetic-access",
      expiry: "2026-01-01T00:00:00Z",
    },
  });
  const before = await readFile(file);
  const inspect = () => assert.fail("expired access must not be inspected or renewed");
  assert.equal(await probe(home, { now: Date.parse("2026-12-05"), inspect }), true);
  assert.deepEqual(await readFile(file), before);
  assert.equal(
    (
      await portableUsage(home, "1.5.22", {
        now: Date.parse("2026-12-05"),
        quota: inspect,
        models: inspect,
      })
    ).error,
    "Authentication required",
  );
});

test("an unexpired access token is checked exactly once", async (t) => {
  const { home, file } = await fixture(t, {
    token: {
      refresh_token: "synthetic-refresh",
      access_token: "synthetic-access",
      expiry: "2099-01-01T00:00:00Z",
    },
  });
  const before = await readFile(file);
  let calls = 0;
  const inspect = async (token) => {
    assert.equal(token, "synthetic-access");
    calls++;
    return true;
  };
  assert.equal(await probe(home, { inspect }), true);
  assert.equal(calls, 1);
  assert.equal(await probe(home, { inspect: async () => false }), false);
  assert.deepEqual(await readFile(file), before);
});

test("malformed or missing refresh credential is refused without any request", async (t) => {
  for (const value of [
    "not-json",
    {},
    { token: [] },
    { token: { access_token: "synthetic" } },
    { token: { refresh_token: " " } },
    { token: { refresh_token: "synthetic", expiry: "invalid" } },
  ]) {
    const { home } = await fixture(t, value);
    assert.equal(
      await probe(home, { inspect: () => assert.fail("malformed token contacted vendor") }),
      false,
    );
  }
});

test("portable quota reads the projected access token without invoking a refresh", async (t) => {
  const { home, file } = await fixture(t, {
    token: {
      refresh_token: "synthetic-refresh",
      access_token: "synthetic-access",
      expiry: "2099-01-01T00:00:00Z",
    },
  });
  const before = await readFile(file);
  let reads = 0;
  const quota = async (access, client) => {
    assert.equal(access, "synthetic-access");
    assert.equal(client.userAgent, "antigravity/cli/1.5.22");
    reads++;
    return {
      groups: [
        { displayName: "Models", buckets: [{ displayName: "Weekly", remainingFraction: 0.5 }] },
      ],
    };
  };
  const report = await portableUsage(home, "1.5.22", { quota, models: async () => undefined });
  assert.equal(report.status, "SUCCESS");
  assert.equal(report.command.data.groups[0].buckets[0].remaining_fraction, 0.5);
  assert.equal(reads, 1);
  assert.deepEqual(await readFile(file), before);
});

test("the signed probe subprocess executes through a symlink and refuses unknown modes", async (t) => {
  const { home, file } = await fixture(t, {
    token: {
      refresh_token: "fixture-refresh",
      access_token: "fixture-access",
      expiry: "2000-01-01T00:00:00Z",
    },
  });
  const original = fileURLToPath(new URL("./auth-probe.mjs", import.meta.url));
  const link = join(home, "auth-probe-link.mjs");
  await symlink(original, link);
  const run = (path, ...args) => {
    const reply = spawnSync(process.execPath, [path, ...args], {
      env: { HOME: home },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(reply.error, undefined);
    assert.equal(reply.stderr, "");
    return reply;
  };
  const before = await readFile(file);
  for (const path of [original, link]) {
    assert.equal(run(path, "--cowboy-auth-probe").status, 0);
    for (const args of [
      [],
      ["--wrong"],
      ["--cowboy-auth-probe", "extra"],
      ["--cowboy-portable-usage"],
      ["--cowboy-portable-usage", "bad"],
    ]) {
      assert.equal(run(path, ...args).status, 1);
    }
    const usage = run(path, "--cowboy-portable-usage", "1.5.22");
    assert.equal(usage.status, 1);
    assert.equal(JSON.parse(usage.stdout).error, "Authentication required");
  }
  assert.deepEqual(await readFile(file), before);
  await writeFile(file, "{}");
  assert.equal(run(link, "--cowboy-auth-probe").status, 1);
  await rm(file);
  assert.equal(run(link, "--cowboy-auth-probe").status, 1);
});

test("HTTP authentication and throttling failures retain their closed meanings", async (t) => {
  const { home, file } = await fixture(t, {
    token: {
      refresh_token: "fixture-refresh",
      access_token: "fixture-access",
      expiry: "2099-01-01T00:00:00Z",
    },
  });
  const before = await readFile(file);
  for (const [status, error] of [
    [401, "Authentication required"],
    [403, "Authentication required"],
    [429, "Rate limited"],
  ]) {
    for (const failing of ["quota", "models"]) {
      const call = async (_token, { onStatus }) => {
        onStatus(status);
        return undefined;
      };
      const options = {
        quota: async () => ({ groups: [] }),
        models: async () => undefined,
        [failing]: call,
      };
      assert.deepEqual(await portableUsage(home, "1.5.22", options), { status: "ERROR", error });
    }
  }
  assert.deepEqual(await readFile(file), before);
});
