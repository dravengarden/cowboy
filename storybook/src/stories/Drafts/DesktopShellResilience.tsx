/**
 * Desktop Shell Resilience surfaces (P-01, implementation plan D-08 / Task T0.3).
 *
 * Visual contracts for all 6 production degraded, blocking, and empty states in
 * Cockpit v4 language (`docs/design/shell-resilience.md`):
 *   1. Offline / Reconnecting / Stale-authority / HOLD UNCONFIRMED + `␣.` retry
 *   2. Web / Native update countdown banner (`⌘R`)
 *   3. ProductSessionGuard reminder chip & required lock modal (`␣TA`)
 *   4. Quota-exhausted / Account Parked / Uncertain Effect recovery modal
 *   5. Prior-Send decision modal (inset cards, zero edge stripes, L9/L57/L79)
 *   6. Empty workspace (0 sessions) + read-only system session (full stage)
 *
 * Strictly uses `web/src/ui/` semantic tokens, `UI_TYPE`, `UI_WEIGHT`,
 * `ChromeAction`, `ChoiceMenu`, `Notice`, `Overlay`, `ModalLayer`, `CloseAction`,
 * `Action`, `Keycap`, `KeyScope`, `KeyClaim`. Zero color literals, zero edge
 * stripes (L9), zero corner keycaps (L51/L63), clean across 50%–100% scale.
 */
import React, { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Box, ButtonBase } from "@mui/material";
import {
  AddRounded,
  AttachFileOutlined,
  CheckRounded,
  CloudOffOutlined,
  DeleteOutlineOutlined,
  DraftsOutlined,
  ErrorOutlineOutlined,
  FingerprintRounded,
  CallSplitRounded,
  HourglassEmptyRounded,
  InfoOutlined,
  KeyboardCommandKeyRounded,
  LockOutlined,
  LoginRounded,
  LogoutRounded,
  PauseRounded,
  PlayArrowRounded,
  RefreshRounded,
  RestartAltRounded,
  SettingsOutlined,
  SwapHorizRounded,
  SyncProblemOutlined,
  SystemUpdateAltRounded,
  TerminalOutlined,
  VerifiedUserOutlined,
  WarningAmberRounded,
} from "@mui/icons-material";
import {
  Action,
  ChromeAction,
  ChoiceMenu,
  Divider,
  FirstLineGlyph,
  KeyClaim,
  KeyScope,
  Keycap,
  Notice,
  OpensChevron,
  Overlay,
  ModalLayer,
  StatusDot,
  StatusGlyph,
  Surface,
  Text,
  UI_CHIP_LABEL,
  UI_DEFAULT_ROOT_PX,
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "@cowboy/web/ui";

const g14 = { fontSize: uiSize(14) } as const;

/** Responsive design-px width observer (re-measures on global font-scale change). */
function useElementDesignWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [designWidth, setDesignWidth] = useState(960);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const measure = (): void => {
      const rootPx =
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || UI_DEFAULT_ROOT_PX;
      setDesignWidth((el.clientWidth * UI_DEFAULT_ROOT_PX) / rootPx);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const mo = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mo?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style", "class", "data-font-scale"],
    });
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, [ref]);
  return designWidth;
}

// ===========================================================================
// State 1 — Offline / Reconnecting / Stale-Authority / HOLD UNCONFIRMED (␣.)
// ===========================================================================

export type ResilienceSyncPhase =
  | "offline"
  | "unreachable"
  | "reconnecting"
  | "degraded"
  | "waiting"
  | "fenced"
  | "recovered";

export interface DesktopConnectionChipProps {
  phase: ResilienceSyncPhase;
  /** Short countdown string (e.g. `"Retrying in 4 s"`), hidden when narrow. */
  countdown?: string | undefined;
  /** Number of locally queued mutations waiting for sync. */
  queuedCount?: number | undefined;
  /** Capacity seat queue position (1-based) while `phase === "waiting"`. */
  seatPosition?: number | undefined;
  /** Human-readable detail shown in hover tooltip. */
  detail?: string | undefined;
  onRetry?: (() => void) | undefined;
  onReload?: (() => void) | undefined;
}

function syncPhaseMeta(
  phase: ResilienceSyncPhase,
  seatPosition?: number,
): {
  tone: "warning" | "error" | "success";
  title: string;
  hint: string;
  canRetry: boolean;
  requiresReload: boolean;
} {
  switch (phase) {
    case "offline":
      return {
        tone: "warning",
        title: "Offline",
        hint: "This device has no network. Messages you write are saved locally and send automatically.",
        canRetry: true,
        requiresReload: false,
      };
    case "unreachable":
      return {
        tone: "warning",
        title: "Can't reach Cowboy",
        hint: "Network is up, but the Cowboy server is not answering. Check the VPN or server.",
        canRetry: true,
        requiresReload: false,
      };
    case "reconnecting":
      return {
        tone: "warning",
        title: "Reconnecting…",
        hint: "Trying to restore the live socket. Messages are saved on this device.",
        canRetry: true,
        requiresReload: false,
      };
    case "degraded":
      return {
        tone: "warning",
        title: "Connection unstable",
        hint: "Cowboy stopped answering; waiting for a heartbeat.",
        canRetry: true,
        requiresReload: false,
      };
    case "waiting":
      return {
        tone: "warning",
        title: seatPosition ? `Waiting for seat (#${String(seatPosition)})` : "Waiting for a seat",
        hint: "Another client holds this account's active seat. Cowboy retries automatically.",
        canRetry: true,
        requiresReload: false,
      };
    case "fenced":
      return {
        tone: "error",
        title: "Stale authority",
        hint: "This device's session authority changed or another account signed in. Reload to continue.",
        canRetry: false,
        requiresReload: true,
      };
    case "recovered":
      return {
        tone: "success",
        title: "Reconnected",
        hint: "Connected to Cowboy. Synced with server.",
        canRetry: false,
        requiresReload: false,
      };
  }
}

/**
 * One-line Prompt-pane header chip for connectivity and authority states.
 * Never shifts the editor caret; pairs a calm semantic surface with an inline
 * `ChromeAction` (`␣.` retry or `⌘R` reload).
 */
