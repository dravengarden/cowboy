import {
  deleteProviderAuthRaw,
  installMachinePluginRaw,
  providerApiFetch,
} from "../api/providerApi";
import { createPluginInstallRequest } from "../pluginInstallation";
import { expectProviderResponse as expectSuccess } from "../providerDialogOwner";

export function providerManagementFetch(url: string, init?: RequestInit): Promise<Response> {
  return providerApiFetch(url, init);
}

export async function installMachineProviderPlugin(
  machineId: string,
  providerId: string,
  providerVersion: string,
  artifactDigest: string,
): Promise<void> {
  const response = await installMachinePluginRaw(machineId, providerId, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify(createPluginInstallRequest(providerVersion, artifactDigest)),
  });
  await expectSuccess(response, "Provider installation failed");
}

export async function logoutProviderServiceAuth(
  providerId: string,
  clearFailedMessage: string,
): Promise<void> {
  const response = await deleteProviderAuthRaw(providerId);
  await expectSuccess(response, clearFailedMessage);
}
