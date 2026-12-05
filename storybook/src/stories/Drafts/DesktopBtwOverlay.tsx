import React, { useEffect, useRef, useState } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  CallSplitOutlined,
  CloseOutlined,
  HelpOutlineOutlined,
  SendRounded,
} from "@mui/icons-material";
import {
  Action,
  Keycap,
  Stack,
  StatusBadge,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  useUiTokens,
} from "@cowboy/web/ui";

export interface BtwExchange {
  readonly question: string;
  readonly answer: string;
}

export interface DesktopBtwOverlayProps {
  sourceLabel: string;
  onPromoteToFork: (lastQuestion: string) => void;
  onClose: () => void;
}

const DEFAULT_EXCHANGE: BtwExchange = {
  question:
    "Does `cardea_apns_badge_sync_outbox` drop HTTP 410 Unregistered tokens or keep retrying?",
  answer:
    "With the v3 worker change, HTTP `410 Unregistered` transitions the outbox row straight to `terminal_410` and marks the device token inactive, while transient `503` responses stay on bounded exponential backoff. This side question is ephemeral and will not enter the main transcript.",
};

/**
 * Ephemeral `BTW` (`␣?`) Quick-Ask Overlay:
 * - Borrows a read-only context snapshot from the active session (no tools, no
 *   sidebar entry, never steals the Left Prompt target).
 * - Press `Esc` to discard cleanly; click `Promote → Fork` to graduate the side
 *   thread into a persistent Attached Fork inside the Work Stage.
 */
export function DesktopBtwOverlay({
  sourceLabel,
  onPromoteToFork,
  onClose,
}: DesktopBtwOverlayProps): React.JSX.Element {
  const tokens = useUiTokens();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [input, setInput] = useState("");
  const [exchanges, setExchanges] = useState<BtwExchange[]>([DEFAULT_EXCHANGE]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const submitQuestion = () => {
    const q = input.trim();
    if (!q) return;
    setExchanges((prev) => [
      ...prev,
      {
        question: q,
        answer: `Read-only side answer using ${sourceLabel} context snapshot: "${q}" does not mutate main session history or cache. Click Promote → Fork if you want to continue exploring with tools.`,
      },
    ]);
    setInput("");
  };

  const latestQuestion = exchanges[exchanges.length - 1]?.question ?? "";

  return (
    <Box
      data-ui-btw-overlay="open"
      sx={{
        position: "absolute",
        right: "16px",
        bottom: "44px",
        width: "min(480px, calc(100vw - 32px))",
        maxHeight: "min(58vh, 420px)",
        zIndex: 38,
        display: "flex",
        flexDirection: "column",
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        bgcolor: `color-mix(in srgb, ${tokens.surface.elevated} 94%, transparent)`,
        backdropFilter: "blur(20px) saturate(155%)",
        WebkitBackdropFilter: "blur(20px) saturate(155%)",
        border: `1px solid ${tokens.accent.softBorder}`,
        boxShadow: tokens.shadow.overlay,
        overflow: "hidden",
      }}
    >
      {/* Header */}
      <Box
        sx={{
          px: "12px",
          py: "8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <Stack direction="row" gap="xs" align="center" sx={{ minWidth: 0 }}>
          <HelpOutlineOutlined
            sx={{ fontSize: "0.95rem", color: tokens.accent.main, flexShrink: 0 }}
          />
          <Text role="caption" weight={700}>
            BTW · Side Question
          </Text>
          <StatusBadge label="Ephemeral · No tools" tone="info" size="xs" />
        </Stack>
        <Stack direction="row" gap="xs" align="center" sx={{ flexShrink: 0 }}>
          <ButtonBase
            data-ui-btw-promote="true"
            onClick={() => onPromoteToFork(latestQuestion)}
            sx={{
              height: "22px",
              px: "7px",
              gap: "4px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              bgcolor: tokens.accent.softBg,
              border: `1px solid ${tokens.accent.softBorder}`,
              color: tokens.accent.main,
              fontSize: "0.68rem",
              fontWeight: 640,
              "&:hover": { filter: "brightness(1.08)" },
            }}
          >
            <CallSplitOutlined sx={{ fontSize: "0.82rem" }} />
            <span>Promote → Fork</span>
          </ButtonBase>
          <ButtonBase
            aria-label="Discard BTW (Esc)"
            onClick={onClose}
            sx={{
              width: "22px",
              height: "22px",
              borderRadius: `${String(UI_RADIUS.inset)}px`,
              color: tokens.text.muted,
              "&:hover": { bgcolor: tokens.surface.hover, color: tokens.text.primary },
            }}
          >
            <CloseOutlined sx={{ fontSize: "0.88rem" }} />
          </ButtonBase>
        </Stack>
      </Box>

      {/* Context provenance line */}
      <Box
        sx={{
          px: "12px",
          py: "4px",
          borderBottom: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.canvas,
        }}
      >
        <Text role="micro" tone="muted" truncate>
          {`Read-only snapshot from ${sourceLabel} · never enters Sidebar or steals main Prompt`}
        </Text>
      </Box>

      {/* Ephemeral Q&A Stream */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          p: "10px 12px",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
        }}
      >
        {exchanges.map((ex, idx) => (
          <Box key={idx} sx={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <Box
              sx={{
                alignSelf: "flex-end",
                maxWidth: "88%",
                px: "10px",
                py: "6px",
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: tokens.accent.softBg,
                border: `1px solid ${tokens.accent.softBorder}`,
              }}
            >
              <Text role="caption" weight={560}>
                {ex.question}
              </Text>
            </Box>
            <Box
              sx={{
                px: "10px",
                py: "7px",
                borderRadius: `${String(UI_RADIUS.control)}px`,
                bgcolor: tokens.surface.panel,
                border: `1px solid ${tokens.border.subtle}`,
              }}
            >
              <Text role="caption" tone="secondary" sx={{ lineHeight: 1.55 }}>
                {ex.answer}
              </Text>
            </Box>
          </Box>
        ))}
      </Box>

      {/* Single-line self-contained input */}
      <Box
        sx={{
          p: "8px 10px",
          borderTop: `1px solid ${tokens.border.subtle}`,
          bgcolor: tokens.surface.subtle,
          display: "flex",
          alignItems: "center",
          gap: "6px",
        }}
      >
        <input
          ref={inputRef}
          data-ui-btw-input="true"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              submitQuestion();
            }
          }}
          placeholder="Ask a quick side question… (Enter to ask · Esc discards)"
          style={{
            flex: 1,
            minWidth: 0,
            height: "28px",
            padding: "0 9px",
            borderRadius: `${String(UI_RADIUS.inset)}px`,
            border: `1px solid ${tokens.border.subtle}`,
            background: tokens.surface.canvas,
            color: tokens.text.primary,
            fontFamily: UI_FONT_FAMILY.ui,
            fontSize: "0.76rem",
            outline: "none",
          }}
        />
        <Action
          variant="primary"
          icon={<SendRounded sx={{ fontSize: "0.86rem" }} />}
          onClick={submitQuestion}
          sx={{ minHeight: "28px", px: "9px" }}
        >
          Ask
        </Action>
        <Keycap keys="Esc" size="xs" />
      </Box>
    </Box>
  );
}
