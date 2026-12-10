import { Box, Button } from "@mui/material";
import { useContext } from "react";
import { SurfaceContext } from "../surface/SurfaceProfile";
import { Text, WidgetChip, UI_FONT_FAMILY, UI_SPACE, UI_TOUCH_TARGET, uiSize } from "../ui";
import { WidgetNode, WidgetStatus } from "../widgets/WidgetNodes";
import type { PinnedDocCard as Card } from "../api/pinnedDocsApi";
import { useDocCardRefresh } from "./useDocCardRefresh";
import { usePinnedDocHost } from "./hostContext";

export function PinnedDocCard({ card, readOnly = false }: { card: Card; readOnly?: boolean }) {
  const host = usePinnedDocHost();
  const desktop = useContext(SurfaceContext)?.kind === "desktop";
  useDocCardRefresh(card, readOnly);
  const ref = { kind: "pinned_doc", doc_id: card.doc_id } as const;
  return (
    <Box
      data-pinned-doc-card={card.doc_id}
      data-transcript-focus-surface="true"
      sx={{ my: uiSize(UI_SPACE.xs) }}
    >
      <WidgetNode node={{ type: "card", title: card.title, children: [] }}>
        {(card.title_source === "agent" || card.summary) && (
          <Text role="caption" tone="secondary">
            {card.title_source === "agent" ? "Agent title" : ""}
            {card.title_source === "agent" && card.summary ? " · " : ""}
            {card.summary ? "Agent summary" : ""}
          </Text>
        )}
        {card.summary && (
          <Text
            role="body"
            as="div"
            sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxWidth: uiSize(760) }}
          >
            {card.summary}
          </Text>
        )}
        <Box
          sx={{ display: "flex", gap: uiSize(UI_SPACE.xs), alignItems: "center", flexWrap: "wrap" }}
        >
          <Text role="caption" tone="secondary">
            Controller:
          </Text>
          <WidgetStatus
            label={card.spec_state ?? "Presented snapshot"}
            tone={
              card.spec_state === "Approved"
                ? "success"
                : card.spec_state === "Amended"
                  ? "warning"
                  : "neutral"
            }
          />
          {card.spec_digest ? (
            <Box title={card.spec_digest}>
              <Text role="micro" tone="muted" sx={{ fontFamily: UI_FONT_FAMILY.mono }}>
                {card.spec_digest.slice(0, 19) + "…"}
              </Text>
            </Box>
          ) : null}
          <Box title={card.spec_digest ?? undefined}>
            <Text role="caption" tone="muted">
              {card.revision_label}
            </Text>
          </Box>
        </Box>
        {card.workspace_path && (
          <Text
            role="caption"
            tone="secondary"
            sx={{ fontFamily: UI_FONT_FAMILY.mono, overflowWrap: "anywhere" }}
          >
            {card.workspace_path}
          </Text>
        )}
        {card.request_feedback && (
          <Text role="caption" tone="secondary">
            Feedback requested
          </Text>
        )}
        <Box sx={{ display: "flex", gap: uiSize(UI_SPACE.xs), flexWrap: "wrap" }}>
          {(["Open Review", "Bilingual"] as const).map((label) => {
            const onClick = () => host?.open(ref, label === "Bilingual" ? "bilingual" : "en");
            return desktop ? (
              <WidgetChip
                key={label}
                variant={label === "Open Review" ? "primary" : "secondary"}
                disabled={readOnly || !host}
                onClick={onClick}
              >
                {label}
              </WidgetChip>
            ) : (
              <Button
                key={label}
                size="small"
                variant={label === "Open Review" ? "contained" : "outlined"}
                disabled={readOnly || !host}
                sx={{
                  textTransform: "none",
                  minHeight: UI_TOUCH_TARGET.frequent,
                  "@media (pointer: coarse)": { minHeight: UI_TOUCH_TARGET.frequent },
                }}
                onClick={onClick}
              >
                {label}
              </Button>
            );
          })}
        </Box>
      </WidgetNode>
    </Box>
  );
}
