import { ScrollEdges } from "@cowboy/app-shell";
import { Check, ContentCopy } from "@mui/icons-material";
import {
  Box,
  CircularProgress,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { desktopSize, glyphSize } from "../surface/desktopSize";
import { usageActivityAgents } from "../usageHostMap";
import {
  type DiagnosticLogAgent,
  type DiagnosticLogDetail,
  type DiagnosticLogKind,
  type DiagnosticLogSeverity,
  type DiagnosticLogState,
} from "../diagnosticLogs";
import type { FilterChipOption } from "../ObservabilityFilters";

export const SEVERITY_ACCENT: Record<
  DiagnosticLogSeverity,
  (theme: import("@mui/material").Theme) => string
> = {
  critical: (theme) => theme.palette.mode === "dark" ? "#ff4d6d" : "#c9184a",
  error: (theme) => theme.palette.mode === "dark" ? "#ff8a65" : "#c2410c",
  warning: (theme) => theme.palette.warning.main,
  info: (theme) => theme.palette.info.main,
};

export const KIND_OPTIONS: readonly FilterChipOption<DiagnosticLogKind>[] = [
  { value: "session_error", label: "Session", color: "error" },
  { value: "provider_error", label: "Provider", color: "warning" },
  { value: "cache_anomaly", label: "Cache", color: "secondary" },
  { value: "automation", label: "Automation", color: "info" },
];
export const SEVERITY_OPTIONS: readonly FilterChipOption<DiagnosticLogSeverity>[] = [
  { value: "critical", label: "Critical", accent: SEVERITY_ACCENT.critical },
  { value: "error", label: "Error", accent: SEVERITY_ACCENT.error },
  { value: "warning", label: "Warning", color: "warning" },
  { value: "info", label: "Info", color: "info" },
];
export const STATE_OPTIONS: readonly FilterChipOption<DiagnosticLogState>[] = [
  { value: "active", label: "Active", color: "error" },
  { value: "failed", label: "Failed", color: "error" },
  { value: "recovered", label: "Recovered", color: "success" },
  { value: "succeeded", label: "Succeeded", color: "success" },
  { value: "observed", label: "Observed", color: "secondary" },
  { value: "retrying", label: "Retrying", color: "warning" },
  { value: "scheduled", label: "Scheduled", color: "info" },
  { value: "started", label: "Started", color: "info" },
  { value: "unknown", label: "Unknown", color: "warning" },
  { value: "cancelled", label: "Cancelled" },
];
export const AGENT_OPTION_COLORS = ["info", "secondary", "primary"] as const;

export function agentOptions(): FilterChipOption<DiagnosticLogAgent>[] {
  return usageActivityAgents().map((agent, index) => ({
    value: agent.id,
    label: agent.label,
    color: AGENT_OPTION_COLORS[index % AGENT_OPTION_COLORS.length]!,
  }));
}

export function optionLabel<T extends string>(
  options: readonly FilterChipOption<T>[],
  value: T,
): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

export function time(value: number): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(value));
}

export function shortRef(value: string): string {
  return value.length <= 20 ? value : `${value.slice(0, 9)}…${value.slice(-8)}`;
}

function detailEvidence(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function LogEvidenceDisclosure({ evidence }: { evidence: unknown }): React.JSX.Element {
  return (
    <Box component="details">
      <Typography component="summary" variant="caption" color="text.secondary" sx={{ cursor: "pointer" }}>
        Structured evidence
      </Typography>
      <Box
        component="pre"
        sx={{
          m: 0,
          mt: 0.6,
          p: 1.25,
          maxHeight: 280,
          overflow: "auto",
          border: 1,
          borderColor: "divider",
          borderRadius: 1.5,
          bgcolor: "action.hover",
          fontSize: "0.68rem",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {detailEvidence(evidence)}
        <ScrollEdges />
      </Box>
    </Box>
  );
}

export function LogDetail({
  state,
  copiedKey,
  onCopy,
}: {
  state: { loading: boolean; value?: DiagnosticLogDetail; error?: string };
  copiedKey: string | null;
  onCopy: (key: string, value: string) => void;
}): React.JSX.Element {
  if (state.loading) {
    return (
      <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 1 }}>
        <CircularProgress size={desktopSize(15)} />
        <Typography variant="caption" color="text.secondary">
          Loading detail…
        </Typography>
      </Stack>
    );
  }
  if (state.error || !state.value) {
    return (
      <Typography variant="caption" color="error.main">
        {state.error ?? "Detail unavailable"}
      </Typography>
    );
  }
  return (
    <Stack spacing={1.5} sx={{ pt: 1.25 }}>
      {state.value.sections.map((section) => (
        <Stack
          key={section.title}
          data-diagnostic-detail-section={section.title}
          spacing={0.25}
        >
          <Typography
            variant="overline"
            color="text.secondary"
            sx={{
              display: "block",
              px: 0.25,
              fontWeight: 700,
              letterSpacing: "0.08em",
            }}
          >
            {section.title}
          </Typography>
          <Box
            sx={{
              borderTop: 1,
              borderBottom: 1,
              borderColor: "divider",
            }}
          >
            {section.fields.map((field, index) => {
              const copyKey = `${
                state.value?.id ?? "detail"
              }:${section.title}:${field.label}`;
              return (
                <Box
                  key={`${section.title}:${field.label}`}
                  data-diagnostic-detail-field={field.label}
                  sx={{
                    minWidth: 0,
                    display: "grid",
                    gridTemplateColumns:
                      "minmax(96px, 0.36fr) minmax(0, 1fr) 24px",
                    columnGap: 1,
                    alignItems: "start",
                    px: 0.25,
                    py: 0.75,
                    borderBottom: index < section.fields.length - 1 ? 1 : 0,
                    borderColor: "divider",
                    "@media (max-width: 720px)": {
                      gridTemplateColumns: "84px minmax(0, 1fr) 24px",
                    },
                  }}
                >
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ lineHeight: 1.55 }}
                  >
                    {field.label}
                  </Typography>
                  <Typography
                    variant="caption"
                    sx={{
                      minWidth: 0,
                      overflowWrap: "anywhere",
                      fontFamily: field.copyable ? "monospace" : undefined,
                      lineHeight: 1.55,
                    }}
                  >
                    {field.value}
                  </Typography>
                  {field.copyable
                    ? (
                      <Tooltip title="Copy value">
                        <IconButton
                          size="small"
                          aria-label={`Copy ${field.label}`}
                          onClick={() => onCopy(copyKey, field.value)}
                          sx={{ width: desktopSize(24), height: desktopSize(24), p: 0, mt: -0.35 }}
                        >
                          {copiedKey === copyKey
                            ? <Check sx={{ fontSize: glyphSize(14) }} />
                            : <ContentCopy sx={{ fontSize: glyphSize(13) }} />}
                        </IconButton>
                      </Tooltip>
                    )
                    : <Box aria-hidden sx={{ width: desktopSize(24), height: 1 }} />}
                </Box>
              );
            })}
          </Box>
        </Stack>
      ))}
      {state.value.evidence !== undefined && <LogEvidenceDisclosure evidence={state.value.evidence} />}
    </Stack>
  );
}


