import { readFile } from "node:fs/promises";
import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import type { ProviderUiManifest } from "@cowboy/provider-ui";
import { providerUiManifestFixture } from "./providerUiContract.fixture";
import { loadProviderCatalog, resetProviderCatalog } from "./providerCatalogRegistry";
import type { ConfigOption } from "./protocol";
import {
  activeRunConfigPreset,
  presetDetail,
  type RunConfigDraft,
  runConfigCurrentTitle,
  runConfigDraftChanges,
  runConfigDraftEdit,
  runConfigPresetChanges,
  runConfigPresets,
  runConfigSummary,
  supportedRunConfigPresets,
  withRunConfigDraft,
} from "./runConfigPresets";
import { readComposerSource, readStoreSource } from "./appSource.test.ts";

type DeclaredPreset = ProviderUiManifest["configuration"]["presets"][number];

function selectOption(id: string, currentValue: string, values: readonly string[]): ConfigOption {
  return {
    id,
    name: id,
    currentValue,
    options: values.map((value) => ({ value, name: value })),
  };
}

const options: ConfigOption[] = [
  selectOption("model", "model-a", ["model-a", "model-b"]),
  selectOption("effort", "max", ["medium", "max"]),
];

const declared: DeclaredPreset[] = [
  {
    id: "recommended",
    name: "Recommended",
    detail: "Provider-owned recommendation",
    is_default: true,
    values: { model: "model-a", effort: "max" },
  },
  {
    id: "balanced",
    name: "Balanced",
    detail: "Provider-owned balanced mode",
    is_default: false,
    values: { model: "model-b", effort: "medium" },
  },
];

test("custom configuration remains visible without a matching preset", () => {
  const custom = [
    {
      ...options[0],
      name: "Model",
      options: [{ value: "model-a", name: "Model A" }],
    },
    { ...options[1], name: "Reasoning", currentValue: "high" },
  ];
  assertEquals(
    activeRunConfigPreset(supportedRunConfigPresets(declared, options), custom),
    undefined,
  );
  assertEquals(runConfigSummary(custom), "Model: Model A · Reasoning: high");
  assertEquals(runConfigCurrentTitle("High · Always approve"), "Current · High · Always approve");
  assertEquals(runConfigCurrentTitle(undefined), "Current · Custom");
});

test("Codex recommends generation 6 models and defaults to Sol 6.2 Medium", async () => {
  const provider = JSON.parse(
    await readFile(new URL("../../plugins/codex/provider.json", import.meta.url), "utf8"),
  );
  const presets = provider.configuration_presets as DeclaredPreset[];
  for (const effort of ["high", "xhigh"] as const) {
    const preset = presets.find((preset) => preset.id === `sol-6-2-${effort}`);
    assertEquals(preset?.is_default, false);
    assertEquals(preset?.values, {
      model: "gpt-6.2-sol",
      reasoning_effort: effort,
    });
  }
  assertEquals(presets.find((preset) => preset.id === "astra-medium")?.values, {
    model: "gpt-6.2-astra",
    reasoning_effort: "medium",
  });
  assertEquals(
    presets.filter((preset) => preset.is_default).map((preset) => preset.id),
    ["sol-6-2-medium"],
  );
  assertEquals(
    presets.every((preset) => /^gpt-6(?:\.[12])?-/.test(preset.values.model)),
    true,
  );
  assertEquals(
    presets.find((preset) => preset.is_default)?.values,
    provider.runtime.behavior.default_preferences,
  );
});

