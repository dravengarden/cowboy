import { test } from "bun:test";
import { assertEquals, assertThrows } from "./test-assert.ts";
import {
  type ComponentRelease,
  dependencyClosure,
  validatePluginComponentClosure,
  validateReleaseHistory,
} from "./plugin-component-closure.ts";
import { resolvePackagePins } from "./check-plugin-components.ts";
import {
  mergedComponentRegistrySource,
  readComponentRegistrySources,
} from "./component-registry.ts";

const digest = (digit: string) => `sha256:${digit.repeat(64)}`;
function history(): ComponentRelease[] {
  const components = ["sdk", "provider", "store", "sync", "idb", "zed"].map((id) => ({
    id: `cowboy.${id}`,
    version: "1.0.0",
    publisher: "cowboy",
    sources: [`components/${id}`],
    digest: digest("0"),
    package: {
      kind: "npm" as const,
      name: `@cowboy/${id}`,
      manifest: `components/${id}/package.json`,
    },
  }));
  const legacy: ComponentRelease = {
    version: "1.0.0",
    components,
    plugins: { codex: "1.0.0", zed: "1.0.0" },
  };
  const baseline: ComponentRelease = {
    ...structuredClone(legacy),
    version: "1.1.0",
    closure: {
      component_dependencies: {
        "cowboy.sdk": ["cowboy.provider"],
        "cowboy.provider": [],
        "cowboy.store": [],
        "cowboy.sync": ["cowboy.store"],
        "cowboy.idb": ["cowboy.sync"],
        "cowboy.zed": [],
      },
      plugins: {
        codex: {
          component_release: "1.0.0",
          components: [{ id: "cowboy.sdk", version: "1.0.0" }],
          source_digest: digest("1"),
        },
        zed: {
          component_release: "1.0.0",
          components: [{ id: "cowboy.zed", version: "1.0.0" }],
          source_digest: digest("2"),
        },
      },
    },
  };
  return [legacy, baseline];
}
function append(releases: ComponentRelease[]): ComponentRelease {
  const next = structuredClone(releases.at(-1)!);
  next.version = "1.2.0";
  releases.push(next);
  return next;
}
function bump(release: ComponentRelease, id: string): void {
  const component = release.components.find((component) => component.id === `cowboy.${id}`)!;
  component.version = "2.0.0";
  component.digest = digest("3");
}

test("new Plugins require an explicit additive migration without rebinding old releases", () => {
  const releases = history();
  const next = append(releases);
  next.plugins.github = "0.1.0";
  next.closure!.plugins.github = {
    component_release: next.version,
    components: [{ id: "cowboy.sdk", version: "1.0.0" }],
    source_digest: digest("8"),
  };
  assertThrows(() => validateReleaseHistory(releases));
  next.plugin_additions = ["github"];
  validateReleaseHistory(releases);
  for (const additions of [[], ["github", "github"], ["github", "zed"], ["missing"]]) {
    const changed = structuredClone(releases);
    changed.at(-1)!.plugin_additions = additions;
    assertThrows(() => validateReleaseHistory(changed));
  }
  delete next.plugins.zed;
  assertThrows(() => validateReleaseHistory(releases));
});

test("retired Plugins require an explicit removal and never return", () => {
  const releases = history();
  const next = append(releases);
  delete next.plugins.zed;
  delete next.closure!.plugins.zed;
  assertThrows(() => validateReleaseHistory(releases));
  next.plugin_removals = ["zed"];
  validateReleaseHistory(releases);
  for (const removals of [[], ["zed", "zed"], ["zed", "codex"], ["missing"]]) {
    const changed = structuredClone(releases);
    changed.at(-1)!.plugin_removals = removals;
    assertThrows(() => validateReleaseHistory(changed));
  }
  const legacy = structuredClone(releases);
  legacy[1]!.plugin_removals = ["zed"];
  assertThrows(() => validateReleaseHistory(legacy));

  // A retired identity cannot be reintroduced by a later addition.
  const later = structuredClone(next);
  later.version = "1.3.0";
  delete later.plugin_removals;
  later.plugins.zed = "2.0.0";
  later.closure!.plugins.zed = {
    component_release: later.version,
    components: [{ id: "cowboy.zed", version: "1.0.0" }],
    source_digest: digest("9"),
  };
  later.plugin_additions = ["zed"];
  releases.push(later);
  assertThrows(() => validateReleaseHistory(releases), Error, "reuses the identity zed");
});

test("schema-2 release history is unchanged by the schema-3 migration", async () => {
  const registry = JSON.parse(mergedComponentRegistrySource(readComponentRegistrySources())) as {
    releases: ComponentRelease[];
  };
  const historical = registry.releases.filter((release) => release.closure === undefined);
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(historical))),
  );
  // Anchored to the complete release history in 6df56fef, not the active entry.
  assertEquals(
    [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
    "8f44e9e095f32966cb5629a36bd44096bf7a76a1c8e97eeef241e7e9b38e1fb3",
  );
});

