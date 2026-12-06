import { Box, Button, Stack, Typography } from "@mui/material";
import { useState } from "react";
import { AppIconSettings } from "../../AppIconSettings";
import { ClientUpdateSettings } from "../../ClientUpdateSettings";
import { DEFAULT_FONT_ID, FONT_PRESETS, getFontPreset } from "../../fonts";
import {
  FONT_SCALE_DEFAULT,
  FONT_SCALE_PRESETS,
  PADDING_DEFAULT,
  PADDING_PRESETS,
  setFontScale,
  setFontVariant,
  setPadding,
  useReadingSettings,
} from "../../readingSettings";
import { useReviewSettings, updateReviewSettings } from "../../review/reviewSettings";
import { DEFAULT_REVIEW_SETTINGS, REVIEW_CODE_FONT_SIZES } from "../../review/reviewSettingsModel";
import { useThemeSettings } from "../../ui/themes/runtime";
import { themeById } from "../../ui/themes/registry";
import type { ThemeAppearance } from "../../ui/themes/types";
import type { Mode } from "../../theme";
import { DesktopSettingsChoice, DesktopSettingsRow } from "../DesktopSettingsPrimitives";
import { SettingsCard } from "./SettingsCard";
import {
  LEADER_PANEL_PLACEMENTS,
  setLeaderPanelPlacement,
  useLeaderPanelPlacement,
} from "./leaderPanelPlacement";
import { ThemePicker } from "./ThemePicker";

export function Choices<T extends string | number>({
  values,
  value,
  change,
  label = String,
}: {
  values: readonly T[];
  value: T;
  change: (v: T) => void;
  label?: (v: T) => string;
}) {
  return (
    <Stack direction="row" flexWrap="wrap" gap={0.5}>
      {values.map((v) => (
        <DesktopSettingsChoice
          key={v}
          active={v === value}
          onClick={() => change(v)}
          ariaLabel={label(v)}
        >
          {label(v)}
        </DesktopSettingsChoice>
      ))}
    </Stack>
  );
}

export function Appearance({
  themeMode,
  onSetThemeMode,
}: {
  themeMode: Mode;
  onSetThemeMode: (m: Mode) => void;
}) {
  const placement = useLeaderPanelPlacement();
  const reading = useReadingSettings();
  const review = useReviewSettings();
  const theme = useThemeSettings();
  const [picker, setPicker] = useState<ThemeAppearance | null>(null);
  return (
    <Stack spacing={1}>
      <SettingsCard title="Theme and reading" shortcut="A" initiallyOpen>
        <DesktopSettingsRow
          shortcut="T"
          label="Theme mode"
          description="System or fixed appearance"
          onReset={() => onSetThemeMode("system")}
        >
          <Choices
            values={["system", "dark", "light"] as const}
            value={themeMode}
            change={onSetThemeMode}
          />
        </DesktopSettingsRow>
        {(["dark", "light"] as const).map((group) => (
          <DesktopSettingsRow
            key={group}
            shortcut={group === "dark" ? "B" : "C"}
            label={group === "dark" ? "Dark theme" : "Light theme"}
            description="Preview and select a palette"
          >
            <Button data-settings-choice onClick={() => setPicker(group)}>
              {themeById(group === "dark" ? theme.darkThemeId : theme.lightThemeId)?.name} ›
            </Button>
          </DesktopSettingsRow>
        ))}
        <DesktopSettingsRow
          shortcut="F"
          label="Reading font"
          description="Transcript prose"
          onReset={() => setFontVariant(DEFAULT_FONT_ID)}
        >
          <Choices
            values={FONT_PRESETS.map((p) => p.id)}
            value={reading.fontVariant}
            change={setFontVariant}
            label={(id) => getFontPreset(id).label}
          />
        </DesktopSettingsRow>
        <Typography sx={{ fontFamily: getFontPreset(reading.fontVariant).stack, px: 2 }}>
          Make the common path fast. 阅读输出时，密度、节奏和字形会立即反映在这里。
        </Typography>
        <DesktopSettingsRow
          shortcut="Z"
          label="Font scale"
          description="Application text"
          onReset={() => setFontScale(FONT_SCALE_DEFAULT)}
        >
          <Choices
            values={FONT_SCALE_PRESETS.filter((v) => v <= 1)}
            value={reading.fontScale}
            change={setFontScale}
            label={(v) => `${Math.round(v * 100)}%`}
          />
        </DesktopSettingsRow>
        <DesktopSettingsRow
          shortcut="S"
          label="Code font size"
          description="Code and diff text"
          onReset={() =>
            updateReviewSettings({ codeFontSize: DEFAULT_REVIEW_SETTINGS.codeFontSize })
          }
        >
          <Choices
            values={REVIEW_CODE_FONT_SIZES}
            value={review.codeFontSize}
            change={(codeFontSize) => updateReviewSettings({ codeFontSize })}
            label={(v) => `${v}px`}
          />
        </DesktopSettingsRow>
        <DesktopSettingsRow
          shortcut="P"
          label="Padding"
          description="Transcript side gutter"
          onReset={() => setPadding(PADDING_DEFAULT)}
        >
          <Choices
            values={PADDING_PRESETS}
            value={reading.padding}
            change={setPadding}
            label={(v) => `${v}px`}
          />
        </DesktopSettingsRow>
        <DesktopSettingsRow
          shortcut="Q"
          label="Leader panel"
          description="Which-key panel placement"
          onReset={() => setLeaderPanelPlacement("bottom-right")}
        >
          <Choices
            values={LEADER_PANEL_PLACEMENTS}
            value={placement}
            change={setLeaderPanelPlacement}
            label={(v) => v.replaceAll("-", " ")}
          />
        </DesktopSettingsRow>
      </SettingsCard>
      <SettingsCard title="App icon" shortcut="I">
        <AppIconSettings />
      </SettingsCard>
      <SettingsCard title="Web update" shortcut="W">
        <Box>
          <ClientUpdateSettings />
        </Box>
      </SettingsCard>
      {picker && <ThemePicker appearance={picker} onClose={() => setPicker(null)} />}
    </Stack>
  );
}
