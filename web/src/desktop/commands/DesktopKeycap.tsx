import { Box, Stack } from "@mui/material";
import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { KeyLayerGate } from "../../ui/primitives/KeyScope";
import { DesktopExclusiveLayerContext, desktopKeycapLayerLive } from "./desktopLayerState";
import { Keycap, type KeycapProps } from "../../ui/primitives/Keycap";
import { DesktopCommandContext } from "./commandRegistryStore";
import { displayShortcutKey, type ShortcutKeycapAvailability } from "../../ShortcutKeycap";
import { useDesktopLeaderOptional } from "./leaderContext";
import { leaderShortcutAvailability } from "./shortcutAvailability";
import {
  DESKTOP_LEADER_TAB,
  DESKTOP_WORKSPACE_PREFIX,
  desktopLeaderGroupKey,
  desktopLeaderLabel,
} from "./workspaceShortcuts";

/**
 * The leader slot primitive: one keycap holding the leader glyph and its key
 * (`␣N`). Interactive slots pass `scopeAvailable`; the keycap then lights up
 * on its own while the leader is armed. Reference slots (palette, help) pass
 * an explicit `availability` and never light.
 */
export function LeaderKeycap({
  leaderKey,
  scopeAvailable,
  availability,
  quiet = true,
  onPrimary = false,
}: {
  leaderKey: string;
  scopeAvailable?: boolean;
  availability?: ShortcutKeycapAvailability;
  quiet?: boolean;
  onPrimary?: boolean;
}): React.JSX.Element {
  if (/^[1-9]$/.test(leaderKey)) {
    return (
      <NumericLeaderSlot
        leaderKey={leaderKey}
        scopeAvailable={scopeAvailable ?? true}
        availability={availability}
        quiet={quiet}
        onPrimary={onPrimary}
      />
    );
  }
  return (
    <SpotlightLeaderSlot
      leaderKey={leaderKey}
      scopeAvailable={scopeAvailable ?? true}
      availability={availability}
      quiet={quiet}
      onPrimary={onPrimary}
    />
  );
}

function LegacyDesktopSlot({
  keys,
  state,
  quiet,
  onPrimary = false,
}: {
  keys: string;
  state: ShortcutKeycapAvailability;
  quiet: boolean;
  onPrimary?: boolean;
}): React.JSX.Element {
  const top = useContext(DesktopExclusiveLayerContext);
  const host = useRef<HTMLSpanElement>(null);
  const [live, setLive] = useState(top === null);
  useLayoutEffect(() => setLive(desktopKeycapLayerLive(top, host.current)), [top]);
  // Existing chrome still follows the pre-v4 fixed-rem sizes (including
  // the 320px Prompt delivery row). Keep its geometry while gaining the
  // shared KeyClaim, keycap glyphs and spotlight. New v4 primitives size
  // themselves in design px as their panes migrate.
  const compact = quiet;
  const geometry: KeycapProps["sx"] = {
    minWidth: compact
      ? keys.length > 2
        ? "1.5rem"
        : "1.125rem"
      : keys.length > 2
        ? "1.75rem"
        : "1.25rem",
    height: compact ? "1.125rem" : "1.25rem",
    px: compact ? "0.175rem" : "0.25rem",
    fontSize: "0.625rem !important",
    letterSpacing: 0,
    borderRadius: "0.4rem",
  };
  return (
    <span ref={host} style={{ display: "contents" }}>
      <KeyLayerGate live={live}>
        <Keycap
          keys={keys}
          state={state}
          size={quiet ? "xs" : "sm"}
          surface={onPrimary ? "onSolid" : "default"}
          sx={geometry}
        />
      </KeyLayerGate>
    </span>
  );
}

interface LeaderSlotProps {
  leaderKey: string;
  scopeAvailable: boolean;
  availability?: ShortcutKeycapAvailability | undefined;
  quiet: boolean;
  onPrimary: boolean;
}

function SpotlightLeaderSlot({
  leaderKey,
  scopeAvailable,
  availability,
  quiet,
  onPrimary,
}: LeaderSlotProps): React.JSX.Element {
  const leader = useDesktopLeaderOptional();
  const armed =
    leader?.armed === true &&
    (leader.layer === "root" ||
      (leader.layer.startsWith("group:") &&
        leaderKey.toLowerCase().startsWith(leader.layer.slice(6))));
  const state = availability ?? leaderShortcutAvailability(scopeAvailable, armed);
  return (
    <LegacyDesktopSlot
      keys={desktopLeaderLabel(leaderKey)}
      state={state}
      quiet={quiet}
      onPrimary={onPrimary}
    />
  );
}

/** The old approval view still passes a numeric index. Resolve its actual
 * registered letter only for that legacy dock (Wave 2 replaces it); tab
 * digit caps are untouched and do not subscribe to command registrations. */