test("Claude Code defaults to Opus Recommended and Antigravity to Gemini 4 Neon High with Orchestrator Neon opt-in", async () => {
  for (const [plugin, expected] of [
    ["claude-code", "opus-default"],
    ["antigravity", "gemini-neon-high"],
  ] as const) {
    const provider = JSON.parse(
      await readFile(new URL(`../../plugins/${plugin}/provider.json`, import.meta.url), "utf8"),
    );
    const presets = provider.configuration_presets as DeclaredPreset[];
    assertEquals(
      presets.filter((preset) => preset.is_default).map((preset) => preset.id),
      [expected],
    );
    const defaults = provider.runtime.behavior.default_preferences;
    const values = presets.find((preset) => preset.is_default)!.values;
    assertEquals(
      Object.fromEntries(Object.keys(values).map((key) => [key, defaults[key]])),
      values,
    );
    if (plugin === "antigravity") {
      const orch = presets.find((preset) => preset.id === "orchestrator-neon");
      assertEquals(orch?.is_default, false);
      assertEquals(orch?.values, { model: "gemini-pro-orchestrator-neon" });
    }
  }
});

test("signed Provider presets project without Provider identity branches", () => {
  const presets = supportedRunConfigPresets(declared, options);
  assertEquals(
    presets.map((preset) => [preset.id, preset.isDefault]),
    [
      ["recommended", true],
      ["balanced", false],
    ],
  );
  assertEquals(activeRunConfigPreset(presets, options)?.id, "recommended");
});

test("presets fail closed when the live Provider surface lacks a value", () => {
  assertEquals(supportedRunConfigPresets(declared, options.slice(0, 1)), []);
  assertEquals(
    supportedRunConfigPresets(
      [
        {
          ...declared[0],
          values: { model: "unknown" },
        },
      ],
      options,
    ),
    [],
  );
});

test("preset changes omit values the session already owns", () => {
  const presets = supportedRunConfigPresets(declared, options);
  assertEquals(runConfigPresetChanges(presets[0], options), []);
  assertEquals(runConfigPresetChanges(presets[1], options), [
    { configId: "model", value: "model-b" },
    { configId: "effort", value: "medium" },
  ]);
});

test("another model's reasoning limits do not hide signed recommendations", () => {
  const live: ConfigOption[] = [
    {
      ...selectOption("model", "spark", ["spark", "astra"]),
      category: "model",
    },
    {
      ...selectOption("effort", "low", ["low", "medium"]),
      category: "thought_level",
    },
  ];
  const astra = { ...declared[0], values: { effort: "max", model: "astra" } };
  const presets = supportedRunConfigPresets([astra], live);
  assertEquals(presets.length, 1);
  assertEquals(runConfigPresetChanges(presets[0], live), [
    { configId: "model", value: "astra" },
    { configId: "effort", value: "max" },
  ]);
  assertEquals(
    supportedRunConfigPresets(
      [
        {
          ...astra,
          values: { model: "spark", effort: "max" },
        },
      ],
      live,
    ),
    [],
  );
  assertEquals(
    supportedRunConfigPresets(
      [
        {
          ...astra,
          values: { model: "missing", effort: "max" },
        },
      ],
      live,
    ),
    [],
  );
  assertEquals(supportedRunConfigPresets([astra], live.slice(0, 1)), []);
});

// The Desktop Run configuration: its fields and the dialog around them.
const desktopSource = (
  await Promise.all(
    [
      "./desktop/RunConfigControls.tsx",
      "./desktop/RunConfigurationDialog.tsx",
      "./desktop/RunConfigurationDialogView.tsx",
    ].map((path) => readFile(new URL(path, import.meta.url), "utf8")),
  )
).join("\n");
const composerSource = await readComposerSource();
const storeSource = await readStoreSource();

test("desktop and mobile expose presets with surface-native interactions", () => {
  assertEquals(desktopSource.includes("data-config-preset={index}"), true);
  assertEquals(desktopSource.includes('label: "Preset"'), true);
  assertEquals(composerSource.includes("minHeight: 58"), true);
  assertEquals(composerSource.includes("in={showAgentDetails}"), true);
  assertEquals(composerSource.includes("setCustomizeAgent(false)"), true);
});

