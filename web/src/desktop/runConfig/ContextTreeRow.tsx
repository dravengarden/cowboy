import {
  CheckBoxOutlineBlank,
  CheckBoxOutlined,
  ChevronRight,
  ExpandMore,
  FolderOpenOutlined,
  FolderOutlined,
} from "@mui/icons-material";
import { Box } from "@mui/material";
import { ProviderIcon } from "../../ProviderIcon";
import { sessionAccountIdentity } from "../../accountIdentity";
import type { SessionMeta } from "../../protocol";
import { sessionMachinePresentation } from "../../sessionExecution";
import { sessionListProjectLabel } from "../../sessionProject";
import type { FolderRow } from "../../sessionTree";
import type { SubscriptionSnapshot } from "../../subscriptionAccounts";
import { MicroBadge, StatusGlyph, Text, UI_ICON, UI_RADIUS, UI_TYPE, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";

export function ContextTreeRow({
  row,
  checked,
  accounts,
}: {
  row: FolderRow | { kind: "session"; session: SessionMeta };
  checked: boolean;
  accounts?: SubscriptionSnapshot | null | undefined;
}) {
  const glyph = { width: UI_ICON.sm, height: UI_ICON.sm, fontSize: UI_ICON.sm, flexShrink: 0 };
  if (row.kind === "folder") {
    const Chevron = row.expanded ? ExpandMore : ChevronRight;
    const Folder = row.expanded ? FolderOpenOutlined : FolderOutlined;
    return (
      <>
        <Chevron sx={glyph} />
        <Folder sx={glyph} />
        <Text role="body" truncate sx={{ flex: 1 }}>
          {row.folder.name}
        </Text>
        <MicroBadge id="folder-count" label="Sessions" count={row.sessionCount} tooltip={false} />
      </>
    );
  }
  const session = row.session;
  const Check = checked ? CheckBoxOutlined : CheckBoxOutlineBlank;
  const account = sessionAccountIdentity(accounts ?? undefined, session);
  return (
    <>
      <Check sx={{ ...glyph, color: tokenVar(checked ? "accent.fg" : "text.secondary") }} />
      <Box sx={{ display: "inline-flex", pointerEvents: "none" }}>
        <StatusGlyph
          status={
            session.startup_failed || session.status === "crashed"
              ? "failed"
              : session.status === "busy" || session.status === "starting"
                ? "running"
                : session.status === "interrupted"
                  ? "interrupted"
                  : session.status === "exited"
                    ? "done"
                    : "waiting"
          }
        />
      </Box>
      <ProviderIcon
        provider={session.provider}
        providerVersion={session.provider_version}
        providerDigest={session.provider_generation_digest}
        sx={glyph}
      />
      <Text role="body" truncate sx={{ flex: "1 1 auto", minWidth: 0 }}>
        {session.title || "Session"}
      </Text>
      <Text
        role="mono"
        tone="muted"
        truncate
        sx={{ flex: "0 2 auto", maxWidth: "25%", minWidth: 0, fontSize: UI_TYPE.xs }}
      >
        {sessionListProjectLabel(session)}
      </Text>
      <Box
        component="span"
        sx={{
          flexShrink: 0,
          maxWidth: "40%",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          bgcolor: tokenVar("element.hover"),
          color: tokenVar("text.secondary"),
          fontSize: UI_TYPE.xs,
          px: uiSize(4),
          borderRadius: `${UI_RADIUS.inset}px`,
        }}
      >
        {sessionMachinePresentation(session).label} · {account.short}
      </Box>
    </>
  );
}
