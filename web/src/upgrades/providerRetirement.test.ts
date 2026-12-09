import { test } from "bun:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MachineProviderInventory } from "@cowboy/provider-ui";
import type { ProviderMachine } from "../ProviderManagement";
import { ProviderRowCard, type ProviderRowCardProps } from "../providerManagement/ProviderRowCard";
import { managementEntryFixture } from "../providerManagement.fixture";

test("missing-Catalog cards on manual, managed and legacy Machines have no lifecycle mutation controls", () => {
  const entry = managementEntryFixture();
  const installed: MachineProviderInventory = {
    provider_id: entry.provider_id,
    provider_version: "0.1.0",
    generation_digest: `sha256:${"0".repeat(64)}`,
    contract_fingerprint: entry.contract_fingerprint,
    state: "active",
    active_session_leases: 1,
    replica_state: "current",
    materialization_state: "current",
  };
  for (const lifecycle of ["manual", "managed", undefined] as const) {
    const machine: ProviderMachine = {
      id: "machine-fixture",
      display_name: "Fixture Machine",
      platform: "linux",
      architecture: "x86_64",
      status: "online",
      schedulable: true,
      plugins: [],
      ...(lifecycle === undefined ? {} : { plugin_lifecycle: lifecycle }),
    };
    const props: ProviderRowCardProps = {
      scope: "machine",
      machine,
      embedded: false,
      accounts: undefined,
      errors: {},
      row: {
        providerId: installed.provider_id,
        installed,
        installedEntry: undefined,
        latestEntry: entry,
        latestCompatibleEntry: entry,
        latestCompatibility: undefined,
      },
      latestEntries: [entry],
      serviceCredentialGroups: [],
      expandedCredentialScopes: new Set(),
      authenticationForEntry: () => undefined,
      onToggleCredentialScope: () => {},
      onRunEffect: async () => {
        throw new Error("No lifecycle effect should be reachable");
      },
    };
    const html = renderToStaticMarkup(createElement(ProviderRowCard, props));
    assert.match(html, /exact installed Provider package is missing/);
    assert.match(html, /Trusted release available:/); // the old Upgrade path would be eligible
    assert.match(html, /Managed by AI via \/matrix:upgrade/);
    const buttons = [...html.matchAll(/<button\b[^>]*>.*?<\/button>/gs)];
    assert.equal(buttons.length, 1);
    assert.match(buttons[0]![0], /aria-label="Copy \/matrix:upgrade"/);
    assert.doesNotMatch(html, /Upgrade to trusted|Uninstall…|Install on Machine/);
  }
});