test("mobile current configuration is a disclosure, not a fake card", () => {
  assertEquals(composerSource.includes("runConfigCurrentTitle("), true);
  assertEquals(composerSource.includes("Expand current agent configuration"), true);
  assertEquals(composerSource.includes('role="status"'), false);
  assertEquals(/variant="body2"[^>]*>\s*Customize\s*</.test(composerSource), false);
});

test("mobile preset progress is delayed, acknowledged, and bounded", () => {
  assertEquals(composerSource.includes("presetAction.run"), true);
  assertEquals(composerSource.includes("presetAction.progress"), true);
  assertEquals(composerSource.includes("setSessionConfigOptions"), true);
  assertEquals(composerSource.includes("runConfigPresetChanges(pendingPreset, options)"), false);
  assertEquals(storeSource.includes("configOptionsMatchChanges("), true);
  assertEquals(storeSource.includes('"Update agent preset"'), true);
  assertEquals(storeSource.includes("canonicalAckListeners"), true);
  assertEquals(storeSource.includes("notifyCanonicalAcks"), true);
  // Only canonical acknowledgements belong to this helper. Later presentation
  // observers intentionally subscribe to the separately held painted state.
  const waitForState =
    storeSource.match(/^(?:export )?function waitForState\([\s\S]*?^\}/m)?.[0] ?? "";
  assertEquals(waitForState.includes("function waitForState("), true);
  assertEquals(
    waitForState.includes("waitForSnapshot(() => rt.state, canonicalAckListeners,"),
    true,
  );
  assertEquals(waitForState.includes("listeners.add(check)"), false);
});

test("a session adopts presets published after its installed generation", async () => {
  // This is the sess-1789450485879 shape: the Machine runs claude-code 3.1.14,
  // which declared no presets, while the presets ship in a later published
  // generation. Pinning presentation to the installed package would leave the
  // session without chips until someone upgrades the Machine.
  const installed = providerUiManifestFixture();
  installed.id = "claude-code";
  installed.version = "3.1.14";
  installed.configuration = { schema_version: 1, presets: [], options: [] };

  const published = providerUiManifestFixture();
  published.id = "claude-code";
  published.version = "3.1.20";
  published.configuration = {
    schema_version: 1,
    presets: [
      {
        id: "sonnet-medium",
        name: "Sonnet · Medium",
        detail: "Sonnet 5 · Medium effort",
        is_default: false,
        values: { model: "model-b", effort: "medium" },
      },
    ],
    options: [],
  };

  const entry = (manifest: ProviderUiManifest, digest: string) => ({
    provider_id: manifest.id,
    provider_version: manifest.version,
    package_digest: digest,
    artifact_digest: digest,
    authentication_scope: "none-v1",
    release_state: "ready",
    release_detail: "published",
    publisher: manifest.publisher,
    contract_fingerprint: digest,
    supported_platforms: [{ os: "linux", architecture: "x86_64" }],
    manifest,
  });

  const previous = globalThis.fetch;
  globalThis.fetch = (() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          providers: [
            entry(installed, `sha256:${"1".repeat(64)}`),
            entry(published, `sha256:${"2".repeat(64)}`),
          ],
          authentications: [],
          authentication_executors: [],
          platform: { hosts: [] },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    )) as typeof globalThis.fetch;
  try {
    resetProviderCatalog();
    await loadProviderCatalog(true);
    const resolved = runConfigPresets("claude-code", options, "3.1.14", `sha256:${"1".repeat(64)}`);
    assertEquals(
      resolved.map((preset) => preset.id),
      ["sonnet-medium"],
    );
  } finally {
    globalThis.fetch = previous;
    resetProviderCatalog();
  }
});

