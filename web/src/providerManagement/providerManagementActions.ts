import { deleteProviderAuthRaw, providerApiFetch } from "../api/providerApi";
import { expectProviderResponse as expectSuccess } from "../providerDialogOwner";

export function providerManagementFetch(url: string, init?: RequestInit): Promise<Response> {
  return providerApiFetch(url, init);
}

export async function logoutProviderServiceAuth(
  providerId: string,
  clearFailedMessage: string,
): Promise<void> {
  const response = await deleteProviderAuthRaw(providerId);
  await expectSuccess(response, clearFailedMessage);
}
