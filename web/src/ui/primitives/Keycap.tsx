import { useLayoutEffect, useRef } from "react";
import { Box, type SxProps, type Theme } from "@mui/material";
import { UI_FONT_FAMILY, UI_MOTION, uiSize, UI_TYPE, UI_WEIGHT } from "../tokens/designTokens";
import { isGlobalKey, type KeyScopeKind, useKeyLayerAccess, useKeyScopeForLayer } from "./KeyScope";
import { slotSpotlight, SPOTLIGHT_TARGETS, useLeaderSpotlight } from "./LeaderSpotlight";
import { useKeyClaim } from "./KeyClaim";
import { useUiTokens } from "./useUiTokens";

export type KeycapState = "available" | "active" | "inactive";

/**
 * `default` sits on neutral chrome; `onSolid` sits inside a solid accent
 * button (Send), where the accent-tinted `active` cap would vanish.
 */
export type KeycapSurface = "default" | "onSolid";

export interface KeycapProps {
  /** Key sequence displayed inside the machined cap, e.g. `␣V`, `⌘K`, `gt`. */
  keys: string;
  /** Already typed characters in a scoped two-key pick. */
  typedLength?: number | undefined;
  state?: KeycapState | undefined;
  size?: "xs" | "sm" | undefined;
  surface?: KeycapSurface | undefined;
  /**
   * Where the binding fires (L70). Omit for the default: leader slots and the
   * declared `GLOBAL_CHORDS` are global, every other key belongs to its region
   * and dims while the region lacks focus.
   */
  scope?: KeyScopeKind | undefined;
  /**
   * The cap describes the binding of whichever focused element currently
   * claims its key (a footer `Esc · stop filter` hint, L74): it is live only
   * while such a claim is active inside the cap's own modal layer — never for
   * the layer's own claim or a layer opened above it — so a modal shows
   * exactly one live `Esc`.
   */
  claimHint?: boolean | undefined;
  sx?: SxProps<Theme> | undefined;
}

/**
 * The resting state after scope (L70) and claims (L74): `active` and
 * `available` both yield to an unfocused region or a foreign key owner.
 */
export function restingKeycapState({
  state,
  global,
  scopeFocused,
  claimed,
  hinted,
  claimHint,
  layerLive = true,
}: {
  state: KeycapState;
  global: boolean;
  /** `null` outside any `KeyScope`. */
  scopeFocused: boolean | null;
  claimed: boolean;
  /** An element inside the cap's own layer owns one of its keys (see `resolveClaim`). */
  hinted: boolean;
  claimHint: boolean;
  /** False on any covered surface: every cap there is inactive, global ones too. */
  layerLive?: boolean | undefined;
}): KeycapState {
  if (!layerLive) return "inactive";
  if (scopeFocused === false && !global) return "inactive";
  if (claimHint ? !hinted : claimed) return "inactive";
  return state;
}

/**
 * The leader key drawn as a centred dot (requirements L61, revised): a small
 * filled circle on the x-height, the lightest mark that still reads as "the
 * leader" — the baseline `␣` read as a bracket and the miniature space key
 * was too heavy beside one or two letters.
 */
function SpaceGlyph({ trailing }: { trailing: boolean }): React.JSX.Element {
  return (
    <Box
      component="span"
      aria-hidden
      data-ui-keycap-space=""
      sx={{
        display: "inline-block",
        width: "0.32em",
        height: "0.32em",
        borderRadius: "50%",
        bgcolor: "currentColor",
        opacity: 0.7,
        mr: trailing ? "0.22em" : 0,
        flexShrink: 0,
      }}
    />
  );
}

/**
 * Renders `keys`, drawing every `␣` as the space-bar glyph. With a typed
 * leader prefix (`␣T` typed of `␣TR`) the keys already pressed go quiet and
 * the next key to press stays bright (L67).
 */
function KeyLabel({
  keys,
  typedLength = 0,
}: {
  keys: string;
  typedLength?: number;
}): React.JSX.Element {
  if (typedLength > 0 && keys.startsWith("␣")) {
    // Count typed keys, not caption spaces: `␣G C` after `GC` mutes `G C`.
    let end = 1;
    for (let seen = 0; end < keys.length && seen < typedLength; end += 1) {
      if (!/\s/.test(keys.charAt(end))) seen += 1;
    }
    const done = keys.slice(1, end);
    const next = keys.slice(end);
    return (
      <>
        <span style={{ display: "contents" }}>
          <Box
            component="span"
            sx={{ display: "inline-flex", alignItems: "center", opacity: 0.42 }}
          >
            <SpaceGlyph trailing />
            {done}
          </Box>
          {next}
        </span>
      </>
    );
  }
  if (typedLength > 0 && !keys.includes("␣"))
    return (
      <>
        <Box component="span" sx={{ opacity: 0.42 }}>
          {keys.slice(0, typedLength)}
        </Box>
        {keys.slice(typedLength)}
      </>
    );
  if (!keys.includes("␣")) return <>{keys}</>;
  const parts = keys.split("␣");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i} style={{ display: "contents" }}>
          {part}
          {i < parts.length - 1 ? <SpaceGlyph trailing={(parts[i + 1] ?? "").length > 0} /> : null}
        </span>
      ))}
    </>
  );
}

const targetCaps = new WeakMap<Element, Set<HTMLElement>>();

