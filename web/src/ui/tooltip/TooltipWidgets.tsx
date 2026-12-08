import { Box } from "@mui/material";
import type { ReactNode } from "react";
import { UI_FONT_FAMILY, UI_TYPE, UI_WEIGHT, uiSize, type UiTone } from "../tokens/designTokens";
import { useUiTokens } from "../primitives/useUiTokens";
import {
  TooltipCard,
  TooltipCodeBlock,
  TooltipFooter,
  TooltipHeader,
  TooltipKeycaps,
  TooltipKvList,
  TooltipMetaRow,
  TooltipMeter,
  TooltipSection,
  TooltipTag,
  type TooltipHeaderProps,
  type TooltipKeys,
  type TooltipKvRow,
  type TooltipMeterProps,
} from "./TooltipPrimitives";

export interface ActionTooltipWidgetProps {
  title: ReactNode;
  shortcut?: TooltipKeys | undefined;
  detail?: ReactNode;
  status?: { label: string; tone?: UiTone | undefined } | undefined;
}

export function ActionTooltipWidget({ title, shortcut, detail, status }: ActionTooltipWidgetProps) {
  return (
    <TooltipCard>
      <TooltipHeader
        title={title}
        subtitle={detail}
        trailing={shortcut != null ? <TooltipKeycaps keys={shortcut} /> : undefined}
      />
      {status && (
        <TooltipSection>
          <TooltipMetaRow>
            <TooltipTag tone={status.tone}>{status.label}</TooltipTag>
          </TooltipMetaRow>
        </TooltipSection>
      )}
    </TooltipCard>
  );
}

export interface EntityTooltipWidgetProps extends TooltipHeaderProps {
  rows?: readonly TooltipKvRow[] | undefined;
  tags?: ReactNode;
  footer?: ReactNode;
  shortcut?: TooltipKeys | undefined;
}

export function EntityTooltipWidget({
  rows = [],
  tags,
  footer,
  shortcut,
  ...header
}: EntityTooltipWidgetProps) {
  return (
    <TooltipCard>
      <TooltipHeader {...header} />
      {(rows.length > 0 || tags != null) && (
        <TooltipSection divider>
          <TooltipKvList rows={rows} />
          {tags != null && <TooltipMetaRow>{tags}</TooltipMetaRow>}
        </TooltipSection>
      )}
      {(footer != null || shortcut != null) && (
        <TooltipFooter shortcut={shortcut}>{footer}</TooltipFooter>
      )}
    </TooltipCard>
  );
}

export interface MetricTooltipWidgetProps extends TooltipHeaderProps {
  primary: ReactNode;
  primaryLabel?: ReactNode;
  primaryTone?: UiTone | undefined;
  meters?: readonly TooltipMeterProps[] | undefined;
  rows?: readonly TooltipKvRow[] | undefined;
  footer?: ReactNode;
  shortcut?: TooltipKeys | undefined;
}

export function MetricTooltipWidget({
  primary,
  primaryLabel,
  primaryTone,
  meters = [],
  rows = [],
  footer,
  shortcut,
  ...header
}: MetricTooltipWidgetProps) {
  const tokens = useUiTokens();
  return (
    <TooltipCard>
      <TooltipHeader {...header} />
      <TooltipSection divider>
        <Box sx={{ display: "flex", alignItems: "baseline", gap: uiSize(6), flexWrap: "wrap" }}>
          <Box
            component="span"
            sx={{
              fontSize: UI_TYPE.xl,
              fontFamily: UI_FONT_FAMILY.mono,
              fontWeight: UI_WEIGHT.heading,
              fontVariantNumeric: "tabular-nums",
              color: primaryTone ? tokens.tones[primaryTone].fg : tokens.text.primary,
            }}
          >
            {primary}
          </Box>
          {primaryLabel != null && (
            <Box component="span" sx={{ color: tokens.text.muted }}>
              {primaryLabel}
            </Box>
          )}
        </Box>
        {meters.map((meter, index) => (
          <TooltipMeter key={`${meter.label}-${index}`} {...meter} />
        ))}
      </TooltipSection>
      {rows.length > 0 && (
        <TooltipSection divider>
          <TooltipKvList rows={rows} />
        </TooltipSection>
      )}
      {(footer != null || shortcut != null) && (
        <TooltipFooter shortcut={shortcut}>{footer}</TooltipFooter>
      )}
    </TooltipCard>
  );
}

export interface StatusDiagnosticWidgetProps {
  title: ReactNode;
  tone: "info" | "warning" | "error" | "success";
  reason?: ReactNode;
  node?: string | undefined;
  timing?: ReactNode;
  rows?: readonly TooltipKvRow[] | undefined;
  snippet?: string | undefined;
}

export function StatusDiagnosticWidget({
  title,
  tone,
  reason,
  node,
  timing,
  rows = [],
  snippet,
}: StatusDiagnosticWidgetProps) {
  const details: TooltipKvRow[] = [
    ...(reason != null ? [{ label: "Reason", value: reason }] : []),
    ...(node ? [{ label: "Node", value: node }] : []),
    ...(timing != null ? [{ label: "Timing", value: timing }] : []),
    ...rows,
  ];
  return (
    <TooltipCard>
      <TooltipHeader title={title} tone={tone} />
      {(details.length > 0 || snippet != null) && (
        <TooltipSection divider>
          <TooltipKvList rows={details} />
          {snippet != null && <TooltipCodeBlock code={snippet} />}
        </TooltipSection>
      )}
    </TooltipCard>
  );
}

export interface ShortcutGroupWidgetProps {
  title: ReactNode;
  actions: readonly { label: string; keys: TooltipKeys }[];
  scope?: ReactNode;
}

export function ShortcutGroupWidget({ title, actions, scope }: ShortcutGroupWidgetProps) {
  return (
    <TooltipCard>
      <TooltipHeader title={title} />
      <TooltipSection divider>
        <TooltipKvList
          rows={actions.map(({ label, keys }) => ({
            label,
            value: <TooltipKeycaps keys={keys} />,
          }))}
        />
      </TooltipSection>
      {scope != null && <TooltipFooter>{scope}</TooltipFooter>}
    </TooltipCard>
  );
}
