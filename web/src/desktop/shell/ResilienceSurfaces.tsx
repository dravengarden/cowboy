import { useResilienceModalKeys } from "./useResilienceModalKeys";
import { Box, Stack } from "@mui/material";
import {
  Refresh,
  LockOutlined,
  WarningAmber,
  TerminalOutlined,
  Update,
  ErrorOutline,
} from "@mui/icons-material";
import { Action, Notice } from "../../ui/primitives";
import { uiSize, UI_RADIUS, UI_TYPE, UI_WEIGHT } from "../../ui/tokens/designTokens";
import { ChromeAction, ChromeBar, ModalLayer, Overlay } from "../../ui/workbench";
import { useUiTokens } from "../../ui/primitives/useUiTokens";
import {
  type ShellUpdate,
  type UncertainEffect,
  type HeldMessage,
  sameEffect,
  updatePresentation,
} from "./resilienceModel";

/** The shell's absolute overlay rail stacks these elevated surfaces over
 * the working area. Only its actual cards receive pointer events. */
function floatingResilienceSurface(tokens: ReturnType<typeof useUiTokens>) {
  return {
    width: "100%",
    maxWidth: uiSize(920),
    mx: "auto",
    minWidth: 0,
    bgcolor: tokens.surface.elevated,
    border: `1px solid ${tokens.border.strong}`,
    borderRadius: `${UI_RADIUS.control}px`,
    boxShadow: tokens.shadow.overlay,
    boxSizing: "border-box",
    flexShrink: 0,
    pointerEvents: "auto",
    overflow: "hidden",
  } as const;
}

export function DesktopUpdateBanner({ update }: { update: ShellUpdate }) {
  const { title, detail, action, danger } = updatePresentation(update);
  const tokens = useUiTokens();
  return (
    <Box
      data-desktop-update-phase={update.phase}
      sx={{ ...floatingResilienceSurface(tokens), position: "relative" }}
    >
      <ChromeBar
        height={32}
        sx={{ bgcolor: "transparent", borderBottom: 0 }}
        leading={
          <>
            <Update
              sx={{ color: tokens.tones[danger ? "warning" : "info"].fg, fontSize: uiSize(14) }}
            />
            <Box sx={{ whiteSpace: "nowrap", fontWeight: UI_WEIGHT.strong }}>{title}</Box>
            <Box
              sx={{
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                fontSize: UI_TYPE.sm,
              }}
            >
              {detail}
            </Box>
          </>
        }
        trailing={
          <>
            {update.phase === "countdown" && update.pause && (
              <ChromeAction
                icon={<Update />}
                label={update.paused ? "Resume" : "Pause"}
                text={update.paused ? "Resume" : "Pause"}
                shortcut="Esc"
                onClick={update.pause}
              />
            )}
            <Box
              data-update-action
              onClick={(event) => {
                if (event.target === event.currentTarget) update.reload();
              }}
            >
              <ChromeAction
                icon={<Refresh />}
                label={action}
                text={action}
                shortcut="⌘R"
                onClick={update.reload}
                tone={danger ? "neutral" : "primary"}
              />
            </Box>
          </>
        }
      />
      {update.phase === "downloading" && update.progress !== undefined && (
        <Box
          role="progressbar"
          aria-valuenow={update.progress}
          sx={{
            position: "absolute",
            bottom: 0,
            left: 0,
            width: `${Math.max(0, Math.min(100, update.progress))}%`,
            height: uiSize(2),
            bgcolor: tokens.tones.info.solid,
          }}
        />
      )}
    </Box>
  );
}

