import { test } from "bun:test";
import { assert, assertEquals } from "../../../tools/test-assert.ts";
import {
  cardeaPasskeyOptionsPath,
  cardeaPasskeyVerifyPath,
  formatCardeaPasskeyDiagnostic,
  prepareCardeaPasskeyRequestOptions,
} from "./cardeaPasskey.ts";

test("cardea passkey paths match legacy /api/auth/oidc and provider-scoped routes", () => {
  assertEquals(
    cardeaPasskeyOptionsPath("/api/auth/oidc/start", "cardea"),
    "/api/auth/oidc/passkey/options",
  );
  assertEquals(
    cardeaPasskeyVerifyPath("/api/auth/oidc/start", "cardea"),
    "/api/auth/oidc/passkey/verify",
  );
  assertEquals(
    cardeaPasskeyOptionsPath("/api/auth/providers/cardea/start", "cardea"),
    "/api/auth/providers/cardea/passkey/options",
  );
  assertEquals(
    cardeaPasskeyVerifyPath("/api/auth/providers/cardea/start", "cardea"),
    "/api/auth/providers/cardea/passkey/verify",
  );
});

test("prepareCardeaPasskeyRequestOptions decodes base64url challenge and allowCredentials", () => {
  const prepared = prepareCardeaPasskeyRequestOptions({
    challenge: "AQIDBA",
    rpId: "stormbird.xyz",
    timeout: 60_000,
    userVerification: "required",
    allowCredentials: [{ type: "public-key", id: "BQYHCA", transports: ["internal"] }],
  });
  assertEquals(prepared.rpId, "stormbird.xyz");
  assertEquals(prepared.timeout, 60_000);
  assertEquals(prepared.userVerification, "required");
  assertEquals(Array.from(new Uint8Array(prepared.challenge as ArrayBuffer)), [1, 2, 3, 4]);
  assert(prepared.allowCredentials !== undefined && prepared.allowCredentials.length === 1);
  assertEquals(
    Array.from(new Uint8Array(prepared.allowCredentials[0]!.id as ArrayBuffer)),
    [5, 6, 7, 8],
  );
});

test("formatCardeaPasskeyDiagnostic sanitizes and bounds WebAuthn failure messages", () => {
  const err = Object.assign(new Error("User <cancelled> & failed\n\t" + "x".repeat(200)), {
    name: "NotAllowedError",
  });
  const diagnostic = formatCardeaPasskeyDiagnostic(err);
  assertEquals(diagnostic.name, "NotAllowedError");
  assert(diagnostic.message.length <= 88);
  assertEquals(diagnostic.message.includes("<"), false);
  assert(diagnostic.summary.startsWith("NotAllowedError: User cancelled failed"));
});