test("the merged phase-2 history retains both immutable parents and advances both tips", () => {
  const registry = JSON.parse(mergedComponentRegistrySource(readComponentRegistrySources())) as {
    releases: ComponentRelease[];
  };
  const releases = registry.releases;
  validateReleaseHistory(releases);

  const altered = structuredClone(releases);
  altered.find((release) => release.version === "3.186.0")!.plugins.codex = "3.6.68";
  assertThrows(
    () => validateReleaseHistory(altered),
    Error,
    "immutable parallel release history changed",
  );
  assertThrows(
    () => validateReleaseHistory(releases.filter((release) => release.version !== "3.184.0")),
    Error,
    "parallel release history must retain both branches",
  );

  // The active merge cannot preserve the candidate branch's old Review
  // version or reuse either branch's colliding Codex candidate version.
  for (const [id, old] of [
    ["review", "1.0.21"],
    ["codex", "3.6.67"],
  ]) {
    const regressed = structuredClone(releases);
    regressed.find((release) => release.version === "3.189.0")!.plugins[id!] = old!;
    assertThrows(() => validateReleaseHistory(regressed), Error);
  }
});

test("closure migration requires a separate unchanged baseline and preserves legacy policy", () => {
  const releases = history();
  validateReleaseHistory(releases);
  bump(releases[1]!, "store");
  assertThrows(
    () => validateReleaseHistory(releases),
    Error,
    "baseline must not change components",
  );
  const backward = history();
  delete append(backward).closure;
  assertThrows(
    () => validateReleaseHistory(backward),
    Error,
    "cannot return to coordinated policy",
  );
});

test("unrelated Web component changes require their package closure, not Plugin churn", () => {
  const releases = history();
  const next = append(releases);
  for (const id of ["store", "sync", "idb"]) bump(next, id);
  validateReleaseHistory(releases);
  assertEquals(next.plugins, releases[0]!.plugins);
  assertEquals(next.closure!.plugins, releases[1]!.closure!.plugins);
});

function addAuthoring(next: ComponentRelease): void {
  next.components.push({
    id: "cowboy.authoring",
    version: "1.0.0",
    publisher: "cowboy",
    sources: ["components/authoring"],
    digest: digest("7"),
    package: {
      kind: "npm",
      name: "@cowboy/authoring",
      manifest: "components/authoring/package.json",
    },
  });
  next.closure!.component_dependencies["cowboy.authoring"] = ["cowboy.provider"];
  next.component_additions = ["cowboy.authoring"];
}

test("explicit additive component migration preserves every existing Plugin identity", () => {
  const releases = history();
  const next = append(releases);
  addAuthoring(next);
  validateReleaseHistory(releases);
  assertEquals(next.closure!.plugins, releases[1]!.closure!.plugins);
  assertEquals(next.plugins, releases[1]!.plugins);
});

for (const invalid of [
  "undeclared",
  "missing",
  "duplicate",
  "reuse",
  "remove",
  "empty",
  "baseline",
  "legacy",
] as const) {
  test(`additive component migration rejects ${invalid}`, () => {
    const releases = history();
    const next = append(releases);
    addAuthoring(next);
    if (invalid === "undeclared") delete next.component_additions;
    if (invalid === "missing") next.component_additions = ["cowboy.missing"];
    if (invalid === "duplicate") {
      next.component_additions!.push("cowboy.authoring");
    }
    if (invalid === "reuse") next.component_additions!.push("cowboy.store");
    if (invalid === "remove") {
      next.components = next.components.filter((c) => c.id !== "cowboy.store");
      delete next.closure!.component_dependencies["cowboy.store"];
      next.closure!.component_dependencies["cowboy.sync"] = [];
    }
    if (invalid === "empty") next.component_additions = [];
    if (invalid === "baseline") {
      releases[1]!.component_additions = ["cowboy.authoring"];
    }
    if (invalid === "legacy") {
      releases[0]!.component_additions = ["cowboy.authoring"];
    }
    assertThrows(() => validateReleaseHistory(releases));
  });
}

test("new component edges still require existing consumers and Plugins to version", () => {
  const releases = history();
  const next = append(releases);
  addAuthoring(next);
  next.closure!.component_dependencies["cowboy.sdk"]!.push("cowboy.authoring");
  assertThrows(
    () => validateReleaseHistory(releases),
    Error,
    "changed component must increase version",
  );
  bump(next, "sdk");
  assertThrows(() => validateReleaseHistory(releases), Error, "unknown component cowboy.authoring");
  next.closure!.plugins.codex!.component_release = next.version;
  next.closure!.plugins.codex!.components[0]!.version = "2.0.0";
  assertThrows(() => validateReleaseHistory(releases), Error, "must increase version");
  next.plugins.codex = "1.0.1";
  validateReleaseHistory(releases);
});

