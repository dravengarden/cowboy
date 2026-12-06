import { ProvidersContent } from "../SettingsMachinesPanel";
import type { ProviderSettingsIntent } from "../../SettingsShell";

// T4.2b can replace this mount with its two-level account cards.
export function Section5ProvidersAccounts({
  providerIntent,
}: {
  providerIntent?: ProviderSettingsIntent | undefined;
}) {
  return <ProvidersContent providerIntent={providerIntent} />;
}
