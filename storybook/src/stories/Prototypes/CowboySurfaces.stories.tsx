import React, { useState } from "react";
import { Box, Button, Divider, Paper, Stack, TextField, Typography, useTheme } from "@mui/material";
import preview from "../../../.storybook/preview";
import {
  DesktopShortcutBar,
  MessageBubble,
  ProviderMark,
  ProviderQuotaStatusRow,
  ProviderSurface,
  ShortcutKeycap,
  StatusChip,
  ThoughtCard,
  ToolCard,
  type DesktopShortcutGroup,
  type RenderItem,
} from "@cowboy/web/components";
import { desktopFocusBoundary, desktopFocusFill } from "@cowboy/web/theme";
import { DEFAULT_HOST_CONTEXT, PROVIDER_MANIFESTS } from "../../fixtures/providers";

interface ChatEntry {
  id: string;
  role: "user" | "assistant";
  text: string;
}

const INITIAL_CHAT: readonly ChatEntry[] = [
  {
    id: "m1",
    role: "user",
    text: "Run `just verify` and confirm iPhone 18 Pro safe areas and 44px touch targets pass.",
  },
  {
    id: "m2",
    role: "assistant",
    text: "Verified `402×874` portrait (`safe-area` 62 / 0 / 34 / 0) and `874×402` landscape. Zero horizontal overflow and all bottom dock controls exceed `44×44px`.",
  },
];

const DEMO_TOOL: Extract<RenderItem, { kind: "tool" }> = {
  kind: "tool",
  key: "proto-tool-1",
  id: "proto-tc-1",
  toolName: "Bash",
  toolKind: "execute",
  title: "nix develop -c just check-compact",
  status: "completed",
  rawInput: { command: "nix develop -c just check-compact" },
  content: [{ type: "text", text: "logs-conformance (post, exit 0)" }],
};

function MobileAgentPrototype() {
  const [messages, setMessages] = useState<readonly ChatEntry[]>(INITIAL_CHAT);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState(false);

  const handleSend = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: "user", text: trimmed }]);
    setDraft("");
    setStreaming(true);
    window.setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: `Prototype echoed on iPhone 18 Pro: "${trimmed}"`,
        },
      ]);
      setStreaming(false);
    }, 600);
  };

  return (
    <Box
      sx={{
        height: "100%",
        minHeight: "100%",
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.default",
      }}
    >
      {/* Passive upper header — Read Above */}
      <Box
        component="header"
        sx={{
          pt: "calc(var(--apple-safe-area-top, 0px) + 8px)",
          px: 2,
          pb: 1,
          borderBottom: 1,
          borderColor: "divider",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 1,
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
          <ProviderMark manifest={PROVIDER_MANIFESTS.claudeCode} size={20} appearance="accentBadge" />
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" fontWeight={700} noWrap>
              cowboy · storybook-11
            </Typography>
            <Typography variant="caption" color="text.secondary" noWrap display="block">
              hawk · Claude Code · 61%
            </Typography>
          </Box>
        </Stack>
        <StatusChip label={streaming ? "Doing" : "Done"} color={streaming ? "primary" : "success"} variant="outlined" />
      </Box>

      {/* Reading stream */}
      <Box
        component="main"
        sx={{
          flex: 1,
          overflowY: "auto",
          px: "var(--cowboy-reading-padding, 8px)",
          py: 1.5,
          display: "flex",
          flexDirection: "column",
          gap: 1.25,
        }}
      >
        {messages.map((msg) => (
          <MessageBubble
            key={msg.id}
            role={msg.role}
            provider="claude-code"
            desktop={false}
            chunks={[{ type: "text", text: msg.text }]}
          />
        ))}
        <ToolCard item={DEMO_TOOL} desktop={false} selected={false} onOpen={() => undefined} />
        {streaming && (
          <ThoughtCard
            provider="claude-code"
            manifest={PROVIDER_MANIFESTS.claudeCode}
            desktop={false}
            streaming
            sections={["Checking Storybook 11 CSF 4 stories and safe-area layout…"]}
          />
        )}
      </Box>

      {/* Bottom Thumb Workbench — Operate Below */}
      <Box
        component="footer"
        sx={{
          borderTop: 1,
          borderColor: "divider",
          bgcolor: "background.paper",
          pb: "max(var(--apple-safe-area-bottom, 0px), 10px)",
        }}
      >
        <ProviderQuotaStatusRow
          displayName="Claude Code"
          details="5h 42% · Weekly 28%"
          activeTurn={streaming}
          desktop={false}
        />
        <Stack direction="row" spacing={1} sx={{ px: "var(--cowboy-reading-padding, 8px)", pt: 1 }} alignItems="center">
          <TextField
            size="small"
            fullWidth
            placeholder="Message Claude Code…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleSend();
            }}
            slotProps={{
              input: {
                sx: { minHeight: 44, fontSize: "1rem", borderRadius: 2.5 },
              },
            }}
          />
          <Button
            variant="contained"
            onClick={handleSend}
            sx={{ minHeight: 44, minWidth: 68, borderRadius: 2.5, flexShrink: 0 }}
          >
            Send
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}