test("transitive package consumers must version even without direct source edits", () => {
  const releases = history();
  bump(append(releases), "store");
  assertThrows(
    () => validateReleaseHistory(releases),
    Error,
    "cowboy.sync: changed component must increase version",
  );
  bump(releases[2]!, "sync");
  assertThrows(
    () => validateReleaseHistory(releases),
    Error,
    "cowboy.idb: changed component must increase version",
  );
});

test("direct and transitive Plugin inputs cannot be hidden behind old release labels", () => {
  for (const id of ["sdk", "provider"]) {
    const releases = history();
    const next = append(releases);
    bump(next, id);
    if (id === "provider") bump(next, "sdk");
    assertThrows(() => validateReleaseHistory(releases), Error, "changed component closure");
    next.closure!.plugins.codex!.component_release = next.version;
    next.closure!.plugins.codex!.components[0]!.version = "2.0.0";
    assertThrows(
      () => validateReleaseHistory(releases),
      Error,
      "changed Plugin source or binding must increase version",
    );
    next.plugins.codex = "2.0.0";
    next.closure!.plugins.codex!.source_digest = digest("4");
    validateReleaseHistory(releases);
    assertEquals(next.plugins.zed, "1.0.0");
  }
});

test("Plugin source-only changes and relabels require new identities", () => {
  for (const mutation of ["source", "binding"] as const) {
    const releases = history();
    const next = append(releases);
    const snapshot = next.closure!.plugins.codex!;
    if (mutation === "source") snapshot.source_digest = digest("5");
    else snapshot.component_release = next.version;
    assertThrows(
      () => validateReleaseHistory(releases),
      Error,
      "changed Plugin source or binding must increase version",
    );
    next.plugins.codex = "1.0.1";
    validateReleaseHistory(releases);
  }
});

test("a codec/package source change cannot retain the same component version", () => {
  const releases = history();
  append(releases).components[2]!.digest = digest("6");
  assertThrows(
    () => validateReleaseHistory(releases),
    Error,
    "changed component must increase version",
  );
});

test("closure rejects missing, duplicated, unknown, and cyclic nodes", () => {
  assertEquals(dependencyClosure(["a"], { a: ["b"], b: ["c"], c: [] }), ["a", "b", "c"]);
  assertThrows(
    () => dependencyClosure(["a"], { a: ["b"] }),
    Error,
    "missing component dependency node",
  );
  assertThrows(() => dependencyClosure(["a"], { a: ["b", "b"], b: [] }), Error, "duplicate");
  assertThrows(() => dependencyClosure(["a"], { a: ["b"], b: ["a"] }), Error, "cycle");
  const releases = history();
  delete releases[1]!.closure!.component_dependencies["cowboy.store"];
  assertThrows(() => validateReleaseHistory(releases), Error, "identity set mismatch");
});

test("binding rejects dangling release, duplicate pins, stale pins and missing components", () => {
  const releases = history();
  const original = releases[1]!.closure!.plugins.codex!;
  assertThrows(
    () =>
      validatePluginComponentClosure(releases, "codex", {
        ...original,
        component_release: "99.0.0",
      }),
    Error,
    "unknown component release",
  );
  assertThrows(
    () =>
      validatePluginComponentClosure(releases, "codex", {
        ...original,
        components: [...original.components, ...original.components],
      }),
    Error,
    "duplicate",
  );
  assertThrows(
    () =>
      validatePluginComponentClosure(releases, "codex", {
        ...original,
        components: [{ id: "cowboy.sdk", version: "0.0.1" }],
      }),
    Error,
    "pin differs",
  );
  assertThrows(
    () =>
      validatePluginComponentClosure(releases, "codex", {
        ...original,
        components: [{ id: "cowboy.missing", version: "1.0.0" }],
      }),
    Error,
    "pin differs",
  );
});

test("package metadata cannot mask stale, range or unregistered internal pins", () => {
  const components = history()[0]!.components;
  assertEquals(
    resolvePackagePins(
      "consumer",
      {
        "@cowboy/store": "1.0.0",
        react: "^19.0.0",
      },
      components,
    ),
    ["cowboy.store"],
  );
  for (const version of ["^1.0.0", "0.9.0", "file:../store", "workspace:*"]) {
    assertThrows(
      () => resolvePackagePins("consumer", { "@cowboy/store": version }, components),
      Error,
      "stale or non-exact",
    );
  }
  assertThrows(
    () => resolvePackagePins("consumer", { "@cowboy/hidden": "1.0.0" }, components),
    Error,
    "unregistered",
  );
});

test("closure snapshots cannot silently remove a Plugin or regress versions", () => {
  const releases = history();
  const next = append(releases);
  delete next.closure!.plugins.zed;
  assertThrows(() => validateReleaseHistory(releases), Error, "Plugin closure nodes");
  next.closure!.plugins.zed = releases[1]!.closure!.plugins.zed!;
  next.plugins.codex = "0.9.0";
  assertThrows(() => validateReleaseHistory(releases), Error, "Plugin version regressed");
});
