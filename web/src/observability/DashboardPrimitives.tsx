import { ContentCopyOutlined } from "@mui/icons-material";
import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import type { PerfHandoffTarget } from "../api/observabilityApi";
import { Action, Stack, Text, useUiTokens } from "../ui/primitives";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";
import type { HandoffActions } from "./useObservabilityDashboard";

export function FilterPills<T extends string>({
  label,
  options,
  value,
  onChange,
  compact,
  disabled = false,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  compact: boolean;
  disabled?: boolean;
}) {
  const tokens = useUiTokens();
  return (
    <Stack gap="xs" sx={{ minWidth: 0 }}>
      <Text role="micro" tone="secondary" weight={UI_WEIGHT.medium}>
        {label}
      </Text>
      <Box
        role="group"
        aria-label={label}
        sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(4), minWidth: 0 }}
      >
        {options.map((option) => {
          const active = option.value === value;
          return (
            <ButtonBase
              key={option.value}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChange(option.value)}
              sx={{
                px: uiSize(compact ? 10 : 8),
                py: uiSize(3),
                minHeight: compact ? 44 : uiSize(28),
                maxWidth: "100%",
                borderRadius: `${UI_RADIUS.control}px`,
                border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
                bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
                color: active ? tokens.accent.fg : tokens.text.secondary,
                fontSize: UI_TYPE.sm,
                fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
                overflowWrap: "anywhere",
                textAlign: "center",
                "&:hover": { bgcolor: active ? tokens.accent.softBg : tokens.surface.hover },
                "&:focus-visible, &.Mui-focusVisible": {
                  outline: `2px solid ${tokens.border.focus}`,
                  outlineOffset: -2,
                },
                "&:disabled": { opacity: 0.55 },
              }}
            >
              {option.label}
            </ButtonBase>
          );
        })}
      </Box>
    </Stack>
  );
}

export function CopyPerfButton({
  target,
  handoff,
  compact,
}: {
  target: PerfHandoffTarget;
  handoff: HandoffActions;
  compact: boolean;
}) {
  const feedback = handoff.copyFeedback?.target.row === target.row ? handoff.copyFeedback : null;
  return (
    <Stack gap="xs" align="flex-start">
      <Action
        variant="subtle"
        density={compact ? "touch" : "comfortable"}
        icon={<ContentCopyOutlined />}
        ariaLabel="Copy /matrix:perf"
        onClick={() => handoff.onCopy(target)}
        sx={{ maxWidth: "100%", whiteSpace: "normal", height: "auto", py: uiSize(4) }}
      >
        Copy /matrix:perf
      </Action>
      {feedback && (
        <Box role="status">
          <Text role="micro" tone={feedback.copied ? "secondary" : "error"}>
            {feedback.copied ? "Copied" : "Copy failed · try again"}
          </Text>
        </Box>
      )}
    </Stack>
  );
}

export function EvidenceCard({ children }: { children: ReactNode }) {
  const tokens = useUiTokens();
  return (
    <Stack
      gap="md"
      sx={{
        p: uiSize(12),
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.panel}px`,
        bgcolor: tokens.surface.panel,
        overflowWrap: "anywhere",
      }}
    >
      {children}
    </Stack>
  );
}
