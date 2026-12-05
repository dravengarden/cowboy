import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import {
  UI_FONT_FAMILY,
  UI_MOTION,
  UI_RADIUS,
  type CowboyUiTokens,
  uiSize,
} from "../tokens/designTokens";
import { Keycap } from "../primitives/Keycap";
import { StatusDot } from "../primitives/StatusBadge";
import { useUiTokens } from "../primitives/useUiTokens";

export interface QuotaWindowReading {
  /** Short window label (`5h`, `W`, `Weekly`). */
  readonly windowLabel: string;
  /** Remaining quota percentage `0..100`. */
  readonly remaining: number;
  /** Compact reset countdown (`53m`, `5d3h`). */
  readonly resetIn?: string | undefined;
}

export interface QuotaGroupReading {
  readonly label: string;
  readonly windows: readonly QuotaWindowReading[];
}

export interface QuotaAccountReading {
  readonly id: string;
  readonly accountName: string;
  /** Stacked multi-provider rows (e.g. Husky → Gemini + Claude/GPT). */
  readonly groups?: readonly QuotaGroupReading[] | undefined;
  /** Single summary window (e.g. Lark 90% · Weekly · 5d7h). */
  readonly summary?: QuotaWindowReading | undefined;
}

export interface QuotaStripProps {
  accounts: readonly QuotaAccountReading[];
  /**
   * - `full`: Desktop always-visible 2-line instrument cluster in TopBar (`36px` tall).
   * - `compact`: Single-line StatusLine fallback when TopBar is hidden (`␣T`).
   * - `pill`: Lightweight Mobile floating top chip showing tightest/active quotas.
   */
  density?: "full" | "compact" | "pill" | undefined;
  /**
   * When true and `density="full"`, observes the enclosing ChromeBar / parent
   * width and progressively sheds to `compact` (< 1220px) or minimal `pill`
   * (< 940px) so TopBar T1 tabs are never starved on tight windows.
   */
  adaptive?: boolean | undefined;
  /**
   * When true, removes the outer bordered card shell so the telemetry embeds
   * seamlessly into a bottom Status Bar (`lualine` style).
   */
  frameless?: boolean | undefined;
  shortcut?: string | undefined;
  onInspect?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}

function useAdaptiveQuotaDensity(
  ref: React.RefObject<HTMLButtonElement | null>,
  density: "full" | "compact" | "pill",
  adaptive: boolean,
): "full" | "compact" | "pill" {
  const [resolved, setResolved] = useState<"full" | "compact" | "pill">(density);

  useEffect(() => {
    if (!adaptive || density !== "full") {
      setResolved(density);
      return undefined;
    }
    const el = ref.current;
    const host = el?.closest<HTMLElement>("[data-ui-chrome-bar]") ?? el?.parentElement;
    if (!host) return undefined;
    const sync = () => {
      const w = host.clientWidth;
      if (w <= 0) return;
      const next: "full" | "compact" | "pill" = w < 940 ? "pill" : w < 1220 ? "compact" : "full";
      setResolved((prev) => (prev === next ? prev : next));
    };
    sync();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(sync);
    observer.observe(host);
    return () => observer.disconnect();
  }, [adaptive, density, ref]);

  return adaptive && density === "full" ? resolved : density;
}

function quotaToneColor(remaining: number, tokens: CowboyUiTokens): string {
  if (remaining <= 10) return tokens.tones.error.fg;
  if (remaining <= 30) return tokens.tones.warning.fg;
  return tokens.text.primary;
}

function lowestRemaining(accounts: readonly QuotaAccountReading[]): number {
  let min = 100;
  for (const acc of accounts) {
    if (acc.summary) min = Math.min(min, acc.summary.remaining);
    for (const g of acc.groups ?? []) {
      for (const w of g.windows) min = Math.min(min, w.remaining);
    }
  }
  return min;
}

