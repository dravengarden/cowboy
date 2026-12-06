import { Box, Button, Dialog, Stack, TextField, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { THEMES } from "../../ui/themes/registry";
import {
  previewTheme,
  setThemeForAppearance,
  useThemeSettings,
  setThemeMode,
} from "../../ui/themes/runtime";
import { CloseAction } from "../../ui/workbench/CloseAction";
import { tokenVar } from "../../ui/themes/variables";
import type { ThemeAppearance } from "../../ui/themes/types";

export function ThemePicker({
  appearance,
  onClose,
}: {
  appearance: ThemeAppearance;
  onClose: () => void;
}) {
  const settings = useThemeSettings();
  const [mode, setMode] = useState(settings.mode);
  const [group, setGroup] = useState(appearance);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(
    group === "dark" ? settings.darkThemeId : settings.lightThemeId,
  );
  const themes = THEMES.filter(
    (t) => t.appearance === group && t.name.toLowerCase().includes(query.toLowerCase()),
  );
  const active = themes.find((t) => t.id === cursor) ?? themes[0];
  useEffect(() => {
    previewTheme(active?.id ?? null);
    return () => previewTheme(null);
  }, [active?.id]);
  function commit() {
    if (active) {
      setThemeMode(mode);
      setThemeForAppearance(group, active.id);
      onClose();
    }
  }
  function switchGroup() {
    setGroup(group === "dark" ? "light" : "dark");
    setQuery("");
  }
  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="md"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Tab") {
          event.preventDefault();
          switchGroup();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const index = themes.indexOf(active!);
          const next =
            themes[
              Math.max(0, Math.min(themes.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))
            ];
          if (next) setCursor(next.id);
        } else if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
      }}
    >
      <Stack spacing={2} p={2} data-desktop-modal-keys="own">
        <Stack direction="row" justifyContent="space-between">
          <Typography variant="h6">Theme picker</Typography>
          <CloseAction subject="theme picker" onClick={onClose} />
        </Stack>
        <Stack direction="row" gap={1}>
          {(["system", "dark", "light"] as const).map((value) => (
            <Button
              key={value}
              aria-pressed={mode === value}
              onClick={() => {
                setMode(value);
                if (value !== "system") setGroup(value);
              }}
            >
              {value}
            </Button>
          ))}
        </Stack>
        <Stack direction="row">
          <Button onClick={() => setGroup("dark")} aria-pressed={group === "dark"}>
            Dark
          </Button>
          <Button onClick={() => setGroup("light")} aria-pressed={group === "light"}>
            Light
          </Button>
        </Stack>
        <TextField
          autoFocus
          size="small"
          label="Filter themes"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
          <Stack sx={{ maxHeight: 360, overflow: "auto" }}>
            {themes.map((t) => (
              <Button
                key={t.id}
                aria-pressed={active?.id === t.id}
                onMouseEnter={() => setCursor(t.id)}
                onFocus={() => setCursor(t.id)}
                onClick={() => {
                  setThemeMode(mode);
                  setThemeForAppearance(group, t.id);
                  onClose();
                }}
                sx={{
                  justifyContent: "space-between",
                  bgcolor: active?.id === t.id ? "action.selected" : undefined,
                }}
              >
                {t.name}
                <Stack direction="row">
                  {[
                    t.palette.canvas,
                    t.palette.accent,
                    t.palette.success,
                    t.palette.warning,
                    t.palette.error,
                  ].map((color, i) => (
                    <Box key={i} sx={{ bgcolor: color, width: 12, height: 14 }} />
                  ))}
                </Stack>
              </Button>
            ))}
          </Stack>
          <Stack
            spacing={1}
            sx={{ bgcolor: "background.default", p: 2, border: 1, borderColor: "divider" }}
          >
            <Typography>Specimen · 阅读 Aa</Typography>
            <Box component="code" sx={{ color: tokenVar("syntax.keyword") }}>
              const answer = 42;
            </Box>
            <Typography color="success.main">+ connected</Typography>
            <Typography color="error.main">− disconnected</Typography>
            <Box component="code">$ cowboy status</Box>
            <Button variant="outlined">Enter · Focus</Button>
            <Box sx={{ bgcolor: "action.selected" }}>Selected text</Box>
          </Stack>
        </Box>
        <Button onClick={commit} disabled={!active}>
          Keep theme · Enter
        </Button>
      </Stack>
    </Dialog>
  );
}