test("a Run configuration draft saves only real changes, model first", () => {
  const options: ConfigOption[] = [
    {
      id: "reasoning_effort",
      name: "Effort",
      currentValue: "high",
      options: [
        { value: "high", name: "High" },
        { value: "max", name: "Max" },
      ],
    },
    {
      id: "model",
      name: "Model",
      category: "model",
      currentValue: "opus",
      options: [
        { value: "opus", name: "Opus" },
        { value: "fable", name: "Fable" },
      ],
    },
    {
      id: "fast",
      name: "Fast mode",
      currentValue: false,
      options: [
        { value: true, name: "On" },
        { value: false, name: "Off" },
      ],
    },
  ];
  const draft = { reasoning_effort: "max", model: "fable", fast: "false" };
  assertEquals(runConfigDraftChanges(options, draft), [
    { configId: "model", value: "fable" },
    { configId: "reasoning_effort", value: "max" },
  ]);
  assertEquals(
    withRunConfigDraft(options, { fast: true }).find((option) => option.id === "fast")
      ?.currentValue,
    true,
  );
  assertEquals(runConfigDraftChanges(options, { fast: "true" }), [
    { configId: "fast", value: true },
  ]);
});

test("a resumed Fable 5.2 session keeps its preset under the Provider's exact equivalence", () => {
  const declared: DeclaredPreset[] = [
    {
      id: "fable-max",
      name: "Fable · Max",
      detail: "Fable 5.2 · Max",
      is_default: false,
      values: { model: "claude-fable-5-2[1m]", effort: "max" },
    },
  ];
  const resumed: ConfigOption[] = [
    {
      ...selectOption("model", "fable", ["default", "fable", "opus"]),
      category: "model",
      _meta: {
        "cowboy.dev/configuration-equivalence": {
          schema: 1,
          value: "fable",
          equivalent_values: ["claude-fable-5-2", "claude-fable-5-2[1m]"],
        },
      },
    },
    selectOption("effort", "max", ["high", "max"]),
  ];
  const presets = supportedRunConfigPresets(declared, resumed);
  assertEquals(
    presets.map((preset) => preset.id),
    ["fable-max"],
  );
  assertEquals(activeRunConfigPreset(presets, resumed)?.id, "fable-max");
  assertEquals(runConfigPresetChanges(presets[0]!, resumed), []);

  // Without the Provider's declaration the alias is not that preset.
  const undeclared = resumed.map(({ _meta, ...option }) => option);
  assertEquals(supportedRunConfigPresets(declared, undeclared), []);
  // Metadata naming another current value proves nothing.
  const stale: ConfigOption[] = [{ ...resumed[0]!, currentValue: "opus" }, resumed[1]!];
  assertEquals(activeRunConfigPreset(presets, stale), undefined);

  // Staging another model then choosing the card keeps the live alias, so
  // Apply never asks for a spelling the resumed session does not offer.
  let draft: RunConfigDraft = { model: "opus" };
  const staged = withRunConfigDraft(resumed, draft);
  for (const change of runConfigPresetChanges(presets[0]!, staged)) {
    draft = runConfigDraftEdit(draft, resumed, change.configId, change.value);
  }
  assertEquals(draft, {});
  // A later live change is not overwritten by a stored alias.
  const changedLive = [{ ...resumed[0]!, currentValue: "opus", _meta: undefined }, resumed[1]!];
  assertEquals(runConfigDraftChanges(changedLive, draft), []);
  assertEquals(runConfigDraftEdit({}, resumed, "model", "opus"), { model: "opus" });
});

test("A preset's detail drops the words its name already says", () => {
  assertEquals(
    presetDetail({
      name: "Gemini 4 Neon · High",
      detail: "Gemini 4 Neon · High thinking · strongest",
    }),
    "thinking · strongest",
  );
  assertEquals(
    presetDetail({
      name: "Claude Opus 5.5 · High",
      detail: "Claude Opus 5.5 · High thinking · on the Google account's quota",
    }),
    "thinking · on the Google account's quota",
  );
  // Only whole words: "Highest" is not "High".
  assertEquals(presetDetail({ name: "Fast · High", detail: "Highest quality" }), "Highest quality");
});

