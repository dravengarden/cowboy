import React, { useState } from "react";
import { Box, Button, Stack, Typography } from "@mui/material";
import preview from "../../../.storybook/preview";
import {
  DesktopPanel,
  PasskeyReauthLock,
  ProductLoginPage,
} from "@cowboy/web/components";
import type { ProductMe, ProductOidcProvider } from "@cowboy/web/auth/authApi";

const DEMO_PROVIDERS: ProductOidcProvider[] = [
  {
    id: "cardea",
    display_name: "Cardea",
    button_label: "Continue with Cardea",
    start_url: "/api/auth/oidc/cardea/start",
    provider_logout_supported: true,
  },
  {
    id: "better-auth",
    display_name: "Better Auth",
    button_label: "Continue with Better Auth",
    start_url: "/api/auth/oidc/better-auth/start",
    provider_logout_supported: true,
  },
];

const DEMO_LOCKED_ME: ProductMe = {
  user_id: "usr-draven",
  account: "draven",
  role: "owner",
  auth_enabled: true,
  primary_auth_method: "cardea",
  passkey_count: 2,
  passkey_reauth_enabled: true,
  passkey_reauth_required: true,
  passkey_reauth_due_at_ms: Date.now() - 60_000,
};

function ProductLoginDemo() {
  const [note, setNote] = useState("Interactive real ProductLoginPage (Cardea + Better Auth + Password)");
  return (
    <Box sx={{ minHeight: "100dvh", bgcolor: "background.default", position: "relative" }}>
      <Box sx={{ position: "fixed", top: 10, right: 14, zIndex: 10 }}>
        <Typography variant="caption" color="primary.main" fontWeight={600}>
          {note}
        </Typography>
      </Box>
      <ProductLoginPage
        setupRequired={false}
        setupPending={false}
        providers={DEMO_PROVIDERS}
        passwordEnabled
        loginMethodOrder={["cardea", "better-auth", "password"]}
        onAuthed={(me) => setNote(`Signed in as ${me.account}`)}
      />
    </Box>
  );
}

function PasskeyLockDemo() {
  const [locked, setLocked] = useState(true);
  const [note, setNote] = useState("Viewing lock active — PasskeyReauthLock covers the workspace");

  return (
    <Box sx={{ p: 3, minHeight: "100dvh", bgcolor: "background.default" }}>
      <DesktopPanel
        label="PasskeyReauthLock"
        description="Real Cowboy viewing-lock gate shown when passkey re-authentication is overdue"
        actions={
          <Button size="small" variant="contained" onClick={() => { setLocked(true); setNote("Re-armed viewing lock"); }}>
            Lock Workspace
          </Button>
        }
      >
        <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pt: 1 }}>
          {note}
        </Typography>
      </DesktopPanel>

      {locked && (
        <PasskeyReauthLock
          me={DEMO_LOCKED_ME}
          onUnlocked={() => {
            setLocked(false);
            setNote("Unlocked workspace via Passkey");
          }}
          onSignOut={async () => {
            setLocked(false);
            setNote("Signed out from viewing lock");
          }}
        />
      )}
    </Box>
  );
}

const meta = preview.meta({
  title: "Cowboy/Auth/Login & Passkey Lock",
  parameters: { layout: "fullscreen" },
});

export const ProductLogin = meta.story({
  name: "Product Login",
  parameters: {
    appleDevice: { defaults: { device: "desktop", chrome: false, theme: "dark" } },
  },
  render: () => <ProductLoginDemo />,
});

export const PasskeyLock = meta.story({
  name: "Passkey Viewing Lock",
  parameters: {
    appleDevice: { defaults: { device: "desktop", chrome: false, theme: "dark" } },
  },
  render: () => <PasskeyLockDemo />,
});