export function DesktopConnectionChip({
  phase,
  countdown,
  queuedCount = 0,
  seatPosition,
  detail,
  onRetry,
  onReload,
}: DesktopConnectionChipProps): React.JSX.Element {
  const tokens = useUiTokens();
  const meta = syncPhaseMeta(phase, seatPosition);
  const palette = tokens.tones[meta.tone];
  const tooltip = detail ?? meta.hint;

  const icon =
    phase === "recovered" ? (
      <CheckRounded sx={g14} />
    ) : phase === "fenced" ? (
      <SyncProblemOutlined sx={g14} />
    ) : phase === "waiting" ? (
      <HourglassEmptyRounded sx={g14} />
    ) : (
      <CloudOffOutlined sx={g14} />
    );

  return (
    <Box
      role={meta.tone === "error" ? "alert" : "status"}
      aria-live="polite"
      data-desktop-connection-notice={meta.tone}
      data-desktop-sync-phase={phase}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(6),
        minWidth: 0,
        maxWidth: "100%",
      }}
    >
      <Box
        title={tooltip}
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          height: uiSize(24),
          px: uiSize(8),
          minWidth: 0,
          flexShrink: 1,
          overflow: "hidden",
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: palette.bg,
          border: `1px solid ${palette.border}`,
          color: palette.fg,
          ...UI_CHIP_LABEL,
          fontFamily: UI_FONT_FAMILY.ui,
          whiteSpace: "nowrap",
        }}
      >
        <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, lineHeight: 0 }}>
          {icon}
        </Box>
        <Box
          component="span"
          sx={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            minWidth: 0,
            flexShrink: 1,
          }}
        >
          {meta.title}
        </Box>
        {queuedCount > 0 && phase !== "recovered" ? (
          <Box
            component="span"
            sx={{
              fontFamily: UI_FONT_FAMILY.mono,
              fontSize: UI_TYPE.xs,
              color: tokens.text.secondary,
              flexShrink: 0,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {`· ${String(queuedCount)} queued`}
          </Box>
        ) : null}
        {countdown && phase !== "recovered" ? (
          <Box
            component="span"
            sx={{
              color: tokens.text.secondary,
              fontWeight: UI_WEIGHT.regular,
              overflow: "hidden",
              textOverflow: "ellipsis",
              minWidth: 0,
              flexShrink: 1000,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {`· ${countdown}`}
          </Box>
        ) : null}
      </Box>

      {meta.canRetry && onRetry ? (
        <ChromeAction
          label="Retry connection now"
          icon={<RefreshRounded fontSize="inherit" />}
          shortcut="␣."
          scope="global"
          onClick={onRetry}
        />
      ) : null}

      {meta.requiresReload && onReload ? (
        <ChromeAction
          label="Reload to restore authority"
          icon={<RestartAltRounded fontSize="inherit" />}
          shortcut="⌘R"
          tone="danger"
          onClick={onReload}
        />
      ) : null}
    </Box>
  );
}

/** Status-line clickable sync chip matching L39 (all clickable chrome is a chip). */
export function DesktopSyncStatusSegment({
  phase,
  queuedCount = 0,
  countdown,
  onRetry,
}: {
  phase: ResilienceSyncPhase;
  queuedCount?: number | undefined;
  countdown?: string | undefined;
  onRetry?: (() => void) | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const meta = syncPhaseMeta(phase);
  const palette = tokens.tones[meta.tone];
  const label =
    phase === "fenced"
      ? "STALE AUTHORITY"
      : phase === "offline"
        ? queuedCount > 0
          ? `OFFLINE · ${String(queuedCount)} QUEUED`
          : "OFFLINE"
        : phase === "reconnecting" && countdown
          ? `RECONNECTING · ${countdown.toUpperCase()}`
          : meta.title.toUpperCase();

  return (
    <ButtonBase
      disabled={!onRetry}
      onClick={onRetry}
      aria-label={`${meta.title}. Retry sync (␣.)`}
      title={meta.hint}
      data-desktop-sync-segment={phase}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: uiSize(6),
        height: uiSize(22),
        pl: uiSize(7),
        pr: onRetry ? uiSize(3) : uiSize(7),
        borderRadius: `${String(UI_RADIUS.control)}px`,
        bgcolor: palette.bg,
        border: `1px solid ${palette.border}`,
        color: palette.fg,
        fontFamily: UI_FONT_FAMILY.mono,
        fontSize: UI_TYPE.xs,
        fontWeight: UI_WEIGHT.strong,
        letterSpacing: "0.02em",
        whiteSpace: "nowrap",
        flexShrink: 0,
        transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}`,
      }}
    >
      <StatusDot tone={meta.tone} size={6} pulse={phase === "reconnecting"} />
      <span>{label}</span>
      {onRetry ? <Keycap keys="␣." size="xs" scope="global" /> : null}
    </ButtonBase>
  );
}

export interface DesktopHoldUnconfirmedNoticeProps {
  /** Refused by Hub vs timed out / stalled commit. */
  reasonKind: "timeout" | "refused" | "stalled_commit";
  messageExcerpt: string;
  attachments?: number | undefined;
  detail: string;
  onRetry: () => void;
  onReturnToDrafts: () => void;
  onDiscard: () => void;
}

/**
 * Prompt / Queue inline `HOLD UNCONFIRMED` recovery notice.
 * Strictly follows L9 (tinted surface + full hairline + glyph, zero edge stripe).
 */
export function DesktopHoldUnconfirmedNotice({
  reasonKind,
  messageExcerpt,
  attachments = 0,
  detail,
  onRetry,
  onReturnToDrafts,
  onDiscard,
}: DesktopHoldUnconfirmedNoticeProps): React.JSX.Element {
  const tokens = useUiTokens();
  const isError = reasonKind === "refused" || reasonKind === "stalled_commit";
  const tone = isError ? "error" : "warning";
  const badgeText =
    reasonKind === "refused"
      ? "HOLD REFUSED"
      : reasonKind === "stalled_commit"
        ? "HOLD COMMIT STALLED"
        : "HOLD UNCONFIRMED";

  return (
    <Notice
      tone={tone}
      icon={isError ? <ErrorOutlineOutlined sx={g14} /> : <WarningAmberRounded sx={g14} />}
      title={badgeText}
      sx={{ flexDirection: "column", alignItems: "stretch" }}
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(8), mt: uiSize(2) }}>
        <Text role="caption" tone="secondary">
          {detail}
        </Text>
        <Surface
          variant="inset"
          radius="inset"
          sx={{
            px: uiSize(10),
            py: uiSize(7),
            display: "flex",
            flexDirection: "column",
            gap: uiSize(3),
          }}
        >
          <Text
            role="body"
            tone="primary"
            sx={{
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              overflowWrap: "anywhere",
            }}
          >
            {messageExcerpt}
          </Text>
          {attachments > 0 ? (
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), color: tokens.text.muted }}>
              <AttachFileOutlined sx={{ fontSize: uiSize(12) }} />
              <Text role="micro" tone="muted">
                {`${String(attachments)} ${attachments === 1 ? "attachment" : "attachments"}`}
              </Text>
            </Box>
          ) : null}
        </Surface>
        <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(6), flexWrap: "wrap" }}>
          <Action variant="primary" icon={<RefreshRounded fontSize="inherit" />} shortcut="␣." shortcutScope="global" onClick={onRetry}>
            Retry send
          </Action>
          <Action variant="secondary" icon={<DraftsOutlined fontSize="inherit" />} onClick={onReturnToDrafts}>
            Return to drafts
          </Action>
          <Action variant="danger" icon={<DeleteOutlineOutlined fontSize="inherit" />} trailingIcon={<OpensChevron />} onClick={onDiscard}>
            Discard
          </Action>
        </Box>
      </Box>
    </Notice>
  );
}

// ===========================================================================
// State 2 — Web / Native Update Countdown Banner (⌘R)
// ===========================================================================

export type UpdateBannerPhase =
  | "downloading"
  | "countdown"
  | "held"
  | "manual"
  | "failed"
  | "rejected"
  | "native";

export interface DesktopUpdateBannerProps {
  phase: UpdateBannerPhase;
  /** 0..1 progress when `phase === "downloading"`. */
  progress?: number | undefined;
  /** Seconds remaining when `phase === "countdown"`. */
  secs?: number | undefined;
  /** Target build label (e.g. `v0.48.3` or `Desktop v0.49.0`). */
  versionLabel?: string | undefined;
  /** User already pressed reload while downloading. */
  requested?: boolean | undefined;
  /** Countdown paused manually. */
  paused?: boolean | undefined;
  onAction: () => void;
  onTogglePause?: (() => void) | undefined;
}

/**
 * Full-width top work-area banner for Web SPA & Native shell updates (L19).
 * 32 design px high, pushes content down without overlapping, folds labels
 * right-to-left when narrow while keeping `⌘R` inline (L51/L63).
 */
export function DesktopUpdateBanner({
  phase,
  progress = 0.64,
  secs = 3,
  versionLabel = "v0.48.3",
  requested = false,
  paused = false,
  onAction,
  onTogglePause,
}: DesktopUpdateBannerProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const designWidth = useElementDesignWidth(rootRef);
  const compact = designWidth < 540;
  const tight = designWidth < 420;

  const isWarn = phase === "failed" || phase === "rejected";
  const tone = isWarn ? tokens.tones.warning : tokens.tones.info;
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  let headline = "";
  let detailText = "";
  let actionText = "Reload";
  let actionLabel = "Reload into new version";
  let actionTone: "primary" | "neutral" | "danger" = "primary";

  switch (phase) {
    case "downloading":
      headline = requested ? `Reloading when ready · ${String(pct)}%` : `New version ${versionLabel}`;
      detailText = requested ? "Swaps automatically once cached" : `Downloading ${String(pct)}%`;
      actionText = requested ? "Cancel" : "Reload when ready";
      actionLabel = requested ? "Cancel queued reload" : "Reload as soon as download completes";
      actionTone = requested ? "neutral" : "primary";
      break;
    case "countdown":
      headline = `New version ${versionLabel} ready`;
      detailText = paused ? "Auto-reload paused" : `Reloading in ${String(Math.max(0, secs))} s`;
      actionText = "Reload now";
      actionLabel = "Reload into new version now";
      actionTone = "primary";
      break;
    case "held":
      headline = `New version ${versionLabel} ready`;
      detailText = "Held while typing or active";
      actionText = "Reload";
      actionLabel = "Reload into new version now";
      actionTone = "primary";
      break;
    case "manual":
      headline = `New version ${versionLabel} ready`;
      detailText = "Downloaded and cached locally";
      actionText = "Reload";
      actionLabel = "Reload into new version";
      actionTone = "primary";
      break;
    case "failed":
      headline = `New version ${versionLabel} · download paused`;
      detailText = "Staying on current build · automatic retry in 60 s";
      actionText = "Retry";
      actionLabel = "Retry update download";
      actionTone = "neutral";
      break;
    case "rejected":
      headline = "The new version did not start";
      detailText = "Rolled back to the build that works";
      actionText = "Try again";
      actionLabel = "Try the new build again";
      actionTone = "neutral";
      break;
    case "native":
      headline = `Cowboy Desktop ${versionLabel} ready`;
      detailText = "Native shell update staged · active agent sessions keep running";
      actionText = "Restart app";
      actionLabel = "Restart Cowboy Desktop to apply native update";
      actionTone = "primary";
      break;
  }

  return (
    <Box
      ref={rootRef}
      role="status"
      aria-live="polite"
      data-desktop-update-banner={phase}
      data-update-action={actionText}
      sx={{
        position: "relative",
        flexShrink: 0,
        minWidth: 0,
        bgcolor: tokens.surface.elevated,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        fontFamily: UI_FONT_FAMILY.ui,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          height: uiSize(32),
          pl: uiSize(10),
          pr: uiSize(6),
          minWidth: 0,
        }}
      >
        <Box
          component="span"
          sx={{ display: "inline-flex", flexShrink: 0, color: tone.fg, lineHeight: 0 }}
        >
          {isWarn ? <WarningAmberRounded sx={g14} /> : <SystemUpdateAltRounded sx={g14} />}
        </Box>
        <Text role="caption" weight={UI_WEIGHT.strong} truncate sx={{ flex: "0 1 auto", minWidth: 0 }}>
          {headline}
        </Text>
        {!compact && detailText ? (
          <>
            <Text role="caption" tone="muted" sx={{ flexShrink: 0 }}>
              ·
            </Text>
            <Text
              role="caption"
              tone="secondary"
              truncate
              tabular
              sx={{ flex: "1 1 0px", minWidth: 0 }}
            >
              {detailText}
            </Text>
          </>
        ) : (
          <Box sx={{ flex: 1, minWidth: 0 }} />
        )}

        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
          {phase === "countdown" && onTogglePause ? (
            <ChromeAction
              label={paused ? "Resume automatic reload countdown" : "Pause automatic reload countdown"}
              icon={paused ? <PlayArrowRounded fontSize="inherit" /> : <PauseRounded fontSize="inherit" />}
              text={tight ? undefined : paused ? "Resume" : "Pause"}
              shortcut="Esc"
              onClick={onTogglePause}
            />
          ) : null}
          <ChromeAction
            label={actionLabel}
            icon={<RefreshRounded fontSize="inherit" />}
            text={tight ? undefined : actionText}
            shortcut="⌘R"
            tone={actionTone}
            scope="global"
            onClick={onAction}
          />
        </Box>
      </Box>

      {/* Subtle hairline download progress track at bottom edge (only while downloading). */}
      {phase === "downloading" ? (
        <Box
          aria-hidden
          sx={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: "2px",
            bgcolor: tokens.border.subtle,
            overflow: "hidden",
          }}
        >
          <Box
            sx={{
              height: "100%",
              width: `${String(pct)}%`,
              bgcolor: tone.solid,
              transition: `width ${UI_MOTION.fast}`,
            }}
          />
        </Box>
      ) : null}
    </Box>
  );
}

// ===========================================================================
// State 3 — ProductSessionGuard Reminder Chip & Lock State (␣TA)
// ===========================================================================

export type SessionGuardPurpose = "passkey" | "primary";
export type SessionGuardMethod = "passkey" | "password" | "oidc";

export interface DesktopSessionGuardChipProps {
  purpose: SessionGuardPurpose;
  remainingLabel: string;
  urgent?: boolean | undefined;
  onOpen: () => void;
}

/** Top-bar verification reminder chip (`␣TA`) before hard lock deadline. */
export function DesktopSessionGuardChip({
  purpose,
  remainingLabel,
  urgent = false,
  onOpen,
}: DesktopSessionGuardChipProps): React.JSX.Element {
  const actionLabel = purpose === "passkey" ? "Passkey" : "Sign in";
  const fullLabel =
    purpose === "passkey"
      ? `Passkey check in ${remainingLabel}`
      : `Sign in again within ${remainingLabel}`;
  return (
    <ChromeAction
      label={fullLabel}
      icon={purpose === "passkey" ? <FingerprintRounded fontSize="inherit" /> : <LoginRounded fontSize="inherit" />}
      text={`${actionLabel} · ${remainingLabel}`}
      shortcut="␣TA"
      tone={urgent ? "danger" : "neutral"}
      dot={urgent ? undefined : "warning"}
      opens
      scope="global"
      onClick={onOpen}
    />
  );
}

export interface DesktopSessionGuardModalProps {
  purpose: SessionGuardPurpose;
  locked: boolean;
  accountLabel: string;
  remainingLabel?: string | undefined;
  error?: string | undefined;
  onVerify: (method: SessionGuardMethod) => void;
  onSignOut: () => void;
  onDismiss?: (() => void) | undefined;
}

/**
 * ProductSessionGuard verification modal (approaching reminder or required lock).
 *
 * - Approaching (`locked: false`): dismissible via `CloseAction` (`× Esc`) and
 *   backdrop click (L57/L72).
 * - Required (`locked: true`): full frosted scrim over workspace, `Overlay`
 *   omits `onClose` (no dismiss button), backdrop click is a deliberate no-op,
 *   offering only verification or explicit Sign out.
 */
export function DesktopSessionGuardModal({
  purpose,
  locked,
  accountLabel,
  remainingLabel = "14m",
  error,
  onVerify,
  onSignOut,
  onDismiss,
}: DesktopSessionGuardModalProps): React.JSX.Element {
  const tokens = useUiTokens();
  const [method, setMethod] = useState<SessionGuardMethod>("passkey");
  const [methodMenuOpen, setMethodMenuOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const title =
    purpose === "passkey"
      ? locked
        ? "Unlock Cowboy"
        : "Passkey check approaching"
      : locked
        ? "Sign in again"
        : "Primary sign-in approaching";

  const subtitle = locked
    ? `${accountLabel} · verification required`
    : `${accountLabel} · due in ${remainingLabel}`;

  const description =
    purpose === "passkey"
      ? locked
        ? "Your scheduled Passkey check is due. Verify locally to unlock this view; running agents continue in the background."
        : "Your scheduled Passkey check is approaching. Verify now without interrupting running agents."
      : locked
        ? "Your service's primary-login limit has been reached. Reauthenticate with the same method that started this browser session; running agents continue in the background."
        : "Your service's primary-login deadline is approaching. Reauthenticate now without interrupting running agents.";

  const availableMethods: readonly { id: SessionGuardMethod; title: string; detail: string }[] =
    purpose === "passkey"
      ? [{ id: "passkey", title: "Passkey", detail: "Touch ID / Face ID / Security key" }]
      : [
          { id: "passkey", title: "Passkey", detail: "Hardware authenticator on this device" },
          { id: "password", title: "Password", detail: "Account password" },
          { id: "oidc", title: "External SSO", detail: "Cardea / OIDC sign-in handoff" },
        ];

  const handleVerify = (): void => {
    setBusy(true);
    onVerify(method);
    setTimeout(() => setBusy(false), 300);
  };

  const primaryButtonLabel =
    method === "passkey"
      ? "Verify with Passkey"
      : method === "password"
        ? "Verify password"
        : "Continue with Cardea SSO";

  return (
    <Box
      data-session-lock-backdrop={locked ? "true" : undefined}
      sx={{
        position: "absolute",
        inset: 0,
        ...(locked
          ? {
              backdropFilter: "blur(24px) saturate(65%)",
              WebkitBackdropFilter: "blur(24px) saturate(65%)",
            }
          : {}),
      }}
    >
      <ModalLayer onDismiss={() => (!locked ? onDismiss?.() : undefined)} closeOnEscape={!locked}>
        <Overlay
          intent="confirm"
          size="compact"
          title={title}
          subtitle={subtitle}
          onClose={!locked ? onDismiss : undefined}
          headerActions={
            locked ? (
              <Box
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: uiSize(4),
                  px: uiSize(7),
                  height: uiSize(22),
                  borderRadius: `${String(UI_RADIUS.inset)}px`,
                  bgcolor: tokens.tones.warning.bg,
                  border: `1px solid ${tokens.tones.warning.border}`,
                  color: tokens.tones.warning.fg,
                  ...UI_CHIP_LABEL,
                }}
              >
                <LockOutlined sx={{ fontSize: uiSize(12) }} />
                <span>Locked</span>
              </Box>
            ) : undefined
          }
          shortcuts={locked ? [{ keys: "␣TA", label: "focus verification" }] : []}
          footer={
            <>
              {locked ? (
                <Action
                  variant="danger"
                  icon={<LogoutRounded fontSize="inherit" />}
                  trailingIcon={<OpensChevron />}
                  disabled={busy}
                  onClick={onSignOut}
                >
                  Sign out
                </Action>
              ) : null}
              <Action
                variant="primary"
                icon={
                  method === "passkey" ? (
                    <FingerprintRounded fontSize="inherit" />
                  ) : (
                    <VerifiedUserOutlined fontSize="inherit" />
                  )
                }
                shortcut="⌘↵"
                pending={busy}
                disabled={method === "password" && password.length === 0}
                onClick={handleVerify}
              >
                {primaryButtonLabel}
              </Action>
            </>
          }
        >
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(12) }}>
            <Text role="body" tone="secondary">
              {description}
            </Text>

            {error ? (
              <Notice tone="error" compact icon={<ErrorOutlineOutlined sx={g14} />}>
                {error}
              </Notice>
            ) : null}

            {availableMethods.length > 1 ? (
              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: uiSize(8) }}>
                <Text role="caption" tone="muted">
                  Verification method
                </Text>
                <ChoiceMenu<SessionGuardMethod>
                  label="Verification method"
                  value={method}
                  options={availableMethods}
                  chord="M"
                  open={methodMenuOpen}
                  onOpenChange={setMethodMenuOpen}
                  onChange={(next) => {
                    setMethod(next);
                    setMethodMenuOpen(false);
                  }}
                />
              </Box>
            ) : null}

            {method === "password" ? (
              <KeyClaim keys={["Esc", "↵"]} active>
                <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6) }}>
                  <Surface variant="inset" radius="control" sx={{ px: uiSize(9), py: uiSize(6) }}>
                    <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.sm }}>
                      {accountLabel}
                    </Text>
                  </Surface>
                  <Box
                    component="input"
                    type="password"
                    value={password}
                    placeholder="Current password"
                    aria-label="Current password"
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
                    sx={{
                      width: "100%",
                      boxSizing: "border-box",
                      px: uiSize(9),
                      py: uiSize(7),
                      borderRadius: `${String(UI_RADIUS.control)}px`,
                      bgcolor: tokens.surface.inset,
                      border: `1px solid ${tokens.border.strong}`,
                      color: tokens.text.primary,
                      fontFamily: UI_FONT_FAMILY.ui,
                      fontSize: UI_TYPE.base,
                      outline: "none",
                      "&:focus": { borderColor: tokens.border.focus },
                    }}
                  />
                </Box>
              </KeyClaim>
            ) : null}

            <Notice tone="neutral" compact icon={<InfoOutlined sx={g14} />}>
              Running agents and background tasks stay active on hawk and OVH while this view is locked.
            </Notice>
          </Box>
        </Overlay>
      </ModalLayer>
    </Box>
  );
}

// ===========================================================================
// State 4 — Quota-Exhausted / Account Parked / Uncertain Effect Recovery
// ===========================================================================

export interface DesktopQuotaExhaustedStripProps {
  mark?: ReactNode | undefined;
  displayName: string;
  limitDetails: string;
  activeTurn: boolean;
  onRefresh: () => void;
  onSwitchAccount: () => void;
}

/**
 * Single-line Prompt register strip for an exhausted subscription quota window.
 * Colour stays on the warning glyph (same calm grammar as Attention Banner §6).
 */
export function DesktopQuotaExhaustedStrip({
  mark,
  displayName,
  limitDetails,
  activeTurn,
  onRefresh,
  onSwitchAccount,
}: DesktopQuotaExhaustedStripProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const designWidth = useElementDesignWidth(rootRef);
  const compact = designWidth < 520;

  return (
    <Box
      ref={rootRef}
      role="status"
      aria-live="polite"
      data-desktop-quota-exhausted="true"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        height: uiSize(30),
        pl: uiSize(10),
        pr: uiSize(6),
        minWidth: 0,
        bgcolor: tokens.surface.subtle,
        borderBottom: `1px solid ${tokens.border.subtle}`,
        fontFamily: UI_FONT_FAMILY.ui,
      }}
    >
      <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, color: tokens.tones.warning.fg, lineHeight: 0 }}>
        <WarningAmberRounded sx={g14} />
      </Box>
      {mark ? (
        <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, lineHeight: 0 }}>
          {mark}
        </Box>
      ) : null}
      <Text role="caption" weight={UI_WEIGHT.strong} truncate sx={{ flexShrink: 0 }}>
        {displayName}
      </Text>
      <Text role="caption" tone="secondary" truncate sx={{ flex: "1 1 0px", minWidth: 0 }}>
        {`· ${limitDetails} · ${activeTurn ? "Waiting for capacity" : "Sending may wait"}`}
      </Text>
      <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
        <ChromeAction
          label="Switch session account in Run Configuration"
          icon={<SwapHorizRounded fontSize="inherit" />}
          text={compact ? undefined : "Switch account"}
          shortcut="␣TR"
          opens
          scope="global"
          onClick={onSwitchAccount}
        />
        <ChromeAction
          label="Refresh shared Service usage snapshot"
          icon={<RefreshRounded fontSize="inherit" />}
          shortcut="␣TU"
          scope="global"
          onClick={onRefresh}
        />
      </Box>
    </Box>
  );
}

export interface DesktopAccountParkedStripProps {
  mark?: ReactNode | undefined;
  accountTitle: string;
  parkedReason: string;
  /** Present when an unacknowledged uncertain target effect holds the queue. */
  uncertainEffect?: { method: string; sequence: number } | undefined;
  onAcknowledge?: (() => void) | undefined;
  onOpenAccountSettings: () => void;
}

/** Single-line register strip for a parked governed account or uncertain effect. */
export function DesktopAccountParkedStrip({
  mark,
  accountTitle,
  parkedReason,
  uncertainEffect,
  onAcknowledge,
  onOpenAccountSettings,
}: DesktopAccountParkedStripProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const designWidth = useElementDesignWidth(rootRef);
  const compact = designWidth < 540;
  const tone = uncertainEffect ? tokens.tones.error : tokens.tones.warning;

  return (
    <Box
      ref={rootRef}
      role={uncertainEffect ? "alert" : "status"}
      aria-live="polite"
      data-desktop-account-parked="true"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(8),
        height: uiSize(30),
        pl: uiSize(10),
        pr: uiSize(6),
        minWidth: 0,
        bgcolor: uncertainEffect ? tone.bg : tokens.surface.subtle,
        borderBottom: `1px solid ${uncertainEffect ? tone.border : tokens.border.subtle}`,
        fontFamily: UI_FONT_FAMILY.ui,
      }}
    >
      <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, color: tone.fg, lineHeight: 0 }}>
        {uncertainEffect ? <ErrorOutlineOutlined sx={g14} /> : <WarningAmberRounded sx={g14} />}
      </Box>
      {mark ? (
        <Box component="span" sx={{ display: "inline-flex", flexShrink: 0, lineHeight: 0 }}>
          {mark}
        </Box>
      ) : null}
      <Text role="caption" weight={UI_WEIGHT.strong} truncate sx={{ flexShrink: 0 }}>
        {accountTitle}
      </Text>
      <Text role="caption" tone="secondary" truncate sx={{ flex: "1 1 0px", minWidth: 0 }}>
        {`· ${parkedReason}`}
      </Text>
      <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
        {uncertainEffect && onAcknowledge ? (
          <ChromeAction
            label={`Acknowledge uncertain ${uncertainEffect.method} #${String(uncertainEffect.sequence)}`}
            icon={<VerifiedUserOutlined fontSize="inherit" />}
            text={compact ? undefined : "Acknowledge"}
            shortcut="␣A"
            tone="danger"
            opens
            scope="global"
            onClick={onAcknowledge}
          />
        ) : null}
        <ChromeAction
          label="Open account controls in Settings"
          icon={<SettingsOutlined fontSize="inherit" />}
          shortcut="␣,"
          opens
          scope="global"
          onClick={onOpenAccountSettings}
        />
      </Box>
    </Box>
  );
}