test("switching away from a model with no thought_level keeps model+reasoning presets visible and applicable", () => {
  const agyDeclared: DeclaredPreset[] = [
    {
      id: "gemini-neon-high",
      name: "Gemini 4 Neon · High",
      detail: "Gemini 4 Neon · High thinking · strongest",
      is_default: true,
      values: { model: "gemini-4-neon", thought_level: "high" },
    },
    {
      id: "gemini-neon-xhigh",
      name: "Gemini 4 Neon · Extra",
      detail: "Gemini 4 Neon · Extra thinking",
      is_default: false,
      values: { model: "gemini-4-neon", thought_level: "xhigh" },
    },
    {
      id: "orchestrator-neon",
      name: "Orchestrator · Neon",
      detail: "Gemini Pro Orchestrator (Neon)",
      is_default: false,
      values: { model: "gemini-pro-orchestrator-neon" },
    },
  ];
  const liveOrch: ConfigOption[] = [
    {
      ...selectOption("model", "gemini-pro-orchestrator-neon", [
        "gemini-4-neon",
        "gemini-pro-orchestrator-neon",
        "gemini-pro-orchestrator",
      ]),
      category: "model",
    },
    {
      ...selectOption("mode", "default", ["default", "plan"]),
      category: "mode",
    },
  ];
  const presets = supportedRunConfigPresets(agyDeclared, liveOrch);
  assertEquals(
    presets.map((preset) => preset.id),
    ["gemini-neon-high", "gemini-neon-xhigh", "orchestrator-neon"],
  );
  assertEquals(activeRunConfigPreset(presets, liveOrch)?.id, "orchestrator-neon");
  assertEquals(runConfigPresetChanges(presets[0]!, liveOrch), [
    { configId: "model", value: "gemini-4-neon" },
    { configId: "thought_level", value: "high" },
  ]);

  // Desktop draft flow: selecting Gemini 4 Neon High, switching to Extra, then back to Orchestrator.
  let draft: RunConfigDraft = {};
  for (const change of runConfigPresetChanges(presets[0]!, withRunConfigDraft(liveOrch, draft))) {
    draft = runConfigDraftEdit(draft, liveOrch, change.configId, change.value);
  }
  assertEquals(draft, { model: "gemini-4-neon", thought_level: "high" });
  assertEquals(activeRunConfigPreset(presets, withRunConfigDraft(liveOrch, draft), draft)?.id, "gemini-neon-high");
  assertEquals(runConfigDraftChanges(liveOrch, draft), [
    { configId: "model", value: "gemini-4-neon" },
    { configId: "thought_level", value: "high" },
  ]);

  for (const change of runConfigPresetChanges(presets[1]!, withRunConfigDraft(liveOrch, draft))) {
    draft = runConfigDraftEdit(draft, liveOrch, change.configId, change.value);
  }
  assertEquals(draft, { model: "gemini-4-neon", thought_level: "xhigh" });
  assertEquals(activeRunConfigPreset(presets, withRunConfigDraft(liveOrch, draft), draft)?.id, "gemini-neon-xhigh");

  // Manual model switch to another orchestrator prunes stale deferred thought_level.
  const carbonDraft = runConfigDraftEdit(draft, liveOrch, "model", "gemini-pro-orchestrator");
  assertEquals(carbonDraft, { model: "gemini-pro-orchestrator" });
  assertEquals(runConfigDraftChanges(liveOrch, carbonDraft), [
    { configId: "model", value: "gemini-pro-orchestrator" },
  ]);

  // Returning to the live Orchestrator model empties the draft cleanly.
  for (const change of runConfigPresetChanges(presets[2]!, withRunConfigDraft(liveOrch, draft))) {
    draft = runConfigDraftEdit(draft, liveOrch, change.configId, change.value);
  }
  assertEquals(draft, {});
  assertEquals(runConfigDraftChanges(liveOrch, draft), []);
});
