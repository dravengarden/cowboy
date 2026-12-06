import { useEffect, useState, useSyncExternalStore } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  Stack,
  Typography,
  useTheme,
} from "@mui/material";
import {
  APP_ICON_GROUPS,
  APP_ICONS,
  appearanceStyle,
  appIcon,
  appIconAppearanceAsset,
  appIconAsset,
  appIconInstallPath,
  currentAppIcon,
  DEFAULT_APP_ICON,
  isNativeIconSurface,
  type NativeAppIconState,
  nativeAppIconState,
  selectAppIcon,
  subscribeAppIcon,
} from "./appIcons";

function StylePreview({ id, dark }: { id: string; dark: boolean }): React.JSX.Element {
  return (
    <Stack
      aria-label={`${dark ? "Dark" : "Light"} app icon preview`}
      alignItems="center"
      spacing={1}
      sx={{ flex: 1, minWidth: 0, p: 1.5, borderRadius: 2, bgcolor: "background.paper", border: "1px solid", borderColor: "divider" }}
    >
      <Box component="img" src={appIconAppearanceAsset(id, dark)} alt="" width={64} height={64} sx={{ borderRadius: 1 }} />
      <Typography variant="caption" color="text.secondary">{dark ? "Dark" : "Light"}</Typography>
    </Stack>
  );
}

