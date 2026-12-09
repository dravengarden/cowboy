import {
  Check,
  Close,
  ContentCopy,
  VisibilityOffOutlined,
  VisibilityOutlined,
} from "@mui/icons-material";
import {
  Box,
  Button,
  ButtonBase,
  Dialog,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { ProductAccountMenu } from "../auth/ProductAccountMenu";
import { ProductAccountSecurity } from "../auth/ProductAccountSecurity";
import { FONT_PRESETS } from "../fonts";
import {
  FONT_SCALE_PRESETS,
  nearestPreset,
  setFontScale,
  setFontVariant,
  useReadingSettings,
} from "../readingSettings";
import { desktopSize } from "../surface/desktopSize";
import { type Mode, useThemeMode } from "../theme";

export function SetupReference(
  { href, label }: { href: string; label: string },
): React.JSX.Element {
  if (!href) {
    return <Button disabled variant="text">{label} · Coming soon</Button>;
  }
  return (
    <Button href={href} target="_blank" rel="noreferrer" variant="text">
      {label}
    </Button>
  );
}

export function CopyBlock({
  label,
  value,
  hint,
  secret = false,
}: {
  label: string;
  value: string;
  hint: string;
  secret?: boolean;
}): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const displayedValue = secret && !revealed ? maskSecret(value) : value;
  return (
    <Stack spacing={0.75}>
      <Stack direction="row" alignItems="center" justifyContent="space-between">
        <Typography variant="subtitle2" sx={{ fontWeight: 650 }}>
          {label}
        </Typography>
        <Stack direction="row" spacing={0.25}>
          {secret
            ? (
              <IconButton
                aria-label={revealed
                  ? "Hide enrollment token"
                  : "Show enrollment token"}
                size="small"
                onClick={(): void => setRevealed((value) => !value)}
              >
                {revealed
                  ? <VisibilityOffOutlined fontSize="small" />
                  : <VisibilityOutlined fontSize="small" />}
              </IconButton>
            )
            : null}
          <IconButton
            aria-label={`Copy ${label.toLowerCase()}`}
            size="small"
            onClick={(): void => {
              void navigator.clipboard.writeText(value).then(() => {
                setCopied(true);
                globalThis.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied
              ? <Check fontSize="small" />
              : <ContentCopy fontSize="small" />}
          </IconButton>
        </Stack>
      </Stack>
      <Box
        sx={{
          border: 1,
          borderColor: "divider",
          borderRadius: 2,
          bgcolor: "action.hover",
          px: 1.5,
          py: 1.25,
        }}
      >
        <Typography
          component="pre"
          sx={{
            m: 0,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: "0.8125rem",
            lineHeight: 1.5,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {displayedValue}
        </Typography>
      </Box>
      <Typography color="text.secondary" sx={{ fontSize: desktopSize(13) }}>
        {hint}
      </Typography>
    </Stack>
  );
}

function maskSecret(value: string): string {
  const visible = Math.min(4, value.length);
  return `${"*".repeat(value.length - visible)}${value.slice(-visible)}`;
}

export function Choice({
  active,
  onClick,
  children,
  ariaLabel,
  wide,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  ariaLabel: string;
  wide?: boolean;
}): React.JSX.Element {
  return (
    <ButtonBase
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={onClick}
      sx={{
        minHeight: 40,
        px: 1.25,
        py: 0.75,
        gridColumn: wide ? "1 / -1" : undefined,
        borderRadius: 1.5,
        border: 1,
        borderColor: active ? "primary.main" : "divider",
        bgcolor: active ? "action.selected" : "background.paper",
        color: active ? "primary.main" : "text.primary",
        fontSize: "0.875rem",
        fontWeight: active ? 700 : 500,
        justifyContent: "center",
        textAlign: "center",
        transition: "background-color 120ms ease, border-color 120ms ease",
        "&:hover": { bgcolor: "action.hover", borderColor: "var(--cb-accent-border)" },
      }}
    >
      {children}
    </ButtonBase>
  );
}

export function SetupSettings({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}): React.JSX.Element {
  const { mode, setMode } = useThemeMode();
  const reading = useReadingSettings();
  const themes: Mode[] = ["system", "light", "dark"];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      scroll="paper"
      slotProps={{
        paper: {
          sx: {
            borderRadius: { xs: 0, sm: 3 },
            m: { xs: 0, sm: 2 },
            maxHeight: { xs: "100%", sm: "calc(100% - 64px)" },
            height: { xs: "100%", sm: "auto" },
          },
        },
      }}
    >
      <Box sx={{ px: 3, pt: 2.5, pb: 4 }}>
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ mb: 1 }}
        >
          <Typography
            sx={{ fontWeight: 700, fontSize: "1.25rem", letterSpacing: -0.4 }}
          >
            Settings
          </Typography>
          <IconButton aria-label="Close settings" onClick={onClose}>
            <Close />
          </IconButton>
        </Stack>
        <Typography color="text.secondary" sx={{ mb: 3, fontSize: desktopSize(14) }}>
          Appearance and account only. Session, Provider, and machine settings
          appear after a computer is connected.
        </Typography>
        <Stack spacing={3.5}>
          <Stack spacing={1.25}>
            <Typography
              variant="overline"
              color="text.secondary"
              sx={{ letterSpacing: "0.08em" }}
            >
              Appearance
            </Typography>
            <Typography variant="subtitle2">Theme</Typography>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                gap: 0.75,
              }}
            >
              {themes.map((choice) => (
                <Choice
                  key={choice}
                  active={mode === choice}
                  onClick={(): void => setMode(choice)}
                  ariaLabel={`${choice} theme`}
                >
                  {choice.charAt(0).toUpperCase() + choice.slice(1)}
                </Choice>
              ))}
            </Box>
            <Typography variant="subtitle2" sx={{ pt: 1 }}>Typeface</Typography>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                gap: 0.75,
              }}
            >
              {FONT_PRESETS.map((preset, index) => (
                <Choice
                  key={preset.id}
                  active={reading.fontVariant === preset.id}
                  onClick={(): void => setFontVariant(preset.id)}
                  ariaLabel={`${preset.label} typeface`}
                  wide={index === FONT_PRESETS.length - 1 &&
                    FONT_PRESETS.length % 2 === 1}
                >
                  <Typography
                    component="span"
                    sx={{ fontFamily: preset.stack, fontSize: "0.9rem" }}
                    noWrap
                  >
                    {preset.label}
                  </Typography>
                </Choice>
              ))}
            </Box>
            <Typography variant="subtitle2" sx={{ pt: 1 }}>Size</Typography>
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                gap: 0.75,
              }}
            >
              {FONT_SCALE_PRESETS.map((value) => (
                <Choice
                  key={value}
                  active={nearestPreset(
                    reading.fontScale,
                    FONT_SCALE_PRESETS,
                  ) === value}
                  onClick={(): void => setFontScale(value)}
                  ariaLabel={`${Math.round(value * 100)} percent font size`}
                >
                  {Math.round(value * 100)}%
                </Choice>
              ))}
            </Box>
          </Stack>
          <Stack spacing={1.25}>
            <Typography
              variant="overline"
              color="text.secondary"
              sx={{ letterSpacing: "0.08em" }}
            >
              Account
            </Typography>
            <ProductAccountSecurity />
            <ProductAccountMenu />
          </Stack>
        </Stack>
      </Box>
    </Dialog>
  );
}


