import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import type { ReactNode } from "react";
import { UI_FONT_FAMILY, UI_RADIUS, type UiDensity } from "../tokens/designTokens";
import { Action } from "../primitives/Action";
import { Divider, Surface, Text } from "../primitives/layout";
import { StatusBadge } from "../primitives/StatusBadge";
import { useUiTokens } from "../primitives/useUiTokens";

export interface DocAnnotation {
  readonly id: string;
  readonly quote: string;
  readonly section: string;
  readonly comment: string;
  readonly status: "draft" | "resolved" | "detached";
}

export interface AnnotationCardProps {
  annotation: DocAnnotation;
  active?: boolean | undefined;
  onSelect?: (() => void) | undefined;
  onResolve?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
}

/**
 * Google-Docs-style margin annotation card shared by Plan Review, Pop-out
 * Reply Review, Draft/Canvas, and Lasso Artifact Review.
 */
export function AnnotationCard({
  annotation,
  active = false,
  onSelect,
  onResolve,
  onRemove,
}: AnnotationCardProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Surface
      variant={active ? "elevated" : "panel"}
      radius="control"
      sx={{
        p: "10px",
        borderColor: active ? tokens.accent.softBorder : tokens.border.subtle,
        boxShadow: active ? `0 0 0 1px ${tokens.accent.focusHalo}` : tokens.shadow.control,
        display: "flex",
        flexDirection: "column",
        gap: "6px",
      }}
    >
      <Box
        sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}
      >
        <Box sx={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <StatusBadge
            size="xs"
            label={
              annotation.status === "resolved"
                ? "Resolved"
                : annotation.status === "detached"
                  ? "Detached"
                  : "Pending"
            }
            tone={
              annotation.status === "resolved"
                ? "success"
                : annotation.status === "detached"
                  ? "warning"
                  : "accent"
            }
          />
          <Text role="micro" tone="muted" truncate>
            {annotation.section}
          </Text>
        </Box>
        {onRemove ? (
          <ButtonBase
            aria-label="Delete comment"
            onClick={onRemove}
            sx={{
              color: tokens.text.muted,
              fontSize: "0.78rem",
              px: "4px",
              borderRadius: "4px",
              "&:hover": { color: tokens.text.primary },
            }}
          >
            ×
          </ButtonBase>
        ) : null}
      </Box>

      <ButtonBase
        onClick={onSelect}
        sx={{
          display: "block",
          textAlign: "left",
          px: "8px",
          py: "4px",
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: tokens.accent.focusFill,
          color: tokens.text.secondary,
          fontFamily: UI_FONT_FAMILY.reading,
          fontSize: "0.78rem",
          fontStyle: "italic",
          lineHeight: 1.35,
        }}
      >
        {`“${annotation.quote}”`}
      </ButtonBase>

      <Text role="body" sx={{ fontSize: "0.82rem" }}>
        {annotation.comment}
      </Text>

      {onResolve && annotation.status === "draft" ? (
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <Action variant="ghost" onClick={onResolve}>
            Mark resolved
          </Action>
        </Box>
      ) : null}
    </Surface>
  );
}

export interface ReviewTrayProps {
  pendingCount: number;
  targetLabel: string;
  revisionTag?: string | undefined;
  density?: UiDensity | undefined;
  onSendComments: () => void;
  onApprove?: (() => void) | undefined;
  onSaveDraft?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Shared batch-review submission bar for both `DocReviewSurface` and
 * `CodeReviewSurface`. Saving individual notes stays local; clicking Send
 * packages all pending annotations via `AgentBridge` into one prompt.
 */
export function ReviewTray({
  pendingCount,
  targetLabel,
  revisionTag,
  density = "compact",
  onSendComments,
  onApprove,
  onSaveDraft,
  sx,
}: ReviewTrayProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-ui-review-tray=""
      sx={[
        {
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          flexWrap: "wrap",
          px: "12px",
          py: "8px",
          bgcolor: tokens.surface.subtle,
          borderTop: `1px solid ${tokens.border.subtle}`,
          flexShrink: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
        <StatusBadge
          label={`${String(pendingCount)} pending`}
          tone={pendingCount > 0 ? "accent" : "neutral"}
          dot={pendingCount > 0}
        />
        <Text role="caption" tone="secondary" truncate>
          {`Target: ${targetLabel}`}
        </Text>
        {revisionTag ? <StatusBadge label={revisionTag} tone="neutral" mono size="xs" /> : null}
      </Box>

      <Box sx={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
        {onSaveDraft ? (
          <Action variant="ghost" density={density} onClick={onSaveDraft}>
            Save to Drafts
          </Action>
        ) : null}
        <Action
          variant={pendingCount > 0 ? "primary" : "secondary"}
          density={density}
          disabled={pendingCount === 0}
          shortcut={density === "touch" ? undefined : "⌘↵"}
          onClick={onSendComments}
        >
          {pendingCount > 0 ? `Send ${String(pendingCount)} comments` : "Send comments"}
        </Action>
        {onApprove ? (
          <Action variant="secondary" density={density} onClick={onApprove}>
            Approve
          </Action>
        ) : null}
      </Box>
    </Box>
  );
}

export interface ReaderViewportProps {
  header?: ReactNode | undefined;
  marginRail?: ReactNode | undefined;
  footer?: ReactNode | undefined;
  children: ReactNode;
  sx?: SxProps<Theme> | undefined;
}

/**
 * Editorial reading surface with comfortable line length, optional Google-Docs
 * margin annotation rail on wide viewports, and pinned bottom `ReviewTray`.
 */
export function ReaderViewport({
  header,
  marginRail,
  footer,
  children,
  sx,
}: ReaderViewportProps): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <Box
      data-ui-reader-viewport=""
      sx={[
        {
          display: "flex",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          bgcolor: tokens.surface.canvas,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {header ? (
        <>
          <Box sx={{ px: "16px", py: "10px", bgcolor: tokens.surface.subtle }}>{header}</Box>
          <Divider />
        </>
      ) : null}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          gap: "18px",
          px: "16px",
          py: "14px",
        }}
      >
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            maxWidth: marginRail ? "none" : "1120px",
            mx: marginRail ? 0 : "auto",
            fontFamily: UI_FONT_FAMILY.reading,
            lineHeight: "var(--cowboy-reading-line-height, 1.6)",
          }}
        >
          {children}
        </Box>
        {marginRail ? (
          <Box
            sx={{
              width: "272px",
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              gap: "8px",
              borderRadius: `${String(UI_RADIUS.control)}px`,
            }}
          >
            {marginRail}
          </Box>
        ) : null}
      </Box>
      {footer}
    </Box>
  );
}