function NumericLeaderSlot(props: LeaderSlotProps): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  const [approval, setApproval] = useState(false);
  useLayoutEffect(() => {
    setApproval(!!ref.current?.closest("[data-desktop-approval-choice]"));
  }, []);
  return (
    <span ref={ref} style={{ display: "contents" }}>
      {approval ? <LegacyApprovalSlot {...props} /> : <SpotlightLeaderSlot {...props} />}
    </span>
  );
}

const NO_SUBSCRIBE = (): (() => void) => () => undefined;

function LegacyApprovalSlot(props: LeaderSlotProps): React.JSX.Element {
  const registry = useContext(DesktopCommandContext);
  const read = (): string | null => {
    const command = registry
      ?.getSnapshot()
      .find((candidate) => candidate.id === `approval.choice.${props.leaderKey}`);
    const path = command && desktopLeaderGroupKey(command);
    return path?.group === "a" ? path.group + path.key : null;
  };
  const path = useSyncExternalStore(registry?.subscribe ?? NO_SUBSCRIBE, read, read);
  return path ? (
    <SpotlightLeaderSlot {...props} leaderKey={path} />
  ) : (
    <Keycap keys="␣A" state="inactive" />
  );
}

export function DesktopKeycap({
  keyLabel,
  accent = false,
  quiet = false,
  availability = "available",
}: {
  keyLabel: string;
  accent?: boolean;
  quiet?: boolean;
  availability?: ShortcutKeycapAvailability;
}): React.JSX.Element {
  return (
    <LegacyDesktopSlot
      keys={displayShortcutKey(keyLabel)}
      state={accent && availability !== "inactive" ? "active" : availability}
      quiet={quiet}
    />
  );
}

/** `Mod+K` becomes `⌘K` on macOS and `Ctrl+K` where a modifier is a word. */
function compactStroke(stroke: string): string {
  const keys = stroke.split("+").filter(Boolean).map(displayShortcutKey);
  return keys.join(keys.every((key) => key.length === 1) ? "" : "+");
}

/** The keycap labels of a shortcut as text: a leader path is one cap
 *  (`␣WR`), every other stroke is compacted (`⌘S`, `Esc`). */
export function desktopShortcutCaps(shortcut: string): string[] {
  const strokes = shortcut.split(" → ").filter((stroke) => stroke.length > 0);
  if (strokes.length >= 2 && strokes[0] === DESKTOP_WORKSPACE_PREFIX) {
    return [
      desktopLeaderLabel(
        strokes
          .slice(1)
          .map((stroke) => (stroke === "Tab" ? DESKTOP_LEADER_TAB : stroke))
          .join(""),
      ),
    ];
  }
  return strokes.map(compactStroke);
}

export function DesktopShortcut({
  shortcut,
  quiet = false,
  compact = false,
  availability = "available",
}: {
  shortcut: string;
  quiet?: boolean;
  /** Toolbar form: one keycap per stroke (`⌘K` `,`) and no arrow. */
  compact?: boolean;
  availability?: ShortcutKeycapAvailability;
}): React.JSX.Element {
  const strokes = shortcut.split(" → ").filter((stroke) => stroke.length > 0);
  if (strokes.length >= 2 && strokes[0] === DESKTOP_WORKSPACE_PREFIX) {
    return (
      <Stack direction="row" alignItems="center" aria-label={shortcut}>
        <LeaderKeycap
          leaderKey={strokes
            .slice(1)
            .map((stroke) => (stroke === "Tab" ? DESKTOP_LEADER_TAB : stroke))
            .join("")}
          quiet={quiet || compact}
          {...(availability === "available" ? { scopeAvailable: true } : { availability })}
        />
      </Stack>
    );
  }
  if (compact) {
    return (
      <Stack direction="row" spacing={0.2} alignItems="center" aria-label={shortcut}>
        {strokes.map((stroke, strokeIndex) => (
          <DesktopKeycap
            key={`${stroke}-${String(strokeIndex)}`}
            keyLabel={compactStroke(stroke)}
            quiet={quiet}
            availability={availability}
          />
        ))}
      </Stack>
    );
  }
  return (
    <Stack direction="row" spacing={0.35} alignItems="center" aria-label={shortcut}>
      {strokes.map((stroke, strokeIndex) => (
        <Stack
          key={`${stroke}-${String(strokeIndex)}`}
          direction="row"
          spacing={0.35}
          alignItems="center"
        >
          {strokeIndex > 0 && (
            <Box component="span" aria-hidden sx={{ fontSize: "0.625rem", color: "text.disabled" }}>
              →
            </Box>
          )}
          {stroke
            .split("+")
            .filter(Boolean)
            .map((key, keyIndex) => (
              <DesktopKeycap
                key={`${key}-${String(keyIndex)}`}
                keyLabel={key}
                quiet={quiet}
                availability={availability}
              />
            ))}
        </Stack>
      ))}
    </Stack>
  );
}