function FullAccountCell({
  account,
  tokens,
}: {
  account: QuotaAccountReading;
  tokens: CowboyUiTokens;
}): React.JSX.Element {
  if (account.groups && account.groups.length > 0) {
    return (
      <Box
        sx={{
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(8),
          px: uiSize(8),
          flexShrink: 0,
        }}
      >
        <Box
          component="span"
          sx={{ fontSize: uiSize(10.5), fontWeight: 700, color: tokens.text.primary }}
        >
          {account.accountName}
        </Box>
        <Box sx={{ display: "flex", flexDirection: "column", gap: "1px", lineHeight: 1.18 }}>
          {account.groups.map((group) => (
            <Box
              key={group.label}
              sx={{
                display: "grid",
                gridTemplateColumns: "66px repeat(2, auto)",
                alignItems: "baseline",
                columnGap: uiSize(8),
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: uiSize(9.5),
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <Box
                component="span"
                sx={{
                  fontFamily: UI_FONT_FAMILY.ui,
                  color: tokens.text.secondary,
                  fontWeight: 540,
                }}
              >
                {group.label}
              </Box>
              {group.windows.map((w) => (
                <Box
                  key={`${group.label}-${w.windowLabel}`}
                  component="span"
                  sx={{
                    display: "inline-flex",
                    alignItems: "baseline",
                    gap: uiSize(3),
                    whiteSpace: "nowrap",
                  }}
                >
                  <Box component="span" sx={{ color: tokens.text.muted }}>
                    {w.windowLabel}
                  </Box>
                  <Box
                    component="span"
                    sx={{ fontWeight: 720, color: quotaToneColor(w.remaining, tokens) }}
                  >
                    {`${String(w.remaining)}%`}
                  </Box>
                  {w.resetIn ? (
                    <Box
                      component="span"
                      sx={{
                        color:
                          w.remaining <= 30
                            ? quotaToneColor(w.remaining, tokens)
                            : tokens.text.muted,
                        opacity: 0.85,
                        fontSize: uiSize(9.5),
                      }}
                    >
                      {w.resetIn}
                    </Box>
                  ) : null}
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      </Box>
    );
  }

  const s = account.summary;
  if (!s) return <></>;
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: "1px",
        px: uiSize(8),
        lineHeight: 1.18,
        flexShrink: 0,
      }}
    >
      <Box
        sx={{
          display: "inline-flex",
          alignItems: "baseline",
          gap: uiSize(5),
          whiteSpace: "nowrap",
        }}
      >
        <Box
          component="span"
          sx={{ fontSize: uiSize(10.5), fontWeight: 700, color: tokens.text.primary }}
        >
          {account.accountName}
        </Box>
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: uiSize(10.5),
            fontWeight: 740,
            fontVariantNumeric: "tabular-nums",
            color: quotaToneColor(s.remaining, tokens),
          }}
        >
          {`${String(s.remaining)}%`}
        </Box>
      </Box>
      <Box
        component="span"
        sx={{
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: uiSize(9.5),
          color: tokens.text.muted,
          whiteSpace: "nowrap",
        }}
      >
        {s.resetIn ? `${s.windowLabel} · ${s.resetIn}` : s.windowLabel}
      </Box>
    </Box>
  );
}

function QuotaPillButton({
  rootRef,
  accounts,
  adaptive,
  shortcut,
  minPct,
  dotTone,
  onInspect,
  sx,
}: {
  rootRef: React.RefObject<HTMLButtonElement | null>;
  accounts: readonly QuotaAccountReading[];
  adaptive: boolean;
  shortcut: string;
  minPct: number;
  dotTone: "error" | "warning" | "success";
  onInspect?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const primary = accounts[0];
  const second = accounts[1];
  const primaryText = primary?.groups
    ? `${primary.accountName} ${primary.groups[0]?.windows.map((w) => `${String(w.remaining)}%`).join("·") ?? ""}`
    : primary?.summary
      ? `${primary.accountName} ${String(primary.summary.remaining)}%`
      : "Quota";

  return (
    <ButtonBase
      ref={rootRef}
      data-ui-quota-strip="pill"
      aria-label="Inspect account quotas"
      onClick={onInspect}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(6),
          height: adaptive ? uiSize(26) : uiSize(34),
          px: uiSize(9),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.panel,
          border: `1px solid ${minPct <= 30 ? tokens.tones.warning.border : tokens.border.strong}`,
          boxShadow: tokens.shadow.control,
          color: tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: uiSize(10.5),
          fontWeight: 640,
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          flexShrink: 0,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <StatusDot tone={dotTone} size={6} />
      <span>{primaryText}</span>
      {!adaptive && second?.summary ? (
        <Box component="span" sx={{ color: tokens.text.muted }}>
          {`· ${second.accountName} ${String(second.summary.remaining)}%`}
        </Box>
      ) : null}
      {adaptive && shortcut ? <Keycap keys={shortcut} size="xs" /> : null}
    </ButtonBase>
  );
}

function accountWindows(acc: QuotaAccountReading): { group: string; window: QuotaWindowReading }[] {
  if (acc.groups)
    return acc.groups.flatMap((g) => g.windows.map((w) => ({ group: g.label, window: w })));
  return acc.summary ? [{ group: "", window: acc.summary }] : [];
}

function windowName(label: string): string {
  return label === "W" ? "weekly" : label;
}

/** Tooltip: every group and window, always with its reset time. */
function accountBreakdown(acc: QuotaAccountReading): string {
  const rows = accountWindows(acc).map(
    ({ group, window: w }) =>
      `${group ? `${group} · ` : ""}${windowName(w.windowLabel)}: ${String(w.remaining)}% left${w.resetIn ? ` · resets in ${w.resetIn}` : ""}`,
  );
  return [acc.accountName, ...rows].join("\n");
}

function CompactQuotaButton({
  rootRef,
  accounts,
  frameless,
  shortcut,
  onInspect,
  sx,
}: {
  rootRef: React.RefObject<HTMLButtonElement | null>;
  accounts: readonly QuotaAccountReading[];
  frameless: boolean;
  shortcut: string;
  dotTone: "error" | "warning" | "success";
  onInspect?: (() => void) | undefined;
  sx?: SxProps<Theme> | undefined;
}): React.JSX.Element {
  const tokens = useUiTokens();

  return (
    <ButtonBase
      ref={rootRef}
      data-ui-quota-strip="compact"
      aria-label="Inspect account quotas"
      onClick={onInspect}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: uiSize(10),
          height: frameless ? uiSize(22) : uiSize(24),
          px: frameless ? uiSize(6) : uiSize(8),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: frameless ? "transparent" : tokens.surface.panel,
          border: frameless ? "1px solid transparent" : `1px solid ${tokens.border.subtle}`,
          color: tokens.text.secondary,
          whiteSpace: "nowrap",
          flexShrink: 0,
          transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}`,
          "&:hover": {
            bgcolor: tokens.surface.hover,
            borderColor: frameless ? "transparent" : tokens.border.strong,
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {accounts.map((acc, accIdx) => {
        const groups = acc.groups ?? (acc.summary ? [{ label: "", windows: [acc.summary] }] : []);
        if (groups.length === 0) return null;
        const multi = groups.length > 1;
        return (
          <Box
            key={acc.id}
            component="span"
            title={accountBreakdown(acc)}
            data-ui-quota-account={acc.id}
            sx={{
              display: "inline-flex",
              alignItems: "baseline",
              gap: uiSize(6),
              // Accounts are separated by a hairline rule with air on both sides.
              ...(accIdx > 0
                ? { pl: uiSize(10), borderLeft: `1px solid ${tokens.border.subtle}` }
                : {}),
            }}
          >
            <Box
              component="span"
              sx={{ fontSize: uiSize(9.5), fontWeight: 650, color: tokens.text.primary }}
            >
              {acc.accountName}
            </Box>
            {groups.map((g) => (
              <Box
                key={g.label || "only"}
                component="span"
                sx={{ display: "inline-flex", alignItems: "baseline", gap: uiSize(4) }}
              >
                {multi ? (
                  <Box
                    component="span"
                    sx={{ fontSize: uiSize(9.5), fontWeight: 560, color: tokens.text.muted }}
                  >
                    {g.label.split(/[ /]/)[0]}
                  </Box>
                ) : null}
                {g.windows.map((w) => (
                  <Box
                    key={w.windowLabel}
                    component="span"
                    sx={{ display: "inline-flex", alignItems: "baseline", gap: "2px" }}
                  >
                    <Box
                      component="span"
                      sx={{ fontSize: uiSize(9.5), fontWeight: 600, color: tokens.text.muted }}
                    >
                      {w.windowLabel}
                    </Box>
                    <Box
                      component="span"
                      sx={{
                        fontFamily: UI_FONT_FAMILY.mono,
                        fontSize: uiSize(9.5),
                        fontWeight: 700,
                        fontVariantNumeric: "tabular-nums",
                        color: quotaToneColor(w.remaining, tokens),
                      }}
                    >
                      {`${String(w.remaining)}%`}
                    </Box>
                  </Box>
                ))}
              </Box>
            ))}
          </Box>
        );
      })}
      {shortcut ? <Keycap keys={shortcut} size="xs" /> : null}
    </ButtonBase>
  );
}

/**
 * Always-visible Multi-Account Quota Telemetry Instrument Cluster.
 *
 * - Desktop Status Bar (`density="compact" frameless` or `density="full" frameless`):
 *   Native lualine telemetry segment without boxy outer chrome.
 * - Desktop TopBar (`density="full"`): Crisp hairline-divided 2-line telemetry cluster.
 * - Mobile Floating Top (`density="pill"`): Compact floating pill surfacing low-remaining warnings.
 */
export function QuotaStrip({
  accounts,
  density = "full",
  adaptive = false,
  frameless = false,
  shortcut = "␣TU",
  onInspect,
  sx,
}: QuotaStripProps): React.JSX.Element {
  const tokens = useUiTokens();
  const rootRef = useRef<HTMLButtonElement | null>(null);
  const effectiveDensity = useAdaptiveQuotaDensity(rootRef, density, adaptive);
  const minPct = lowestRemaining(accounts);
  const dotTone = minPct <= 10 ? "error" : minPct <= 30 ? "warning" : "success";

  if (effectiveDensity === "pill") {
    return (
      <QuotaPillButton
        rootRef={rootRef}
        accounts={accounts}
        adaptive={adaptive}
        shortcut={shortcut}
        minPct={minPct}
        dotTone={dotTone}
        onInspect={onInspect}
        sx={sx}
      />
    );
  }

  if (effectiveDensity === "compact") {
    return (
      <CompactQuotaButton
        rootRef={rootRef}
        accounts={accounts}
        frameless={frameless}
        shortcut={shortcut}
        dotTone={dotTone}
        onInspect={onInspect}
        sx={sx}
      />
    );
  }

  return (
    <ButtonBase
      ref={rootRef}
      data-ui-quota-strip="full"
      aria-label="Account usage & quota telemetry"
      onClick={onInspect}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          height: frameless ? uiSize(30) : uiSize(32),
          pr: uiSize(6),
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: frameless ? "transparent" : tokens.surface.panel,
          border: frameless ? "1px solid transparent" : `1px solid ${tokens.border.subtle}`,
          textAlign: "left",
          flexShrink: 0,
          transition: `border-color ${UI_MOTION.instant}, background-color ${UI_MOTION.instant}`,
          "@media (hover: hover)": {
            "&:hover": {
              borderColor: frameless ? "transparent" : tokens.border.strong,
              bgcolor: frameless ? tokens.surface.hover : tokens.surface.elevated,
            },
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      {accounts.map((account, idx) => (
        <Box
          key={account.id}
          sx={{
            display: "inline-flex",
            alignItems: "center",
            height: "100%",
            borderLeft: idx > 0 ? `1px solid ${tokens.border.subtle}` : "none",
          }}
        >
          <FullAccountCell account={account} tokens={tokens} />
        </Box>
      ))}
      {shortcut ? (
        <Box
          sx={{
            pl: uiSize(4),
            borderLeft: `1px solid ${tokens.border.subtle}`,
            display: "inline-flex",
            alignItems: "center",
            height: "100%",
          }}
        >
          <Keycap keys={shortcut} size="xs" />
        </Box>
      ) : null}
    </ButtonBase>
  );
}