const COCKPIT_SHORTCUTS: readonly DesktopShortcutGroup[] = [
  {
    label: "Panes",
    slots: [
      { shortcut: "h", label: "Left" },
      { shortcut: "l", label: "Right" },
      { shortcut: "SPC", label: "Leader", availability: "active" },
    ],
  },
  {
    label: "Prompt",
    slots: [
      { shortcut: "Mod+Enter", label: "Send", availability: "available" },
      { shortcut: "Mod+.", label: "Stop", availability: "inactive" },
      { shortcut: "Mod+Shift+.", label: "Compact", availability: "available" },
    ],
  },
  {
    label: "Global",
    slots: [
      { shortcut: "Mod+Shift+P", label: "Palette" },
      { shortcut: "Mod+/", label: "Help" },
    ],
  },
];

function DesktopCockpitPrototype() {
  const theme = useTheme();
  const [focusedPane, setFocusedPane] = useState<"sessions" | "prompt" | "conversation">("prompt");
  const [prompt, setPrompt] = useState("Inspect Cowboy's Desktop 3-pane cockpit density and always-visible Vim shortcuts.");

  const paneSx = (pane: "sessions" | "prompt" | "conversation") => ({
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    border: "1px solid",
    borderColor: focusedPane === pane ? desktopFocusBoundary(theme) : "divider",
    bgcolor: focusedPane === pane ? desktopFocusFill(theme) : "background.paper",
    borderRadius: 1.5,
    overflow: "hidden",
  });

  return (
    <Box
      sx={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        bgcolor: "background.default",
      }}
    >
      {/* Dense Top Command / Config Bar */}
      <Stack
        direction="row"
        alignItems="center"
        justifyContent="space-between"
        spacing={1.5}
        sx={{
          px: 1.5,
          py: 0.75,
          borderBottom: 1,
          borderColor: "divider",
          bgcolor: "background.paper",
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <ProviderMark manifest={PROVIDER_MANIFESTS.antigravity} size={18} appearance="accentBadge" />
          <Typography variant="body2" fontWeight={700}>
            cowboy · feat/storybook-11-apple-device
          </Typography>
          <StatusChip label="Doing" color="primary" variant="outlined" />
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            size="small"
            variant="outlined"
            endIcon={<ShortcutKeycap keyLabel="R" variant="global" />}
          >
            Run Config
          </Button>
          <Button
            size="small"
            variant="outlined"
            endIcon={<ShortcutKeycap keyLabel="U" variant="global" />}
          >
            Usage · 38%
          </Button>
        </Stack>
      </Stack>

      {/* 3-Pane Fighter-Jet Cockpit */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          p: 1,
          display: "grid",
          gridTemplateColumns: "240px 360px 1fr",
          gap: 1,
        }}
      >
        {/* Pane 1: Sessions */}
        <Box sx={paneSx("sessions")} onClick={() => setFocusedPane("sessions")}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
            <Typography variant="caption" fontWeight={700}>
              SESSIONS
            </Typography>
            <ShortcutKeycap keyLabel="1" variant="context" availability={focusedPane === "sessions" ? "active" : "available"} />
          </Stack>
          <Stack spacing={0.5} sx={{ p: 0.75, overflowY: "auto" }}>
            {[
              { name: "Storybook 11 Cowboy Pilot", provider: PROVIDER_MANIFESTS.antigravity, status: "Doing", active: true },
              { name: "Remove html_app & ux-pack", provider: PROVIDER_MANIFESTS.claudeCode, status: "Done", active: false },
              { name: "Cardea macOS Passkey UX", provider: PROVIDER_MANIFESTS.codex, status: "Doing", active: false },
            ].map((s) => (
              <Paper
                key={s.name}
                variant="outlined"
                sx={{
                  p: 1,
                  borderRadius: 1,
                  borderColor: s.active ? "primary.main" : "divider",
                  bgcolor: s.active ? desktopFocusFill(theme) : "transparent",
                }}
              >
                <Stack direction="row" alignItems="center" spacing={0.75}>
                  <ProviderMark manifest={s.provider} size={14} />
                  <Typography variant="caption" fontWeight={s.active ? 700 : 500} noWrap sx={{ flex: 1 }}>
                    {s.name}
                  </Typography>
                  <StatusChip label={s.status} color={s.status === "Doing" ? "primary" : "success"} variant="outlined" />
                </Stack>
              </Paper>
            ))}
          </Stack>
        </Box>

        {/* Pane 2: Prompt */}
        <Box sx={paneSx("prompt")} onClick={() => setFocusedPane("prompt")}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
            <Typography variant="caption" fontWeight={700}>
              PROMPT · NORMAL
            </Typography>
            <ShortcutKeycap keyLabel="2" variant="context" availability={focusedPane === "prompt" ? "active" : "available"} />
          </Stack>
          <Box sx={{ flex: 1, p: 1.25, display: "flex", flexDirection: "column", gap: 1 }}>
            <TextField
              multiline
              minRows={6}
              fullWidth
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              size="small"
            />
            <Divider />
            <ProviderSurface
              manifest={PROVIDER_MANIFESTS.antigravity}
              slot="loading"
              host={DEFAULT_HOST_CONTEXT}
            />
          </Box>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.25, py: 0.75, borderTop: 1, borderColor: "divider" }}>
            <Button size="small" variant="text" endIcon={<ShortcutKeycap keyLabel="D" variant="context" />}>
              Save Draft
            </Button>
            <Button size="small" variant="contained" endIcon={<ShortcutKeycap keyLabel="Enter" variant="modal" accent />}>
              Send
            </Button>
          </Stack>
        </Box>

        {/* Pane 3: Conversation */}
        <Box sx={paneSx("conversation")} onClick={() => setFocusedPane("conversation")}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.25, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
            <Typography variant="caption" fontWeight={700}>
              CONVERSATION
            </Typography>
            <ShortcutKeycap keyLabel="3" variant="context" availability={focusedPane === "conversation" ? "active" : "available"} />
          </Stack>
          <Box sx={{ flex: 1, overflowY: "auto", px: "var(--cowboy-reading-padding, 8px)", py: 1.5, display: "flex", flexDirection: "column", gap: 1.25 }}>
            {INITIAL_CHAT.map((msg) => (
              <MessageBubble
                key={msg.id}
                role={msg.role}
                provider="antigravity"
                desktop
                chunks={[{ type: "text", text: msg.text }]}
              />
            ))}
            <ThoughtCard
              provider="antigravity"
              manifest={PROVIDER_MANIFESTS.antigravity}
              desktop
              streaming
              sections={[
                "Audited Cowboy Desktop 3-pane cockpit + Vim 6 interaction primitives.",
                "Rendering real Cowboy components inside Storybook 11 CSF 4 with live Apple Device & Desktop switching…",
              ]}
            />
            <ToolCard item={DEMO_TOOL} desktop selected={false} onOpen={() => undefined} />
          </Box>
        </Box>
      </Box>

      <DesktopShortcutBar groups={COCKPIT_SHORTCUTS} />
    </Box>
  );
}

