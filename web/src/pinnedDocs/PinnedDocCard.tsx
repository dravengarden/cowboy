import { Box, Button, Stack, Typography } from "@mui/material";
import { WidgetNode, WidgetStatus } from "../widgets/WidgetNodes";
import type { PinnedDocCard as Card } from "../api/pinnedDocsApi";
import { useDocCardRefresh } from "./useDocCardRefresh";
import { usePinnedDocHost } from "./hostContext";

export function PinnedDocCard({ card, readOnly = false }: { card: Card; readOnly?: boolean }) {
  const host = usePinnedDocHost();
  useDocCardRefresh(card, readOnly);
  const ref = { kind: "pinned_doc", doc_id: card.doc_id } as const;
  return (
    <Box data-pinned-doc-card={card.doc_id} data-transcript-focus-surface="true" sx={{ my: 1 }}>
      <WidgetNode node={{ type: "card", title: card.title, children: [] }}>
        {(card.title_source === "agent" || card.summary) && (
          <Typography variant="caption" color="text.secondary">
            {card.title_source === "agent" ? "Agent title" : ""}
            {card.title_source === "agent" && card.summary ? " · " : ""}
            {card.summary ? "Agent summary" : ""}
          </Typography>
        )}
        {card.summary && (
          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {card.summary}
          </Typography>
        )}
        <Stack direction="row" gap={0.75} alignItems="center" flexWrap="wrap">
          <Typography variant="caption" color="text.secondary">
            Controller:
          </Typography>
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
          {card.spec_digest && (
            <Box title={card.spec_digest}>
              <WidgetStatus label={card.spec_digest.slice(0, 19) + "…"} />
            </Box>
          )}
          <Typography
            variant="caption"
            color="text.secondary"
            title={card.spec_digest ?? undefined}
          >
            {card.revision_label}
          </Typography>
        </Stack>
        {card.workspace_path && (
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {card.workspace_path}
          </Typography>
        )}
        {card.request_feedback && (
          <Typography variant="caption" color="text.secondary">
            Feedback requested
          </Typography>
        )}
        <Stack direction="row" gap={1} flexWrap="wrap">
          {(["Open Review", "Bilingual"] as const).map((label) => (
            <Button
              key={label}
              size="small"
              variant={label === "Open Review" ? "contained" : "outlined"}
              disabled={readOnly || !host}
              sx={{ textTransform: "none", minHeight: { xs: 44, sm: 32 } }}
              onClick={() => host?.open(ref, label === "Bilingual" ? "bilingual" : "en")}
            >
              {label}
            </Button>
          ))}
        </Stack>
      </WidgetNode>
    </Box>
  );
}
