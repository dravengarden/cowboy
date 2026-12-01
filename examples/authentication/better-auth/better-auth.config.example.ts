/**
 * Hardened Better Auth v1.7+ OIDC Provider reference configuration for Cowboy.
 *
 * This file is reference-only and is NOT packaged into `.cowboy-plugin` or
 * included in Cowboy's Nix backend source closure. Complete database custody,
 * secret management, and rate-limit storage before deploying.
 *
 * Security invariants matched to Cowboy's strict OIDC consumer driver:
 * 1. Asymmetric EdDSA (Ed25519) ID tokens and logout tokens via JWKS only;
 *    disable the browser-facing JWT plugin `/token` endpoint and JWT response
 *    header so browsers never receive same-key session JWTs.
 * 2. Asymmetric `private_key_jwt` (Ed25519 OKP public JWK) client auth at
 *    `/api/auth/oauth2/token`; Cowboy sends endpoint-valued `aud`.
 * 3. Short lifetimes: `idTokenExpiresIn: 300` (overrides Better Auth's 36000s
 *    default, which exceeds Cowboy's 3600s hard cap) and `accessTokenExpiresIn: 300`.
 * 4. Fresh authentication: Cowboy sends `max_age=0` and validates `auth_time`
 *    before granting step-up for sensitive actions.
 * 5. RFC 9207 `iss` parameter on callbacks is verified strictly by Cowboy.
 * 6. Minimal IdP attack surface: closed registration, no Dynamic Client
 *    Registration (DCR), restricted `clientPrivileges`, no implicit account
 *    linking (even for verified Google emails), mandatory verified TOTP 2FA on
 *    password sign-in, and Passkey support.
 */

// Reference imports (install in your Better Auth deployment repository):
// import { betterAuth } from "better-auth";
// import { jwt, passkey, twoFactor } from "better-auth/plugins";
// import { oauthProvider } from "@better-auth/oauth-provider";

export interface CowboyBetterAuthReferenceEnv {
  authOrigin: string; // e.g. "https://auth.example.com"
  cowboyOrigin: string; // e.g. "https://cowboy.example"
  cowboyClientId: string; // e.g. "cowboy-production"
  cowboyPublicJwk: {
    kty: "OKP";
    crv: "Ed25519";
    kid: string; // must match Cowboy runtime `key_id`
    x: string;
    use: "sig";
    alg: "EdDSA";
  };
  allowedAdminUserIds: string[];
}

export function buildHardenedBetterAuthConfig(env: CowboyBetterAuthReferenceEnv) {
  return {
    baseURL: env.authOrigin,
    basePath: "/api/auth",
    trustedOrigins: [env.authOrigin],
    // Prefer Passkey-only authentication on the IdP so a provisioned owner
    // without verified TOTP can never authorize Cowboy with a single-factor
    // password. If enabling `emailAndPassword` (`disableSignUp: true`), also
    // enforce `user.twoFactorEnabled === true` before authorizing the Cowboy
    // client (Better Auth's 2FA plugin gates already-enrolled accounts only).
    emailAndPassword: {
      enabled: false,
      disableSignUp: true,
    },
    // Disable implicit account linking across providers. Even Google's
    // `email_verified` flag can survive mailbox reassignment; require explicit
    // fresh authentication on the existing account before linking any social IdP.
    account: {
      accountLinking: {
        enabled: false,
      },
    },
    // If enabling Google login, also set `disableImplicitSignUp: true` on the
    // Google social provider so unknown Google accounts can never self-register.
    rateLimit: {
      enabled: true,
    },
    advanced: {
      useSecureCookies: true,
      cookiePrefix: "better-auth",
    },
    plugins: [
      // JWT signing keys shared with `@better-auth/oauth-provider` in OAuth
      // provider mode: disable `/token` and `set-auth-jwt` headers so browsers
      // cannot mint same-key JWTs outside the OAuth/OIDC flow.
      {
        plugin: "jwt",
        options: {
          jwks: {
            keyPairConfig: {
              alg: "EdDSA",
              crv: "Ed25519",
            },
          },
          disabledPaths: ["/token"],
          disableSettingJwtHeader: true,
        },
      },
      {
        plugin: "passkey",
        options: {
          rpID: new URL(env.authOrigin).hostname,
          origin: env.authOrigin,
        },
      },
      {
        plugin: "twoFactor",
        options: {
          issuer: "Better Auth",
          // Enforce verified TOTP enrollment on the password path; note that
          // Better Auth's 2FA plugin gates enrolled credential accounts and has
          // separate behavior for social sign-ins.
        },
      },
      {
        plugin: "oauthProvider",
        options: {
          loginPage: "/sign-in",
          consentPage: "/consent",
          scopes: ["openid"],
          allowDynamicClientRegistration: false,
          // Mandatory: Better Auth's default idTokenExpiresIn (36000s) is
          // rejected by Cowboy's <=3600s ID-token lifetime cap.
          idTokenExpiresIn: 300,
          accessTokenExpiresIn: 300,
          // Prevent ordinary signed-in users from creating/mutating OAuth
          // clients even with DCR disabled.
          clientPrivileges: async ({ user }: { user: { id: string } }) =>
            env.allowedAdminUserIds.includes(user.id),
          // Pre-register Cowboy as a static confidential client:
          // - client_id: env.cowboyClientId
          // - token_endpoint_auth_method: "private_key_jwt"
          // - jwks: { keys: [env.cowboyPublicJwk] }
          // - redirect_uris: [`${env.cowboyOrigin}/api/auth/providers/better-auth/callback`]
          // - enable_end_session: true
          // - post_logout_redirect_uris: [`${env.cowboyOrigin}/api/auth/logout/complete`]
          // - backchannel_logout_uri: `${env.cowboyOrigin}/api/auth/providers/better-auth/backchannel-logout`
          // - backchannel_logout_session_required: true
          //
          // Note on Back-Channel Logout delivery:
          // Better Auth locates logout recipients through retained opaque
          // access/refresh token rows and performs a single 5-second attempt.
          // Monitor delivery failures and retain a revocation backstop if
          // prompt upstream session termination is required beyond short token
          // lifetimes.
          //
          // Optional PAR (RFC 9126):
          // Stock Better Auth does not serve POST /oauth2/par out of the box;
          // its `requestUriResolver` consumes deployment-supplied references.
          // If you add a hardened PAR endpoint (authenticating private_key_jwt,
          // checking jti replay, binding to client_id, single-use urn:/https:
          // request_uri with expires_in in 1..=300, and rejecting direct
          // /oauth2/authorize requests for Cowboy), add
          // `pushed_authorization_request_endpoint` to `authentication.json`.
        },
      },
    ],
  };
}
