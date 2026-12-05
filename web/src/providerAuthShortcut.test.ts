import { test } from "bun:test";
import { assertEquals } from "../../tools/test-assert.ts";
import type { ProviderCatalogResponse } from "@cowboy/provider-ui";
import type { SessionMeta } from "./protocol.ts";
import { sessionProviderAuthShortcut } from "./providerAuthShortcut.ts";
import { readAppSource } from "./appSource.test.ts";

const appSource = await readAppSource();

const session: SessionMeta = {
  id: "sess-auth",
  provider: "grok",
  provider_version: "3.1.8",
  provider_generation_digest: "digest",
  cwd: "/tmp",
  title: "Auth",
  status: "crashed",
};

function catalog(
  state: "signed_out" | "authenticating" | "ready" | "expired" | "error" | null,
  presentation: "account" | "api_key" = "account",
): ProviderCatalogResponse {
  return {
    providers: [{
      provider_id: "grok",
      provider_version: "3.1.8",
      package_digest: "package",
      artifact_digest: "digest",
      authentication_scope: "grok-auth-v1",
      release_state: "ready",
      publisher: "test",
      contract_fingerprint: "contract",
      supported_platforms: [],
      manifest: {
        display: { name: "Grok Build" },
        authentication: {
          required: true,
          presentation,
          methods: [],
        },
      },
    }],
    authentications: state === null ? [] : [{
      provider_id: "grok",
      authentication_scope: "grok-auth-v1",
      authentication_state: state,
    }],
    authentication_executors: [],
  } as unknown as ProviderCatalogResponse;
}

test("missing Provider auth replaces the downstream startup crash with a sign-in shortcut", () => {
  assertEquals(
    sessionProviderAuthShortcut(
      {
        sessionId: session.id,
        message: `worker ${session.id} entered Some(Crashed) before readiness`,
      },
      [session],
      catalog(null),
    ),
    {
      providerId: "grok",
      actionLabel: "Sign in",
      message: "Grok Build needs sign-in before this session can start.",
    },
  );
});

test("API-key Providers get typed recovery copy", () => {
  assertEquals(
    sessionProviderAuthShortcut(
      { sessionId: session.id, message: "Authentication required" },
      [session],
      catalog("expired", "api_key"),
    ),
    {
      providerId: "grok",
      actionLabel: "Add key",
      message: "Grok Build needs an API key before this session can start.",
    },
  );
});

test("ready or already-authenticating Providers do not start duplicate recovery", () => {
  for (const state of ["ready", "authenticating"] as const) {
    assertEquals(
      sessionProviderAuthShortcut(
        { sessionId: session.id, message: "unrelated failure" },
        [session],
        catalog(state),
      ),
      null,
    );
  }
});

test("unrecognized failures keep their original detail beside the shortcut", () => {
  assertEquals(
    sessionProviderAuthShortcut(
      { sessionId: session.id, message: "workspace is unavailable" },
      [session],
      catalog("signed_out"),
    )?.message,
    "workspace is unavailable",
  );
});

test("named-account sessions never offer the default-vault Sign in shortcut", () => {
  const named: SessionMeta = {
    ...session,
    id: "sess-named",
    provider_account_id: "5f5f8e08-c104-4982-be58-717f0be79f01",
  };
  for (const state of [null, "signed_out", "expired"] as const) {
    for (
      const message of [
        "command failed: Antigravity Orchestrator models require Provider release >= 0.2.54 (current: 0.2.53)",
        "Authentication required",
      ]
    ) {
      assertEquals(
        sessionProviderAuthShortcut(
          { sessionId: named.id, message },
          [named],
          catalog(state),
        ),
        null,
      );
    }
  }
});

test("default provider_account_id still offers the default-vault shortcut", () => {
  const explicitDefault: SessionMeta = {
    ...session,
    id: "sess-default",
    provider_account_id: "default",
  };
  assertEquals(
    sessionProviderAuthShortcut(
      { sessionId: explicitDefault.id, message: "Authentication required" },
      [explicitDefault],
      catalog("signed_out"),
    ),
    {
      providerId: "grok",
      actionLabel: "Sign in",
      message: "Grok Build needs sign-in before this session can start.",
    },
  );
});

test("the error snackbar opens the focused Provider sign-in flow", () => {
  assertEquals(appSource.includes("sessionProviderAuthShortcut("), true);
  assertEquals(
    appSource.includes('openSettings("providers", undefined, {'),
    true,
  );
  assertEquals(appSource.includes("autoBeginAuthentication: true"), true);
  assertEquals(appSource.includes("providerAuthShortcut.actionLabel"), true);
});
