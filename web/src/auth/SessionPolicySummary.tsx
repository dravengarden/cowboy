import SecurityRounded from "@mui/icons-material/SecurityRounded";
import { Box, Chip, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import type {
  ProductMe,
  ProductPasskeyServerPolicy,
  ProductSessionServerPolicy,
} from "./authApi";
import {
  configuredSessionProtectionItems,
  currentSessionProtectionItems,
} from "./sessionProtection";

const CARD_SX = {
  border: 1,
  borderColor: "divider",
  borderRadius: 3,
  p: 2,
} as const;

function CurrentProtectionGrid({ rows }: { rows: readonly { label: string; value: string }[] }): React.JSX.Element {
  return (
    <Box
      data-current-session-protection
      sx={{
        display: "grid",
        gap: 1,
        gridTemplateColumns: { xs: "repeat(2, minmax(0, 1fr))", md: "repeat(4, minmax(0, 1fr))" },
      }}
    >
      {rows.map((row) => (
        <Box key={row.label} sx={{ bgcolor: "action.hover", borderRadius: 2, minWidth: 0, px: 1.25, py: 1.1 }}>
          <Typography variant="caption" color="text.secondary">{row.label}</Typography>
          <Typography variant="body2" sx={{ fontWeight: 750, mt: 0.2 }}>{row.value}</Typography>
        </Box>
      ))}
    </Box>
  );
}

export function SessionPolicySummary({
  me,
  passkeys,
  policy,
}: {
  me: ProductMe;
  passkeys: ProductPasskeyServerPolicy | undefined;
  policy: ProductSessionServerPolicy | undefined;
}): React.JSX.Element | null {
  const [serverNowMs, setServerNowMs] = useState(
    me.session_server_now_ms ?? Date.now(),
  );
  useEffect(() => {
    const offset = (me.session_server_now_ms ?? Date.now()) - Date.now();
    let timer = 0;
    const tick = (): void => {
      setServerNowMs(Date.now() + offset);
      timer = globalThis.setTimeout(tick, 60_000);
    };
    tick();
    return () => globalThis.clearTimeout(timer);
  }, [me.session_server_now_ms]);
  if (!policy || !passkeys) return null;
  const currentRows = currentSessionProtectionItems(
    me,
    passkeys,
    policy,
    serverNowMs,
  );
  const configuredRows = configuredSessionProtectionItems(passkeys, policy);
  return (
    <Box sx={CARD_SX} data-product-session-policy>
      <Stack spacing={2}>
        <Stack
          direction="row"
          spacing={1.25}
          alignItems="center"
          justifyContent="space-between"
        >
          <Stack direction="row" spacing={1.1} alignItems="center" minWidth={0}>
            <Box
              sx={{
                alignItems: "center",
                bgcolor: "action.hover",
                borderRadius: 2,
                color: "primary.main",
                display: "flex",
                flex: "0 0 auto",
                height: 40,
                justifyContent: "center",
                width: 40,
              }}
            >
              <SecurityRounded />
            </Box>
            <Box minWidth={0}>
              <Typography variant="subtitle1" sx={{ fontWeight: 750 }}>
                Session protection
              </Typography>
              <Typography variant="body2" color="text.secondary">
                This browser and the Matrix Service policy
              </Typography>
            </Box>
          </Stack>
          <Chip
            size="small"
            color="success"
            variant="outlined"
            label="Signed in"
          />
        </Stack>

        <CurrentProtectionGrid rows={currentRows} />

        <Box>
          <Stack
            direction="row"
            alignItems="baseline"
            justifyContent="space-between"
            spacing={2}
            sx={{ mb: 1 }}
          >
            <Typography variant="subtitle2" sx={{ fontWeight: 750 }}>
              Service settings
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Read-only
            </Typography>
          </Stack>
          <Box
            data-session-service-settings
            sx={{
              display: "grid",
              gap: 1,
              gridTemplateColumns: {
                xs: "repeat(2, minmax(0, 1fr))",
                md: "repeat(3, minmax(0, 1fr))",
              },
            }}
          >
            {configuredRows.map((row) => (
              <Box
                key={row.label}
                sx={{
                  bgcolor: "action.hover",
                  borderRadius: 2,
                  minWidth: 0,
                  px: 1.25,
                  py: 1.05,
                }}
              >
                <Typography variant="caption" color="text.secondary">
                  {row.label}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.2 }}>
                  {row.value}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>

        <Typography variant="caption" color="text.secondary">
          Browser sessions and Passkeys are shown here. Authorized Matrix CLI
          and ACP clients are listed separately; activity never extends the
          Passkey or full sign-in hard deadlines.
        </Typography>
      </Stack>
    </Box>
  );
}


