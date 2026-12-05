import { Box, ButtonBase, type SxProps, type Theme } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { UI_FONT_FAMILY, UI_MOTION, UI_RADIUS, type CowboyUiTokens } from "../tokens/designTokens";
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
        sx={{ display: "inline-flex", alignItems: "center", gap: "8px", px: "8px", flexShrink: 0 }}
      >
        <Box
          component="span"
          sx={{ fontSize: "0.72rem", fontWeight: 700, color: tokens.text.primary }}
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
                columnGap: "8px",
                fontFamily: UI_FONT_FAMILY.mono,
                fontSize: "0.66rem",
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
                    gap: "3px",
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
                        fontSize: "0.62rem",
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
        px: "8px",
        lineHeight: 1.18,
        flexShrink: 0,
      }}
    >
      <Box
        sx={{ display: "inline-flex", alignItems: "baseline", gap: "5px", whiteSpace: "nowrap" }}
      >
        <Box
          component="span"
          sx={{ fontSize: "0.72rem", fontWeight: 700, color: tokens.text.primary }}
        >
          {account.accountName}
        </Box>
        <Box
          component="span"
          sx={{
            fontFamily: UI_FONT_FAMILY.mono,
            fontSize: "0.72rem",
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
          fontSize: "0.62rem",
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
          gap: "6px",
          height: adaptive ? "26px" : "34px",
          px: "9px",
          borderRadius: `${String(UI_RADIUS.control)}px`,
          bgcolor: tokens.surface.panel,
          border: `1px solid ${minPct <= 30 ? tokens.tones.warning.border : tokens.border.strong}`,
          boxShadow: tokens.shadow.control,
          color: tokens.text.primary,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: "0.7rem",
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

function CompactQuotaButton({
  rootRef,
  accounts,
  frameless,
  shortcut,
  dotTone,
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
  const hoverBreakdown = accounts
    .map((acc) =>
      acc.groups
        ? `${acc.accountName}: ${acc.groups.map((g) => `${g.label} (${g.windows.map((w) => `${w.windowLabel} ${String(w.remaining)}%${w.resetIn ? ` ${w.resetIn}` : ""}`).join(", ")})`).join(" | ")}`
        : `${acc.accountName}: ${String(acc.summary?.remaining ?? 0)}%${acc.summary?.resetIn ? ` (${acc.summary.windowLabel} · ${acc.summary.resetIn})` : ""}`,
    )
    .join("\n");

  return (
    <ButtonBase
      ref={rootRef}
      data-ui-quota-strip="compact"
      aria-label="Inspect account quotas"
      title={hoverBreakdown}
      onClick={onInspect}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          gap: "7px",
          height: frameless ? "22px" : "24px",
          px: frameless ? "6px" : "8px",
          borderRadius: `${String(UI_RADIUS.inset)}px`,
          bgcolor: frameless ? "transparent" : tokens.surface.panel,
          border: frameless ? "1px solid transparent" : `1px solid ${tokens.border.subtle}`,
          color: tokens.text.secondary,
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: "0.66rem",
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          flexShrink: 0,
          transition: `background-color ${UI_MOTION.instant}, border-color ${UI_MOTION.instant}`,
          "&:hover": {
            bgcolor: tokens.surface.hover,
            borderColor: frameless ? "transparent" : tokens.border.strong,
            color: tokens.text.primary,
          },
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <StatusDot tone={dotTone} size={5} />
      {accounts.map((acc, idx) => (
        <Box
          key={acc.id}
          component="span"
          sx={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
        >
          {idx > 0 ? (
            <Box
              component="span"
              sx={{ width: "1px", height: "11px", bgcolor: tokens.border.subtle, mx: "1px" }}
            />
          ) : null}
          <Box
            component="span"
            sx={{ fontFamily: UI_FONT_FAMILY.ui, fontWeight: 660, color: tokens.text.primary }}
          >
            {acc.accountName}
          </Box>
          {acc.groups ? (
            acc.groups.map((g, gIdx) => (
              <Box
                key={g.label}
                component="span"
                sx={{ display: "inline-flex", alignItems: "baseline", gap: "3px" }}
              >
                {gIdx > 0 ? (
                  <Box component="span" sx={{ opacity: 0.35 }}>
                    ·
                  </Box>
                ) : null}
                <Box component="span" sx={{ color: tokens.text.muted }}>
                  {g.label[0]}
                </Box>
                {g.windows.map((w, wIdx) => (
                  <Box
                    key={`${g.label}-${w.windowLabel}`}
                    component="span"
                    sx={{ display: "inline-flex", alignItems: "baseline", gap: "2px" }}
                  >
                    {wIdx > 0 ? (
                      <Box component="span" sx={{ opacity: 0.35 }}>
                        /
                      </Box>
                    ) : null}
                    <Box
                      component="span"
                      sx={{ fontWeight: 700, color: quotaToneColor(w.remaining, tokens) }}
                    >
                      {`${String(w.remaining)}%`}
                    </Box>
                    {w.resetIn && (w.remaining <= 30 || wIdx === 0) ? (
                      <Box
                        component="span"
                        sx={{
                          fontSize: "0.6rem",
                          color:
                            w.remaining <= 30
                              ? quotaToneColor(w.remaining, tokens)
                              : tokens.text.muted,
                          opacity: 0.85,
                        }}
                      >
                        {w.resetIn}
                      </Box>
                    ) : null}
                  </Box>
                ))}
              </Box>
            ))
          ) : acc.summary ? (
            <Box
              component="span"
              sx={{ display: "inline-flex", alignItems: "baseline", gap: "3px" }}
            >
              <Box
                component="span"
                sx={{ fontWeight: 700, color: quotaToneColor(acc.summary.remaining, tokens) }}
              >
                {`${String(acc.summary.remaining)}%`}
              </Box>
              {acc.summary.resetIn ? (
                <Box component="span" sx={{ fontSize: "0.6rem", color: tokens.text.muted }}>
                  {acc.summary.resetIn}
                </Box>
              ) : null}
            </Box>
          ) : null}
        </Box>
      ))}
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
          height: frameless ? "30px" : "32px",
          pr: "6px",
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
            pl: "4px",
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