export interface DesktopUncertainEffectModalProps {
  sessionLabel: string;
  method: string;
  sequence: number;
  checkGuidance: string;
  stale?: boolean | undefined;
  error?: string | undefined;
  onAcknowledge: () => void;
  onClose: () => void;
}

/**
 * Uncertain Effect acknowledgement confirm modal (L57/L65/L79).
 * Header `CloseAction` (`× Esc`), zero footer Cancel button, exact target
 * `(session, method, sequence)` bound so a changed effect fails closed.
 */
export function DesktopUncertainEffectModal({
  sessionLabel,
  method,
  sequence,
  checkGuidance,
  stale = false,
  error,
  onAcknowledge,
  onClose,
}: DesktopUncertainEffectModalProps): React.JSX.Element {
  return (
    <ModalLayer onDismiss={onClose} closeOnEscape>
      <Overlay
        intent="confirm"
        size="compact"
        title="Acknowledge an uncertain effect?"
        subtitle={`${sessionLabel} · sequence #${String(sequence)}`}
        onClose={onClose}
        footer={
          <Action
            variant="primary"
            icon={<VerifiedUserOutlined fontSize="inherit" />}
            shortcut="⌘↵"
            disabled={stale}
            onClick={onAcknowledge}
          >
            I checked the target
          </Action>
        }
      >
        <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(10) }}>
          <Text role="body" tone="secondary">
            The reply to a{" "}
            <Text role="mono" tone="primary" as="code">
              {method}
            </Text>{" "}
            request was lost across a restart, so Cowboy cannot tell whether it changed its target.
          </Text>
          <Surface variant="inset" radius="inset" sx={{ px: uiSize(10), py: uiSize(8) }}>
            <Box sx={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", columnGap: uiSize(12), rowGap: uiSize(4) }}>
              <Text role="micro" tone="muted">
                Session
              </Text>
              <Text role="mono" tone="primary" truncate sx={{ fontSize: UI_TYPE.sm }}>
                {sessionLabel}
              </Text>
              <Text role="micro" tone="muted">
                Method
              </Text>
              <Text role="mono" tone="primary" truncate sx={{ fontSize: UI_TYPE.sm }}>
                {method}
              </Text>
              <Text role="micro" tone="muted">
                Sequence
              </Text>
              <Text role="mono" tone="primary" tabular sx={{ fontSize: UI_TYPE.sm }}>
                {`#${String(sequence)}`}
              </Text>
            </Box>
          </Surface>
          <Text role="caption" tone="secondary">
            {`${checkGuidance} Acknowledging releases this session's queue; Cowboy never resends the request.`}
          </Text>
          {stale ? (
            <Notice tone="warning" compact icon={<WarningAmberRounded sx={g14} />}>
              The uncertain effect changed. Close this and review it again.
            </Notice>
          ) : null}
          {error ? (
            <Notice tone="error" compact icon={<ErrorOutlineOutlined sx={g14} />}>
              {error}
            </Notice>
          ) : null}
        </Box>
      </Overlay>
    </ModalLayer>
  );
}

