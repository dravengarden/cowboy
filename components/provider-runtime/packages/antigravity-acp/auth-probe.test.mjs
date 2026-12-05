import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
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