function syncTarget(target: Element, caps: Set<HTMLElement>): void {
  const reach = [...caps].map((cap) => cap.dataset.slotReach);
  const value = reach.includes("reachable")
    ? "reachable"
    : reach.includes("unreachable")
      ? "unreachable"
      : null;
  if (value) target.setAttribute("data-slot-target-reach", value);
  else target.removeAttribute("data-slot-target-reach");
  target.toggleAttribute("data-slot-target-owned", caps.size > 0);
  if ([...caps].some((cap) => cap.dataset.slotHit === "true"))
    target.setAttribute("data-slot-target-hit", "true");
  else target.removeAttribute("data-slot-target-hit");
}

export function projectKeycapTarget(cap: HTMLElement): (() => void) | undefined {
  const target = cap.closest(SPOTLIGHT_TARGETS);
  if (!target) return;
  const caps = targetCaps.get(target) ?? new Set<HTMLElement>();
  targetCaps.set(target, caps);
  caps.add(cap);
  syncTarget(target, caps);
  return () => {
    caps.delete(cap);
    syncTarget(target, caps);
    if (!caps.size) targetCaps.delete(target);
  };
}

/**
 * Precision machined micro-keycap used uniformly across Desktop chrome,
 * tab bars, command menus, and modal shortcut bars.
 */
export function Keycap({
  keys,
  typedLength = 0,
  state = "available",
  size = "sm",
  surface = "default",
  scope: scopeKind,
  claimHint = false,
  sx,
}: KeycapProps): React.JSX.Element {
  const tokens = useUiTokens();
  const capRef = useRef<HTMLElement>(null);
  const spotlight = useLeaderSpotlight();
  const global = isGlobalKey(keys, scopeKind);
  const access = useKeyLayerAccess(
    capRef,
    spotlight.armed && global && keys.trim().startsWith("␣"),
  );
  // Only the leader's routed slots bypass covered-layer liveness. The
  // top layer's own keys (and the status bar's projection of them) are
  // not workspace spotlight targets.
  const spot = slotSpotlight(
    keys,
    access === "layer" || access === "implicit" || access === "reference"
      ? { armed: false, typed: "", hit: null }
      : spotlight,
  );
  const scope = useKeyScopeForLayer(access);
  const claim = useKeyClaim(keys);
  const resting = restingKeycapState({
    layerLive: access !== "covered",
    state,
    global,
    scopeFocused: scope === null ? null : scope.focused,
    // The observed popup may be a sibling portal with no KeyClaim layer
    // of its own. Foreign claims from the covered layer cannot dim it;
    // same-layer field claims (hinted) still own their keys.
    claimed: access !== "reference" && (access !== "implicit" || claim.hinted) && claim.claimed,
    hinted: claim.hinted,
    claimHint,
  });
  const effective: KeycapState =
    spot.reach === null || resting === "inactive"
      ? resting
      : spot.reach === "reachable"
        ? "active"
        : "inactive";
  useLayoutEffect(() => {
    return capRef.current ? projectKeycapTarget(capRef.current) : undefined;
  });
  const isActive = effective === "active";
  const isInactive = effective === "inactive";

  return (
    <Box
      component="kbd"
      ref={capRef}
      data-ui-keycap=""
      aria-label={keys.replaceAll("␣", "Space ")}
      data-shortcut-state={effective}
      // An inactive cap (disabled control, unfocused region, foreign claim)
      // is never lit: the leader cannot run it, so it reads unreachable.
      data-slot-reach={
        spot.reach === null ? undefined : resting === "inactive" ? "unreachable" : spot.reach
      }
      data-slot-hit={spot.hit && resting !== "inactive" ? "true" : undefined}
      sx={[
        {
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          // Room for one `xs` glyph line plus the 1px borders at every scale.
          minWidth: size === "xs" ? uiSize(14) : uiSize(16),
          height: size === "xs" ? uiSize(14) : uiSize(16),
          px: size === "xs" ? uiSize(4) : uiSize(5),
          borderRadius: uiSize(3.5),
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: size === "xs" ? UI_TYPE.xs : UI_TYPE.xs,
          fontWeight: isActive ? UI_WEIGHT.heading : UI_WEIGHT.strong,
          lineHeight: 1,
          letterSpacing: "0.02em",
          whiteSpace: "nowrap",
          userSelect: "none",
          flexShrink: 0,
          color: isActive
            ? tokens.keycap.activeFg
            : isInactive
              ? tokens.text.muted
              : tokens.keycap.fg,
          bgcolor: isActive ? tokens.keycap.activeBg : tokens.keycap.bg,
          border: `1px solid ${isActive ? tokens.keycap.activeBorder : tokens.keycap.border}`,
          // Active describes a shortcut's availability/arming, not native
          // focus. Only its owning control or cursor carries the focus halo.
          boxShadow: tokens.shadow.control,
          opacity: isInactive ? 0.48 : 1,
          ...(surface === "onSolid"
            ? {
                color: tokens.accent.contrastText,
                bgcolor: "color-mix(in oklch, var(--cb-accent-onSolid) 16%, transparent)",
                border: "1px solid color-mix(in oklch, var(--cb-accent-onSolid) 18%, transparent)",
                boxShadow:
                  "inset 0 1px 0 color-mix(in oklch, var(--cb-accent-onSolid) 18%, transparent)",
                // Inactive keeps the inactive opacity on a solid fill too.
                opacity: isInactive ? 0.48 : 0.92,
              }
            : {}),
          transition: `background-color ${UI_MOTION.fast}, border-color ${UI_MOTION.fast}, color ${UI_MOTION.fast}`,
        },
        ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
      ]}
    >
      <KeyLabel
        keys={keys}
        typedLength={spot.reach === "reachable" ? spot.typedLength : typedLength}
      />
    </Box>
  );
}