// ===========================================================================
// State 5 — Prior-Send Decision Modal
// ===========================================================================

export interface PriorSendHeldRow {
  readonly id: string;
  readonly text: string;
  readonly attachments: number;
}

export interface DesktopPriorSendModalProps {
  rows: readonly PriorSendHeldRow[];
  saving?: boolean | undefined;
  error?: string | undefined;
  onRetryOld: () => void;
  onIgnoreAndSend: () => void;
  onClose: () => void;
}

/**
 * Prior-Send decision modal (`PriorSendDecisionSheet.tsx` in Cockpit v4).
 * Replaces legacy `borderLeft: 2` edge stripes with inset `Surface` hairline
 * cards (L9), uses `CloseAction` header `× Esc` with no footer Cancel button
 * (L57/L79), and gives explicit keyboard paths `R` / `⌘↵`.
 */
export function DesktopPriorSendModal({
  rows,
  saving = false,
  error,
  onRetryOld,
  onIgnoreAndSend,
  onClose,
}: DesktopPriorSendModalProps): React.JSX.Element {
  const tokens = useUiTokens();
  const title =
    rows.length === 1 ? "Previous message unconfirmed" : "Previous messages unconfirmed";

  return (
    <ModalLayer onDismiss={() => (!saving ? onClose() : undefined)} closeOnEscape={!saving}>
      <Overlay
        intent="confirm"
        size="compact"
        title={title}
        subtitle="Ignored messages are preserved in Drafts"
        onClose={!saving ? onClose : undefined}
        footer={
          <>
            <Action
              variant="secondary"
              icon={<RefreshRounded fontSize="inherit" />}
              shortcut="R"
              disabled={saving}
              onClick={onRetryOld}
            >
              Retry old
            </Action>
            <Action
              variant="primary"
              icon={<DraftsOutlined fontSize="inherit" />}
              shortcut="⌘↵"
              pending={saving}
              onClick={onIgnoreAndSend}
            >
              {saving ? "Saving…" : "Ignore & send"}
            </Action>
          </>
        }
      >
        <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(10) }}>
          <Text role="body" tone="secondary">
            Retry the earlier message, or send your new one. Ignored messages are kept in Drafts.
          </Text>
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(6) }}>
            {rows.slice(0, 2).map((row) => (
              <Surface
                key={row.id}
                variant="inset"
                radius="control"
                sx={{
                  px: uiSize(10),
                  py: uiSize(8),
                  display: "flex",
                  flexDirection: "column",
                  gap: uiSize(4),
                }}
              >
                <Text
                  role="body"
                  tone="secondary"
                  sx={{
                    display: "-webkit-box",
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: "vertical",
                    overflow: "hidden",
                    overflowWrap: "anywhere",
                  }}
                >
                  {row.text.trim() || "Message with attachments"}
                </Text>
                {row.attachments > 0 ? (
                  <Box
                    sx={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: uiSize(4),
                      color: tokens.text.muted,
                    }}
                  >
                    <AttachFileOutlined sx={{ fontSize: uiSize(12) }} />
                    <Text role="micro" tone="muted">
                      {`${String(row.attachments)} ${row.attachments === 1 ? "attachment" : "attachments"}`}
                    </Text>
                  </Box>
                ) : null}
              </Surface>
            ))}
          </Box>
          {rows.length > 2 ? (
            <Text role="caption" tone="muted">
              {`And ${String(rows.length - 2)} more unconfirmed`}
            </Text>
          ) : null}
          {error ? (
            <Notice tone="error" compact icon={<ErrorOutlineOutlined sx={g14} />}>
              {error}
            </Notice>
          ) : null}
        </Box>
      </Overlay>
    </ModalLayer>
  );
}

