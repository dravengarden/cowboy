// Small pure parts shared by the Evals sections. Styling stays neutral:
// no verdict colours, only text, position and shape.
import { Box, ButtonBase } from "@mui/material";
import type { ReactNode } from "react";
import type { EvalsDelta, EvalsInterval, EvalsUnit } from "./api/evalsApi";
import { deltaText, formatValue, intervalLabel, reasonLabel } from "./model";
import type { EvalsRead } from "./useEvalsWorkspace";
import { Notice, Stack, StatusGlyph, Tag, Text, useUiTokens } from "../ui/primitives";
import { UI_RADIUS, UI_TYPE, UI_WEIGHT, uiSize } from "../ui/tokens/designTokens";

/** Renders `children(data)` once ready, otherwise a calm status line. */
export function ReadGate<T>({
  read,
  what,
  children,
}: {
  read: EvalsRead<T>;
  what: string;
  children: (data: T) => ReactNode;
}) {
  switch (read.status) {
    case "ready":
      return <>{children(read.data)}</>;
    case "idle":
      return null;
    case "loading":
    case "retrying":
      return (
        <Box role="status" data-evals-read-status={read.status}>
          <Stack direction="row" align="center" gap="xs">
            <StatusGlyph status="running" label={`Reading ${what}`} />
            <Text role="caption" tone="secondary">
              {read.status === "retrying"
                ? `Evals reads are busy; retrying ${what} (attempt ${read.attempt})…`
                : `Reading ${what}…`}
            </Text>
          </Stack>
        </Box>
      );
    case "off":
      return (
        <Notice tone="neutral" compact title="Evals is off">
          This Controller runs with evals mode off. No evaluation data is read.
        </Notice>
      );
    case "forbidden":
      return (
        <Notice tone="neutral" compact title="Operator-only">
          {read.message}
        </Notice>
      );
    case "error":
      return (
        <Notice
          tone="warning"
          compact
          title={`${what[0]?.toUpperCase() ?? ""}${what.slice(1)} unavailable`}
        >
          {read.message}
        </Notice>
      );
  }
}

/** Multi-select pills; each pill is a toggle button. */
export function TogglePills({
  label,
  options,
  selected,
  onToggle,
  compact,
  disabled = [],
}: {
  label: string;
  options: readonly { value: string; label: string }[];
  selected: readonly string[];
  onToggle: (value: string) => void;
  compact: boolean;
  disabled?: readonly string[];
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
        sx={{ display: "flex", flexWrap: "wrap", gap: uiSize(4) }}
      >
        {options.map((option) => {
          const active = selected.includes(option.value);
          return (
            <ButtonBase
              key={option.value}
              aria-pressed={active}
              disabled={disabled.includes(option.value)}
              onClick={() => onToggle(option.value)}
              sx={{
                px: uiSize(compact ? 10 : 8),
                py: uiSize(3),
                minHeight: compact ? 44 : uiSize(28),
                borderRadius: `${UI_RADIUS.control}px`,
                border: `1px solid ${active ? tokens.accent.softBorder : tokens.border.subtle}`,
                bgcolor: active ? tokens.accent.softBg : tokens.surface.panel,
                color: active ? tokens.accent.fg : tokens.text.secondary,
                fontSize: UI_TYPE.sm,
                fontWeight: active ? UI_WEIGHT.strong : UI_WEIGHT.medium,
                "&:hover": { bgcolor: active ? tokens.accent.softBg : tokens.surface.hover },
                "&.Mui-focusVisible": {
                  outline: `2px solid ${tokens.border.focus}`,
                  outlineOffset: -2,
                },
                "&:disabled": { opacity: 0.5 },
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

export function EstimateCell({
  estimate,
  ci,
  reason,
  unit,
}: {
  estimate: number | null;
  ci: EvalsInterval;
  reason: string | null | undefined;
  unit: EvalsUnit;
}) {
  return (
    <Stack gap={0}>
      <Text role="body" weight={UI_WEIGHT.strong} tabular>
        {formatValue(estimate, unit)}
      </Text>
      <Text role="micro" tone="secondary" tabular>
        {estimate === null && reason
          ? `Not estimated: ${reasonLabel(reason)}`
          : intervalLabel(ci, reason, unit)}
      </Text>
    </Stack>
  );
}

export function DeltaCell({
  delta,
  unavailable,
  unit,
}: {
  delta: EvalsDelta | null;
  unavailable: string | null | undefined;
  unit: EvalsUnit;
}) {
  const text = deltaText(delta, unavailable, unit);
  return (
    <Stack gap={0} data-evals-delta>
      <Text role="caption" tabular>
        {text.absolute}
        {text.absoluteCi && ` ${text.absoluteCi}`}
      </Text>
      {text.relative && (
        <Text role="micro" tone="secondary" tabular>
          {text.relative}
          {text.relativeCi && ` ${text.relativeCi}`} relative
        </Text>
      )}
      {text.note && (
        <Text role="micro" tone="secondary">
          {text.note}
        </Text>
      )}
    </Stack>
  );
}

export function LifecycleTag({ lifecycle }: { lifecycle: string }) {
  return lifecycle === "active" ? null : <Tag tone="neutral" label={lifecycle} />;
}

export function OmittedNotice({ text }: { text: string | null }) {
  return text ? (
    <Box data-evals-omitted>
      <Notice tone="neutral" compact title="Partial response">
        {text}
      </Notice>
    </Box>
  ) : null;
}
