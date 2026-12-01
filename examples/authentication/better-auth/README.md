# Better Auth Authentication Provider

This package connects Cowboy to a self-hosted **Better Auth** (`v1.7+` with
`@better-auth/oauth-provider` and `jwt`) deployment over strict OpenID Connect.
It is optional and can coexist alongside `cardea`, `password`, `google`, or
`apple` mapped to the same Cowboy local account.

## Security profile

- **Minimal claims**: requests only `["openid"]` and maps Better Auth's
  immutable user ID (`sub`), never an email address.
- **No static client secret**: locked to `private_key_jwt_ed25519` (RFC 7523)
  and `EdDSA` (Ed25519) ID tokens and logout tokens verified via HTTPS JWKS.
- **Fresh authentication for step-up**: sends `max_age=0`; Cowboy enforces
  `auth_time` presence when `max_age` is declared and requires a recent verified
  `auth_time` (or fresh local Cowboy Passkey) before granting step-up for
  sensitive operations.
- **RFC 9207 issuer check**: Cowboy validates the `iss` parameter whenever
  present on GET and `form_post` callbacks and rejects duplicate or mismatched
  issuers (while preserving compatibility for providers that omit `iss`).
- **No default `admin_account` mapping**: `runtime.example.json` intentionally
  omits `admin_account` so `/admin` stays isolated as the break-glass plane and
  cannot be evicted or left out of sync across federated providers.
- **Stock Better Auth compatibility (no forced PAR)**: stock Better Auth does
  not serve `POST /oauth2/par` (its `requestUriResolver` consumes references
  from a deployment-supplied PAR endpoint). If you deploy a hardened PAR
  endpoint that validates `private_key_jwt`, rejects `jti` replay, issues a
  single-use `urn:`/`https:` `request_uri` with `expires_in` in `1..=300`, and
  blocks direct `/oauth2/authorize` calls for Cowboy, add
  `pushed_authorization_request_endpoint` to `authentication.json` before
  packaging.

## Private JWK format (important)

Cowboy's Ed25519 client private JWK parser rejects unknown fields. The protected
mode-`0600` file referenced by `private_key_file` must contain **exactly** these
four fields (do **not** include `kid`, `use`, or `alg` inside the private key
file):

```json
{
  "kty": "OKP",
  "crv": "Ed25519",
  "x": "<base64url-32-byte-public-key>",
  "d": "<base64url-32-byte-private-seed>"
}
```

Put the matching key ID in `oidc.client_authentication.key_id` in
`COWBOY_AUTH_CONFIG` and in the public JWK (`kty`, `crv`, `x`, `kid`, `use`,
`alg`) registered for the Cowboy client in Better Auth.

## Deployment and packaging steps

Because Cowboy binds OIDC issuer and endpoint URLs into the signed
`.cowboy-plugin` artifact (never trusting runtime discovery), each self-hosted
Better Auth domain must build and sign its own package:

1. Deploy a hardened Better Auth instance (see
   [`better-auth.config.example.ts`](better-auth.config.example.ts) for the
   mandatory settings, including `idTokenExpiresIn: 300`, `EdDSA` JWKS,
   `disabledPaths: ["/token"]`, `disableSettingJwtHeader: true`, disabled open
   sign-up/DCR, restricted `clientPrivileges`, disabled implicit account
   linking, `enable_end_session: true`, and Back-Channel Logout).
2. Copy this directory, replace `https://auth.example.com` in
   `authentication.json` with your exact HTTPS Better Auth origin, set your
   trusted `publisher` in `plugin.json`, and package + sign with
   `cowboy-plugin-pack` (producing `.cowboy-plugin`, `.release.json`, and
   `.hostbundle.json`).
3. Publish all three files into your Cowboy Plugin Catalog and record the exact
   composite `artifact_digest`.
4. Add the `runtime.example.json` entry into `providers[]` in your protected
   mode-`0600` `COWBOY_AUTH_CONFIG` (`dravengarden.cowboy.authentication/v2`).
   To run **Cardea and Better Auth together** (with optional `password`), list
   both in `providers[]` and set `login_method_order`, for example:

   ```json
   "login_method_order": ["cardea", "better-auth", "password"]
   ```

5. If using `source_policy: "catalog_only"` in `COWBOY_PLUGIN_HOST_CONFIG`,
   ensure every configured provider (including signed `cardea` rather than
   legacy `COWBOY_CARDEA_OIDC_CONFIG`) and any enabled local hosts match your
   deployment's security ownership mode, then validate before restarting with:

   ```bash
   cowboy serve --check-plugin-hosts ...
   ```

## Operational notes

- **RP-initiated logout**: register `enable_end_session: true` and the exact
  `post_logout_redirect_uris: ["https://<cowboy-origin>/api/auth/logout/complete"]`
  in Better Auth. Cowboy clears its local session before redirecting, and
  `/api/auth/logout/complete` is redirect-only so a delayed return never clears
  a newer Cardea or Password cookie.
- **Back-Channel Logout window and `sid` verification**: Verify that your
  Better Auth deployment includes `sid` in issued ID tokens when
  `backchannel_logout_session_required: true` is configured so sid-scoped
  logout tokens match Cowboy's stored sessions. Better Auth resolves
  back-channel recipients through retained opaque access/refresh token rows and
  makes one 5-second delivery attempt; monitor delivery failures and pair with
  local session deadlines or an administrative revocation backstop if immediate
  upstream termination is required.
