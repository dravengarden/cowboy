import { GppMaybeOutlined, ShieldOutlined, WarningAmberRounded } from "@mui/icons-material";
import { Box } from "@mui/material";
import { uiSize, UI_RADIUS, useUiTokens } from "../../ui";
import type { ApprovalRisk } from "./approvalRisk";

export function approvalRiskLabel(risk: ApprovalRisk): string {
  return risk === "read" ? "Read-only" : risk === "production" ? "Production" : "Writes";
}

export function ApprovalRiskGlyph({ risk, tile = false }: { risk: ApprovalRisk; tile?: boolean }) {
  const tokens = useUiTokens();
  const tone =
    tokens.tones[risk === "read" ? "success" : risk === "production" ? "error" : "warning"];
  const Icon =
    risk === "read"
      ? ShieldOutlined
      : risk === "production"
        ? WarningAmberRounded
        : GppMaybeOutlined;
  const label = approvalRiskLabel(risk);
  return (
    <Box
      component="span"
      role="img"
      aria-label={label}
      title={label}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        lineHeight: 0,
        flexShrink: 0,
        color: tone.fg,
        ...(tile
          ? {
              width: uiSize(30),
              height: uiSize(30),
              borderRadius: `${UI_RADIUS.control}px`,
              bgcolor: tone.bg,
              border: `1px solid ${tone.border}`,
            }
          : {}),
      }}
    >
      <Icon
        sx={{
          fontSize: uiSize(tile ? 18 : 14),
          width: uiSize(tile ? 18 : 14),
          height: uiSize(tile ? 18 : 14),
        }}
      />
    </Box>
  );
}