// ===========================================================================
// State 6 — Empty Workspace (0 sessions) + Read-Only System Session
// ===========================================================================

export interface DesktopEmptyWorkspaceStageProps {
  machineCount?: number | undefined;
  workspaceCount?: number | undefined;
  onNewSession: () => void;
  onOpenPalette: () => void;
  onOpenSettings: () => void;
}

/**
 * Empty workspace (0 sessions) full Cockpit v4 stage: quiet 0-session Sidebar
 * rail beside a calm, keyboard-first centered Work Stage prompt.
 */
export function DesktopEmptyWorkspaceStage({
  machineCount = 3,
  workspaceCount = 8,
  onNewSession,
  onOpenPalette,
  onOpenSettings,
}: DesktopEmptyWorkspaceStageProps): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-desktop-empty-workspace="true"
      sx={{
        display: "flex",
        minHeight: uiSize(380),
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        overflow: "hidden",
        bgcolor: tokens.surface.canvas,
      }}
    >
      {/* Quiet empty Sidebar rail (240px min per L32) */}
      <Box
        sx={{
          width: uiSize(240),
          flexShrink: 0,
          bgcolor: tokens.surface.subtle,
          borderRight: `1px solid ${tokens.border.subtle}`,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <Box
          sx={{
            height: uiSize(34),
            px: uiSize(10),
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderBottom: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <Text role="caption" weight={UI_WEIGHT.heading}>
            Workspace
          </Text>
          <ChromeAction
            label="Create new session or draft"
            icon={<AddRounded fontSize="inherit" />}
            dropdown
            shortcut="␣N"
            scope="global"
            onClick={onNewSession}
          />
        </Box>
        <Box
          sx={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: uiSize(6),
            p: uiSize(16),
            textAlign: "center",
          }}
        >
          <Text role="caption" tone="muted">
            No sessions yet
          </Text>
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
            <Keycap keys="␣NS" size="xs" scope="global" />
            <Text role="micro" tone="muted">
              to start one
            </Text>
          </Box>
        </Box>
      </Box>

      {/* Centered Work Stage empty state */}
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          p: uiSize(24),
          bgcolor: tokens.surface.panel,
        }}
      >
        <Box
          sx={{
            maxWidth: uiSize(420),
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
            gap: uiSize(12),
          }}
        >
          <Surface
            variant="subtle"
            radius="panel"
            sx={{
              width: uiSize(40),
              height: uiSize(40),
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: tokens.accent.fg,
            }}
          >
            <TerminalOutlined sx={{ fontSize: uiSize(20) }} />
          </Surface>
          <Box sx={{ display: "flex", flexDirection: "column", gap: uiSize(4) }}>
            <Text role="title" as="h3" sx={{ m: 0 }}>
              Start your first session
            </Text>
            <Text role="body" tone="secondary">
              Pick a repository and Provider on any connected Machine, or create a standalone draft.
            </Text>
          </Box>
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: uiSize(8), flexWrap: "wrap", mt: uiSize(4) }}>
            <Action
              variant="primary"
              density="comfortable"
              icon={<AddRounded fontSize="inherit" />}
              shortcut="␣NS"
              shortcutScope="global"
              onClick={onNewSession}
            >
              New session
            </Action>
            <Action
              variant="secondary"
              density="comfortable"
              icon={<KeyboardCommandKeyRounded fontSize="inherit" />}
              shortcut="␣K"
              shortcutScope="global"
              onClick={onOpenPalette}
            >
              Command palette
            </Action>
            <Action
              variant="subtle"
              density="comfortable"
              icon={<SettingsOutlined fontSize="inherit" />}
              shortcut="␣,"
              shortcutScope="global"
              trailingIcon={<OpensChevron />}
              onClick={onOpenSettings}
            >
              Settings
            </Action>
          </Box>
          <Text role="micro" tone="muted" tabular sx={{ mt: uiSize(4) }}>
            {`${String(machineCount)} machines online · ${String(workspaceCount)} workspaces ready`}
          </Text>
        </Box>
      </Box>
    </Box>
  );
}

