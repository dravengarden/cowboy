import { cssTint, tokenVar } from "./ui/themes/variables";
import { uiSize, UI_TYPE } from "./ui/tokens/designTokens";
import Chip from "@mui/material/Chip";
import Schedule from "@mui/icons-material/Schedule";
import Upgrade from "@mui/icons-material/Upgrade";

import type { SessionMeta } from "./protocol";
import { sessionProviderUpdate } from "./providerUpdateOffer";
import { HintTooltip } from "./HintTooltip";

/** Session-list notice that a newer Provider release waits for this session.
 *  Passive: a tap opens the session, whose sheet or top bar offers the update. */
export function SessionUpdateBadge({ session }: { session: SessionMeta }) {
  const offer = sessionProviderUpdate(session);
  const waiting = session.resource_wait;
  if (!offer && !waiting) return null;
  const queued = Boolean(waiting) || offer?.when_idle === true;
  const description = waiting ? `Waiting for resources: ${waiting}` : queued
    ? `Updates to ${offer?.version ?? ""} after the current turn`
    : `Provider update available: ${session.provider_version ?? ""} → ${offer?.version ?? ""}`;
  return (
    <HintTooltip title={description}>
      <Chip
        data-session-update-badge
        data-session-update-queued={queued || undefined}
        size="small"
        variant="filled"
        color="info"
        label={waiting ? (offer ? `Waiting · ${offer.version}` : "Waiting") : offer?.version}
        aria-label={description}
        icon={queued ? <Schedule /> : <Upgrade />}
        sx={{
          height: uiSize(18),
          flexShrink: 0,
          fontSize: UI_TYPE.xs,
          fontVariantNumeric: "tabular-nums",
          border: "1px solid transparent",
          color: "info.main",
          bgcolor: (theme) => cssTint(tokenVar("status.info.solid"), theme.palette.mode === "dark" ? 0.22 : 0.14),
          "& .MuiChip-icon": { fontSize: uiSize(12), ml: uiSize(4), mr: `-${uiSize(3)}`, color: "inherit" },
          // A version is short and meaningless when cut; never ellipsize it.
          maxWidth: "none",
          "& .MuiChip-label": { px: uiSize(6), overflow: "visible" },
        }}
      />
    </HintTooltip>
  );
}
