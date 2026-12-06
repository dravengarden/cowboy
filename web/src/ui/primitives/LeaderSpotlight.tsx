import { Box, GlobalStyles } from "@mui/material";
import { createContext, type ReactNode, useContext } from "react";
import { useUiTokens } from "./useUiTokens";

/**
 * Leader spotlight (requirements L67): while the leader is armed, every
 * control whose slot the next keys can reach lights up as a whole — not just
 * its keycap — narrows as group keys are typed, and flashes once when its
 * slot runs. Pure presentation: the app's key handler owns the state and
 * passes it in; controls opt in by carrying a `Keycap` inside one of the
 * spotlight targets (`ChromeAction`, `ChoiceMenu`, tabs, `Action`, or any
 * element marked `data-ui-slot-target`).
 */
export interface LeaderSpotlightState {
  /** The leader (`␣`) is armed. */
  readonly armed: boolean;
  /** Keys typed after `␣` so far (`"T"` after `␣T`). */
  readonly typed: string;
  /** The full slot that just ran (`"␣TR"`), for the hit flash. */
  readonly hit: string | null;
}

const REST: LeaderSpotlightState = { armed: false, typed: "", hit: null };

const LeaderSpotlightContext = createContext<LeaderSpotlightState>(REST);

export function useLeaderSpotlight(): LeaderSpotlightState {
  return useContext(LeaderSpotlightContext);
}

/** What one keycap shows under the current spotlight. */
export interface SlotSpotlight {
  /** `null` = the spotlight has no opinion (leader not armed). */
  readonly reach: "reachable" | "unreachable" | null;
  /** Number of characters (after `␣`) already typed, drawn muted. */
  readonly typedLength: number;
  readonly hit: boolean;
}

export function slotSpotlight(keys: string, state: LeaderSpotlightState): SlotSpotlight {
  const hit = state.hit !== null && state.hit === keys;
  if (!state.armed) return { reach: null, typedLength: 0, hit };
  if (!keys.startsWith("␣")) return { reach: "unreachable", typedLength: 0, hit };
  const rest = keys.slice(1);
  if (!rest.toUpperCase().startsWith(state.typed.toUpperCase())) {
    return { reach: "unreachable", typedLength: 0, hit };
  }
  return { reach: "reachable", typedLength: state.typed.length, hit };
}

const TARGETS =
  ":is([data-ui-chrome-action], [data-ui-choice-menu], [data-ui-slot-target], [role='tab'], [data-ui-action])";

/**
 * Provides the spotlight state and the one set of styles that turns it into
 * a whole-control highlight. Mount once around the app shell.
 *
 * - Reachable: a 1px accent hairline drawn inset (no layout shift) and a
 *   faint accent wash layered over the control's own fill.
 * - Unreachable chrome dims to 55%; content (`data-ui-content`) never dims.
 * - Hit: the control that ran flashes an accent wash for 200ms (a static
 *   wash when reduced motion is requested).
 */
export function LeaderSpotlightProvider({
  state,
  children,
}: {
  state: LeaderSpotlightState;
  children: ReactNode;
}): React.JSX.Element {
  const tokens = useUiTokens();
  const wash = (pct: number) =>
    `linear-gradient(color-mix(in srgb, ${tokens.accent.main} ${String(pct)}%, transparent), color-mix(in srgb, ${tokens.accent.main} ${String(pct)}%, transparent))`;
  return (
    <LeaderSpotlightContext.Provider value={state}>
      <GlobalStyles
        styles={{
          "@keyframes cowboy-slot-hit": {
            from: {
              backgroundImage: wash(30),
              boxShadow: `inset 0 0 0 1.5px ${tokens.accent.main}`,
            },
            to: { backgroundImage: wash(0), boxShadow: `inset 0 0 0 1px transparent` },
          },
          [`[data-ui-leader] ${TARGETS}`]: {
            transition: "box-shadow 120ms ease, opacity 120ms ease, background-image 120ms ease",
          },
          // Emphasis grows as the choice narrows: right after ␣ many controls
          // are reachable, so they only take a faint wash; once a group key is
          // typed the few left also gain the accent hairline.
          [`[data-ui-leader='armed'] ${TARGETS}:has([data-slot-reach='reachable'])`]: {
            backgroundImage: wash(6),
          },
          [`[data-ui-leader='armed'][data-ui-leader-depth='group'] ${TARGETS}:has([data-slot-reach='reachable'])`]:
            {
              boxShadow: `inset 0 0 0 1px ${tokens.accent.softBorder}`,
              backgroundImage: wash(9),
            },
          [`[data-ui-leader='armed'] ${TARGETS}:has([data-slot-reach='unreachable']):not(:has([data-slot-reach='reachable']))`]:
            { opacity: 0.55 },
          [`[data-ui-leader='armed'] [data-ui-content] ${TARGETS}`]: { opacity: 1 },
          [`${TARGETS}:has([data-slot-hit='true'])`]: {
            animation: "cowboy-slot-hit 240ms ease-out",
            "@media (prefers-reduced-motion: reduce)": {
              animation: "none",
              boxShadow: `inset 0 0 0 1px ${tokens.accent.softBorder}`,
            },
          },
        }}
      />
      <Box
        data-ui-leader={state.armed ? "armed" : "rest"}
        data-ui-leader-depth={state.typed ? "group" : "root"}
        sx={{ display: "contents" }}
      >
        {children}
      </Box>
    </LeaderSpotlightContext.Provider>
  );
}