export interface DesktopReadOnlySystemSessionProps {
  title: string;
  subtitle: string;
  entries: readonly { id: string; timestamp: string; summary: string; detail: string }[];
  onForkToEditable?: (() => void) | undefined;
  onOpenSettings?: (() => void) | undefined;
}

/**
 * Read-only system session surface (`active.system === true`).
 * Occupies full stage with NO Prompt composer pane (mirroring L38) and mounts
 * a calm `Notice tone="neutral"` rail explaining controller ownership.
 */
export function DesktopReadOnlySystemSession({
  title,
  subtitle,
  entries,
  onForkToEditable,
  onOpenSettings,
}: DesktopReadOnlySystemSessionProps): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      data-desktop-readonly-system-session="true"
      sx={{
        display: "flex",
        flexDirection: "column",
        border: `1px solid ${tokens.border.subtle}`,
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        overflow: "hidden",
        bgcolor: tokens.surface.panel,
      }}
    >
      {/* Full-stage pane header */}
      <Box
        sx={{
          height: uiSize(34),
          px: uiSize(10),
          display: "flex",
          alignItems: "center",
          gap: uiSize(8),
          bgcolor: tokens.surface.subtle,
          borderBottom: `1px solid ${tokens.border.subtle}`,
        }}
      >
        <LockOutlined sx={{ fontSize: uiSize(14), color: tokens.text.muted, flexShrink: 0 }} />
        <Text role="caption" weight={UI_WEIGHT.strong} truncate>
          {title}
        </Text>
        <Text role="caption" tone="muted" truncate sx={{ flex: 1 }}>
          {`· ${subtitle}`}
        </Text>
        <StatusGlyph status="done" label="View-only system session" size={13} />
        <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4), flexShrink: 0 }}>
          {onForkToEditable ? (
            <ChromeAction
              label="Fork into an editable session"
              icon={<CallSplitRounded fontSize="inherit" />}
              shortcut="␣TF"
              scope="global"
              onClick={onForkToEditable}
            />
          ) : null}
          {onOpenSettings ? (
            <ChromeAction
              label="Open system settings"
              icon={<SettingsOutlined fontSize="inherit" />}
              shortcut="␣,"
              opens
              scope="global"
              onClick={onOpenSettings}
            />
          ) : null}
        </Box>
      </Box>

      {/* Calm neutral notice explaining why no Prompt pane is mounted */}
      <Box sx={{ p: uiSize(10), pb: 0 }}>
        <Notice
          tone="neutral"
          compact
          icon={<LockOutlined sx={g14} />}
          title="View-only system session — managed by Cowboy"
          action={
            onForkToEditable ? (
              <Action
                variant="subtle"
                icon={<CallSplitRounded fontSize="inherit" />}
                shortcut="␣TF"
                shortcutScope="global"
                onClick={onForkToEditable}
              >
                Fork
              </Action>
            ) : undefined
          }
        >
          Prompts are disabled for controller-managed maintenance and automation transcripts.
        </Notice>
      </Box>

      {/* Read-only transcript feed */}
      <Box sx={{ p: uiSize(12), display: "flex", flexDirection: "column", gap: uiSize(8) }}>
        {entries.map((entry) => (
          <Surface
            key={entry.id}
            variant="subtle"
            radius="control"
            sx={{ px: uiSize(10), py: uiSize(8), display: "flex", flexDirection: "column", gap: uiSize(3) }}
          >
            <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8) }}>
              <FirstLineGlyph linePx={11.5} lineHeight={1.45} sx={{ color: tokens.tones.success.fg }}>
                <StatusDot tone="success" size={6} />
              </FirstLineGlyph>
              <Text role="body" weight={UI_WEIGHT.medium} truncate sx={{ flex: 1 }}>
                {entry.summary}
              </Text>
              <Text role="mono" tone="muted" tabular sx={{ fontSize: UI_TYPE.xs, flexShrink: 0 }}>
                {entry.timestamp}
              </Text>
            </Box>
            <Text role="caption" tone="secondary" sx={{ pl: uiSize(14) }}>
              {entry.detail}
            </Text>
          </Surface>
        ))}
      </Box>

      <Divider />

      {/* Full-stage status footer mirrors L38 (no Prompt pane) */}
      <Box
        sx={{
          height: uiSize(26),
          px: uiSize(10),
          display: "flex",
          alignItems: "center",
          gap: uiSize(10),
          bgcolor: tokens.surface.subtle,
        }}
      >
        <Text role="mono" tone="muted" sx={{ fontSize: UI_TYPE.xs, fontWeight: UI_WEIGHT.strong }}>
          VIEW-ONLY
        </Text>
        <Text role="micro" tone="muted">
          Full stage · no Prompt pane · managed by hawk controller
        </Text>
        <Box sx={{ flex: 1 }} />
        <KeyScope focused>
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(6) }}>
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
              <Keycap keys="J K" size="xs" />
              <Text role="micro" tone="muted">
                Scroll
              </Text>
            </Box>
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
              <Keycap keys="y" size="xs" />
              <Text role="micro" tone="muted">
                Copy
              </Text>
            </Box>
            <Box sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(4) }}>
              <Keycap keys="G" size="xs" />
              <Text role="micro" tone="muted">
                Latest
              </Text>
            </Box>
          </Box>
        </KeyScope>
      </Box>
    </Box>
  );
}