const meta = preview.meta({
  title: "Prototypes/Cowboy Full-Page Surfaces",
  component: MobileAgentPrototype,
  tags: ["autodocs"],
});

export default meta;

export const MobileAgentIPhone18Pro = meta.story({
  name: "Mobile Agent · iPhone 18 Pro (Dark)",
  render: () => <MobileAgentPrototype />,
  parameters: {
    appleDevice: {
      defaults: {
        device: "iphone18Pro",
        chrome: true,
        keyboard: false,
        appearance: "dark",
      },
    },
  },
});

export const MobileAgentWithKeyboard = meta.story({
  name: "Mobile Agent · iPhone 18 Pro + Keyboard",
  render: () => <MobileAgentPrototype />,
  parameters: {
    appleDevice: {
      defaults: {
        device: "iphone18Pro",
        chrome: true,
        keyboard: true,
        appearance: "dark",
      },
    },
  },
});

export const DesktopCockpit = meta.story({
  name: "Desktop · 3-Pane Vim Cockpit (Dark)",
  render: () => <DesktopCockpitPrototype />,
  parameters: {
    appleDevice: {
      defaults: {
        device: "reset",
        appearance: "dark",
      },
    },
  },
});

export const DesktopCockpitLight = meta.story({
  name: "Desktop · 3-Pane Vim Cockpit (Light)",
  render: () => <DesktopCockpitPrototype />,
  parameters: {
    appleDevice: {
      defaults: {
        device: "reset",
        appearance: "light",
      },
    },
  },
});