export function AppIconSettings(): React.JSX.Element {
  const dark = useTheme().palette.mode === "dark";
  const selected = useSyncExternalStore(
    subscribeAppIcon,
    currentAppIcon,
    () => DEFAULT_APP_ICON,
  );
  const [expanded, setExpanded] = useState(false),
    [preview, setPreview] = useState(selected);
  const [groupId, setGroupId] = useState(() =>
    APP_ICON_GROUPS.find((group) =>
      group.styles.some((item) => item.id === selected)
    )?.id ?? "flow"
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [message, setMessage] = useState<string | null>(null);
  const [native, setNative] = useState<NativeAppIconState | null>(null);
  const inNative = isNativeIconSurface();
  useEffect(() => {
    setPreview(selected);
  }, [selected]);
  useEffect(() => {
    if (expanded) {
      void nativeAppIconState().then(setNative).catch(() => setNative(null));
    }
  }, [expanded]);
  const unsupported = inNative &&
    (!native?.supported || !native.available.includes(preview));
  const ios = /iPhone|iPad|iPod/.test(globalThis.navigator?.userAgent ?? "") ||
    (/Mac/.test(globalThis.navigator?.platform ?? "") &&
      globalThis.navigator.maxTouchPoints > 1);
  const apply = async (id: string): Promise<void> => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const themeOnly = inNative &&
        (!native?.supported || !native.available.includes(id));
      await selectAppIcon(id, { themeOnly });
      setPreview(id);
      setMessage(
        themeOnly
          ? "Icon style saved. Use the download below for your system icon controls."
          : inNative
          ? "Home Screen icon updated."
          : "Style saved. Follow the steps below to update your Home Screen icon.",
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not apply this style.",
      );
    } finally {
      setBusy(false);
    }
  };
  const icon = appIcon(preview), style = appearanceStyle(preview);
  return (
    <Stack spacing={1.5} data-app-icon-settings>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box
          component="img"
          src={appIconAppearanceAsset(selected, dark)}
          alt="Current Cowboy icon"
          width={48}
          height={48}
          sx={{ borderRadius: 2 }}
        />
        <Box sx={{ flex: 1 }}>
          <Typography variant="body2">App icon</Typography>
          <Typography variant="caption" color="text.secondary">
            {appearanceStyle(selected).name} · {APP_ICONS.length} color styles
          </Typography>
        </Box>
        <Button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
          {expanded ? "Close" : "Choose"}
        </Button>
      </Stack>
      {expanded && (
        <Stack spacing={2}>
          <Box>
            <Stack
              direction="row"
              alignItems="center"
              spacing={1}
              sx={{ mb: 1 }}
            >
              <Typography variant="subtitle2">
                {style.name} · {icon.number}
              </Typography>
              {preview === DEFAULT_APP_ICON && (
                <Chip size="small" label="Official default" />
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary">
              Choose your icon and tab artwork. Flat 01–25 pairs with
              Flow 26–50. Your UI theme stays the same.
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <StylePreview id={preview} dark={false} />
              <StylePreview id={preview} dark />
            </Stack>
          </Box>
          <Stack
            direction="row"
            spacing={1}
            role="group"
            aria-label="Icon color treatment"
          >
            {APP_ICON_GROUPS.map((group) => (
              <Button
                key={group.id}
                variant={groupId === group.id ? "contained" : "outlined"}
                aria-pressed={groupId === group.id}
                onClick={() => setGroupId(group.id)}
              >
                {group.name} · {group.styles.length}
              </Button>
            ))}
          </Stack>
          {APP_ICON_GROUPS.filter((group) => group.id === groupId).map((
            group,
          ) => (
            <Box key={group.id}>
              <Typography variant="subtitle2">{group.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {group.description}
              </Typography>
              <Box
                role="group"
                aria-label={`${group.name} styles`}
                sx={{
                  display: "grid",
                  gridTemplateColumns: {
                    xs: "repeat(3, minmax(0, 1fr))",
                    sm: "repeat(5, minmax(0, 1fr))",
                  },
                  gap: 0.75,
                  mt: 1,
                }}
              >
                {group.styles.map((item) => (
                  <ButtonBase
                    key={item.id}
                    disabled={busy}
                    aria-label={`${item.name}, icon ${appIcon(item.id).number}`}
                    aria-pressed={preview === item.id}
                    onClick={() => {
                      setPreview(item.id);
                      setError(null);
                      setMessage(null);
                    }}
                    sx={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 0.5,
                      p: 0.5,
                      borderRadius: 2,
                      border: "2px solid",
                      borderColor: preview === item.id
                        ? "primary.main"
                        : "transparent",
                      "&.Mui-focusVisible": {
                        outline: "2px solid",
                        outlineColor: "primary.main",
                      },
                    }}
                  >
                    <Box
                      component="img"
                      src={appIconAppearanceAsset(item.id, dark)}
                      alt=""
                      loading="lazy"
                      width={56}
                      height={56}
                      sx={{
                        borderRadius: 1.5,
                        maxWidth: "100%",
                        height: "auto",
                      }}
                    />
                    <Typography variant="caption" sx={{ fontSize: "0.75rem" }}>
                      {String(appIcon(item.id).number).padStart(2, "0")} ·{" "}
                      {item.name}
                      {item.id === selected ? " ✓" : ""}
                    </Typography>
                    <Box
                      aria-hidden
                      sx={{
                        height: 3,
                        width: 24,
                        borderRadius: 1,
                        bgcolor: item.themeColor,
                      }}
                    />
                  </ButtonBase>
                ))}
              </Box>
            </Box>
          ))}
          {error && <Alert severity="error">{error}</Alert>}
          {message && <Alert severity="success">{message}</Alert>}
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button
              variant="contained"
              disabled={busy || preview === selected ||
                !APP_ICONS.some((item) => item.id === preview)}
              onClick={() => {
                void apply(preview);
              }}
            >
              {busy
                ? "Applying…"
                : unsupported
                ? "Save icon style"
                : "Use this style"}
            </Button>
            <Button
              disabled={busy || selected === DEFAULT_APP_ICON}
              onClick={() => {
                void apply(DEFAULT_APP_ICON);
              }}
            >
              Restore default
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {inNative
              ? (unsupported
                ? "This shell cannot change the Home Screen icon. Update the iOS app or use your system's icon controls where available."
                : "The system applies the Home Screen icon after you choose a style and may show a confirmation.")
              : ios
              ? "iPhone / iPad: open the installation page in Safari, then Share → Add to Home Screen. Existing Home Screen icons do not change automatically."
              : "Installed Chrome apps may show Review app update in the app menu. Other browsers may require adding the app again."}
          </Typography>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {!inNative && (
              <Button
                component="a"
                href={appIconInstallPath(preview)}
                target="_blank"
                rel="noopener"
              >
                Open installation page
              </Button>
            )}
            <Button
              component="a"
              href={appIconAsset(preview, 512)}
              download={`cowboy-${icon.id}.png`}
            >
              Download icon
            </Button>
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}