/** Shared helper for wrapping isolated modal previews in stories (L74 KeyClaimRoot). */
export function ResilienceModalStage({
  height = 460,
  children,
}: {
  height?: number | undefined;
  children: ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  return (
    <Box
      sx={{
        position: "relative",
        height: uiSize(height),
        borderRadius: `${String(UI_RADIUS.panel)}px`,
        border: `1px solid ${tokens.border.subtle}`,
        overflow: "hidden",
        bgcolor: tokens.surface.canvas,
      }}
    >
      {/* Dimmed mock cockpit backdrop behind the modal scrim */}
      <Box
        aria-hidden
        sx={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          opacity: 0.72,
          pointerEvents: "none",
        }}
      >
        <Box
          sx={{
            height: uiSize(34),
            px: uiSize(12),
            display: "flex",
            alignItems: "center",
            gap: uiSize(10),
            bgcolor: tokens.surface.subtle,
            borderBottom: `1px solid ${tokens.border.subtle}`,
          }}
        >
          <Text role="caption" weight={UI_WEIGHT.strong}>
            1 · cardea-v3-cutover
          </Text>
          <Text role="caption" tone="muted">
            2 · apns-retry-jitter
          </Text>
        </Box>
        <Box sx={{ flex: 1, display: "flex", minHeight: 0 }}>
          <Box
            sx={{
              width: uiSize(220),
              bgcolor: tokens.surface.subtle,
              borderRight: `1px solid ${tokens.border.subtle}`,
              p: uiSize(12),
              display: "flex",
              flexDirection: "column",
              gap: uiSize(8),
            }}
          >
            <Text role="overline" tone="muted">
              Workspace
            </Text>
            <Text role="caption" tone="secondary">
              cardea-v3-cutover
            </Text>
            <Text role="caption" tone="muted">
              apns-retry-jitter
            </Text>
            <Text role="caption" tone="muted">
              garden-typography
            </Text>
          </Box>
          <Box sx={{ flex: 1, p: uiSize(16), bgcolor: tokens.surface.panel }}>
            <Text role="reading" tone="secondary">
              The outbox now stops retrying terminal 410s; the regression test is green. Next: verify
              the staging dry-run and confirm zero duplicate deliveries across controller restart.
            </Text>
          </Box>
        </Box>
      </Box>
      {children}
    </Box>
  );
}
