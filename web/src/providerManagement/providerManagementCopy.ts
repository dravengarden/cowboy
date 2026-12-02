import type {
  MachineProviderInventory,
  ProviderAuthenticationPresentation,
  ProviderAuthenticationStatus,
  ProviderCatalogEntry,
  ProviderHostContext,
} from "@cowboy/provider-ui";
import type { ProviderMachine } from "../ProviderManagement";

export function providerServiceHost(
  entry: ProviderCatalogEntry,
  auth: ProviderAuthenticationStatus | undefined,
  error: string,
): ProviderHostContext {
  return {
    provider_version: entry.provider_version,
    installation_state: "Cowboy Service",
    authentication_state: auth?.authentication_state ?? "signed out",
    distribution_state: auth?.distribution_state ?? "none",
    machine_name: "",
    error_detail: error,
    installed: false,
    auth_ready: !entry.manifest.authentication.required ||
      auth?.authentication_state === "ready",
    auth_required: entry.manifest.authentication.required,
    machine_online: false,
    upgrade_available: false,
  };
}

export function serviceAuthenticationLabel(
  auth: ProviderAuthenticationStatus | undefined,
  presentation: ProviderAuthenticationPresentation,
  shared = false,
): string {
  const copy = authenticationCopy(presentation, shared);
  if (!auth) return copy.empty;
  const state = auth.authentication_state.replaceAll("_", " ");
  if (auth.authentication_state !== "ready") {
    if (presentation === "api_key") {
      return auth.authentication_state === "authenticating"
        ? "Saving API key"
        : auth.authentication_state === "expired"
        ? "API key expired"
        : auth.authentication_state === "error"
        ? "API key error"
        : copy.empty;
    }
    return state;
  }
  return `${shared ? "shared API key configured" : copy.ready}${
    auth.account_label ? ` · ${auth.account_label}` : ""
  }`;
}

export function authenticationCopy(
  presentation: ProviderAuthenticationPresentation,
  shared = false,
): {
  title: string;
  empty: string;
  ready: string;
  serviceDetail: string;
  chooseMethod: string;
  externalAction: string;
  submit: string;
  submitFailed: string;
  clearFailed: string;
  waiting: string;
  promotingTitle: string;
  promotingDetail: string;
  completeTitle: string;
  completeDetail: string;
} {
  switch (presentation) {
    case "account":
      return {
        title: "Sign in to",
        empty: "signed out",
        ready: "signed in",
        serviceDetail:
          "Sign in once to use this account on your Cowboy machines. Your credentials are encrypted before they sync.",
        chooseMethod: "Choose a Provider-declared sign-in method.",
        externalAction: "Open sign-in page",
        submit: "Continue",
        submitFailed: "Could not submit the authentication value",
        clearFailed: "Provider sign-out failed",
        waiting: "Getting your sign-in link…",
        promotingTitle: "Securing sign-in…",
        promotingDetail:
          "The Provider accepted your sign-in. Cowboy Service is securing the credential now.",
        completeTitle: "Signed in",
        completeDetail:
          "Cowboy Service secured the credential and is synchronizing it to every enrolled Machine.",
      };
    case "api_key": {
      const apiKeyCopy = {
        title: "Configure API key for",
        empty: "API key missing",
        ready: "API key configured",
        serviceDetail:
          "This API key belongs to Cowboy Service. Cowboy stores one encrypted credential generation and synchronizes it to every enrolled Machine.",
        chooseMethod: "Choose the Provider-declared API key credential.",
        externalAction: "Get API key",
        submit: "Save API key",
        submitFailed: "Could not save the API key",
        clearFailed: "Could not clear the API key",
        waiting: "Preparing secure API key entry…",
        promotingTitle: "Securing API key…",
        promotingDetail:
          "Cowboy Service is encrypting and saving the accepted API key now.",
        completeTitle: "API key saved",
        completeDetail:
          "Cowboy Service secured the API key and is synchronizing it to every enrolled Machine.",
      };
      if (!shared) return apiKeyCopy;
      return {
        ...apiKeyCopy,
        title: "Configure shared API key for",
        empty: "Shared API key missing",
        serviceDetail:
          "One DeepSeek API key belongs to Cowboy Service and is shared by every compatible DeepSeek Provider. Cowboy stores one encrypted credential generation and synchronizes each Provider projection to every enrolled Machine.",
        chooseMethod:
          "Enter the shared DeepSeek API key once. It will configure every compatible Provider.",
      };
    }
    default:
      return assertUnhandled(presentation);
  }
}

export function machineCredentialLabel(
  materializationState: string,
  presentation: ProviderAuthenticationPresentation,
): string {
  switch (materializationState) {
    case "current":
      return "Credentials ready";
    case "pending":
    case "staging":
      return "Credentials syncing";
    default:
      return presentation === "api_key"
        ? "Credentials missing · Add API key above"
        : "Credentials missing · Sign in above";
  }
}

export function providerInstallationSummary(
  installed: MachineProviderInventory | undefined,
  latestCompatible: ProviderCatalogEntry | undefined,
  latest: ProviderCatalogEntry | undefined,
  compatibilityDetail?: string,
): string {
  if (!installed) {
    return !latestCompatible && compatibilityDetail
      ? "Machine update required"
      : "not installed";
  }
  if (
    latestCompatible?.release_state === "ready" &&
    latestCompatible.artifact_digest !== null &&
    latestCompatible.artifact_digest !== installed.generation_digest
  ) return "update available";
  if (
    compatibilityDetail && latest?.release_state === "ready" &&
    latest.artifact_digest !== null &&
    latest.artifact_digest !== installed.generation_digest
  ) return "Machine update required";
  return installed.state.replaceAll("_", " ");
}

export function providerHost(
  entry: ProviderCatalogEntry,
  latestCompatibleEntry: ProviderCatalogEntry | undefined,
  installed: MachineProviderInventory | undefined,
  auth: ProviderAuthenticationStatus | undefined,
  machine: ProviderMachine,
  error: string,
): ProviderHostContext {
  return {
    provider_version: installed?.provider_version ?? entry.provider_version,
    installation_state: installed?.state ?? "not installed",
    authentication_state: auth?.authentication_state ?? "signed out",
    distribution_state: auth?.distribution_state ?? "none",
    machine_name: machine.display_name,
    error_detail: error || latestCompatibleEntry?.release_detail || "",
    installed: installed !== undefined,
    auth_ready: !entry.manifest.authentication.required ||
      auth?.authentication_state === "ready",
    auth_required: entry.manifest.authentication.required,
    machine_online: machine.status === "online" || machine.schedulable,
    upgrade_available: latestCompatibleEntry?.release_state === "ready" &&
      latestCompatibleEntry.artifact_digest !== null &&
      installed !== undefined &&
      installed.generation_digest !== latestCompatibleEntry.artifact_digest,
  };
}

export function assertUnhandled(value: never): never {
  throw new Error(`Unhandled Provider effect ${String(value)}`);
}

export function absolutePurgeTime(epochMs: number): string {
  const date = new Date(epochMs);
  return `${
    new Intl.DateTimeFormat(undefined, {
      dateStyle: "full",
      timeStyle: "long",
    }).format(date)
  } · ${date.toISOString()}`;
}