export interface AccountRecovery {
  kind: "exhausted" | "parked" | "uncertain";
  account: string;
  detail: string;
  mark?: React.ReactNode;
  manage: () => void;
  refresh?: () => void;
  acknowledge?: () => void;
}
export function DesktopAccountRecoveryStrip({ recovery }: { recovery: AccountRecovery }) {
  const uncertain = recovery.kind === "uncertain";
  const exhausted = recovery.kind === "exhausted";
  const tokens = useUiTokens();
  return (
    <ChromeBar
      height={32}
      sx={floatingResilienceSurface(tokens)}
      leading={
        <>
          {uncertain ? (
            <ErrorOutline
              sx={{ fontSize: uiSize(14), color: tokens.tones.error.fg, flexShrink: 0 }}
            />
          ) : (
            <WarningAmber
              sx={{ fontSize: uiSize(14), color: tokens.tones.warning.fg, flexShrink: 0 }}
            />
          )}
          {recovery.mark}
          <Box component="strong" sx={{ whiteSpace: "nowrap" }}>
            {recovery.account}
          </Box>
          <Box sx={{ overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
            {recovery.detail}
          </Box>
        </>
      }
      trailing={
        <>
          {uncertain && recovery.acknowledge && (
            <ChromeAction
              icon={<ErrorOutline />}
              label="Acknowledge"
              shortcut="␣A"
              opens
              tone="danger"
              onClick={recovery.acknowledge}
            />
          )}
          <ChromeAction
            icon={<LockOutlined />}
            label={exhausted ? "Switch account" : "Manage"}
            shortcut={exhausted ? "␣TR" : "␣,"}
            opens
            onClick={recovery.manage}
          />
          {exhausted && recovery.refresh && (
            <ChromeAction
              icon={<Refresh />}
              label="Refresh"
              shortcut="␣TU"
              onClick={recovery.refresh}
            />
          )}
        </>
      }
    />
  );
}
function MessageCard({ message }: { message: HeldMessage }) {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        bgcolor: tokens.surface.subtle,
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${UI_RADIUS.control}px`,
        px: uiSize(10),
        py: uiSize(8),
      }}
    >
      <Box
        sx={{
          display: "-webkit-box",
          WebkitLineClamp: 2,
          WebkitBoxOrient: "vertical",
          overflow: "hidden",
          overflowWrap: "anywhere",
        }}
      >
        {message.text}
      </Box>
      {!!message.attachments && (
        <Box sx={{ fontSize: UI_TYPE.sm, color: tokens.text.secondary }}>
          {message.attachments} attachment(s)
        </Box>
      )}
    </Box>
  );
}
export function DesktopHoldUnconfirmedNotice({
  message,
  reason,
  retry,
  draft,
  discard,
}: {
  message: HeldMessage;
  reason: "timeout" | "refused" | "stalled";
  retry: () => void;
  draft: () => void;
  discard: () => void;
}) {
  return (
    <Notice tone={reason === "timeout" ? "warning" : "error"} title="HOLD UNCONFIRMED">
      <Stack gap={uiSize(6)}>
        <MessageCard message={message} />
        <Stack direction="row" flexWrap="wrap" gap={uiSize(4)}>
          <Action variant="primary" shortcut="␣." onClick={retry}>
            Retry send
          </Action>
          <Action onClick={draft}>Return to drafts</Action>
          <Action variant="danger" onClick={discard}>
            Discard ›
          </Action>
        </Stack>
      </Stack>
    </Notice>
  );
}
export interface PriorSendProps {
  rows: readonly HeldMessage[];
  saving: boolean;
  error?: string;
  dismiss: () => void;
  retry: () => void;
  ignore: () => void;
}
export function DesktopPriorSendModal({
  rows,
  saving,
  error,
  dismiss,
  retry,
  ignore,
}: PriorSendProps) {
  const keys = useResilienceModalKeys(ignore, retry, !saving);
  return (
    <ModalLayer onDismiss={saving ? () => {} : dismiss} closeOnEscape={!saving}>
      <Overlay
        intent="confirm"
        size="compact"
        title={rows.length === 1 ? "Previous message unconfirmed" : "Previous messages unconfirmed"}
        subtitle="Ignored messages are preserved in Drafts"
        onClose={saving ? undefined : dismiss}
        footer={
          <>
            <Action variant="secondary" shortcut="R" disabled={saving} onClick={retry}>
              Retry old
            </Action>
            <Action
              variant="primary"
              shortcut="⌘↵"
              pending={saving}
              disabled={saving}
              onClick={ignore}
            >
              Ignore &amp; send
            </Action>
          </>
        }
      >
        <Stack ref={keys} gap={uiSize(8)}>
          {rows.slice(0, 2).map((row) => (
            <MessageCard key={row.id} message={row} />
          ))}
          {rows.length > 2 && <span>And {rows.length - 2} more unconfirmed</span>}
          {error && (
            <Notice tone="error" compact>
              {error}
            </Notice>
          )}
        </Stack>
      </Overlay>
    </ModalLayer>
  );
}
export function DesktopUncertainEffectModal({
  captured,
  current,
  saving = false,
  error,
  dismiss,
  confirm,
}: {
  captured: UncertainEffect;
  current: UncertainEffect | null;
  saving?: boolean;
  error?: string;
  dismiss: () => void;
  confirm: (effect: UncertainEffect) => void;
}) {
  const valid = sameEffect(captured, current);
  const keys = useResilienceModalKeys(() => confirm(captured), undefined, valid && !saving);
  return (
    <ModalLayer onDismiss={saving ? () => {} : dismiss} closeOnEscape={!saving}>
      <Overlay
        intent="confirm"
        size="compact"
        title="Uncertain target effect"
        onClose={saving ? undefined : dismiss}
        footer={
          <Action
            variant="primary"
            shortcut="⌘↵"
            disabled={!valid || saving}
            pending={saving}
            onClick={() => {
              if (valid && !saving) confirm(captured);
            }}
          >
            I checked the target
          </Action>
        }
      >
        <Stack ref={keys} gap={uiSize(8)}>
          <Notice tone="neutral">
            Check the target before acknowledging. Acknowledging releases this session's queue;
            Matrix never resends the request.
          </Notice>
          <Box
            component="dl"
            sx={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: uiSize(6),
              overflowWrap: "anywhere",
            }}
          >
            {Object.entries(captured).map(([key, value]) => (
              <Box key={key} sx={{ display: "contents" }}>
                <dt>{key}</dt>
                <dd>{value}</dd>
              </Box>
            ))}
          </Box>
          {error && <Notice tone="error">{error}</Notice>}
          {!valid && (
            <Notice tone="warning">
              The uncertain effect changed. Close this and review it again.
            </Notice>
          )}
        </Stack>
      </Overlay>
    </ModalLayer>
  );
}
export interface EmptyWorkspaceProps {
  newSession: () => void;
  commands: () => void;
  settings: () => void;
  readiness?: string;
}
export function DesktopEmptyWorkspaceStage({
  newSession,
  commands,
  settings,
  readiness,
}: EmptyWorkspaceProps) {
  return (
    <Stack
      alignItems="center"
      justifyContent="center"
      sx={{ flex: 1, minHeight: 0, textAlign: "center" }}
    >
      <Stack alignItems="center" gap={uiSize(12)} sx={{ maxWidth: uiSize(420) }}>
        <TerminalOutlined sx={{ fontSize: uiSize(40) }} />
        <Box sx={{ fontSize: UI_TYPE.lg, fontWeight: UI_WEIGHT.heading }}>
          Start your first session
        </Box>
        <span>Choose a workspace and start working with an agent.</span>
        <Action variant="primary" density="comfortable" shortcut="␣NS" onClick={newSession}>
          New session
        </Action>
        <Action shortcut="␣K" onClick={commands}>
          Command palette
        </Action>
        <Action variant="subtle" shortcut="␣," onClick={settings}>
          Settings ›
        </Action>
        {readiness && <span>{readiness}</span>}
      </Stack>
    </Stack>
  );
}
export function DesktopReadOnlySystemSession() {
  return (
    <Notice
      tone="neutral"
      compact
      icon={<LockOutlined />}
      title="View-only system session — managed by Matrix"
    >
      Prompts are disabled for controller-managed maintenance and automation transcripts.
    </Notice>
  );
}
