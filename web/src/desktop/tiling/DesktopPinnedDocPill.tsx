import { Box } from "@mui/material";
import { DescriptionOutlined } from "@mui/icons-material";
import { Action, Keycap, Text } from "../../ui";
import { useDelegatedReviews } from "../../pinnedDocs/useDelegatedReviews";
import { usePinnedDocSwitcher } from "../../pinnedDocs/usePinnedDocSwitcher";

export function DesktopPinnedDocPill() {
  const review = usePinnedDocSwitcher();
  const delegated = useDelegatedReviews(review.sessionId);
  const firstDelegated = delegated.docs[0];
  const pick =
    review.pick ??
    (firstDelegated?.doc.session_id
      ? { sessionId: firstDelegated.doc.session_id, docId: firstDelegated.doc.id }
      : undefined);
  if (!pick) return null;
  const spec = review.changeId || review.preferred?.source_kind === "vasco_spec";
  const title =
    review.preferred?.title ??
    review.spec?.title ??
    review.changeId ??
    firstDelegated?.doc.title ??
    "Pinned review";
  const count = review.docs.length + delegated.docs.length;
  return (
    <Box data-pinned-doc-pill="" title={title} sx={{ display: "inline-flex", flexShrink: 0 }}>
      <Action
        icon={<DescriptionOutlined />}
        ariaLabel={`Open ${title}`}
        disabled={review.busy}
        onClick={() => {
          void review.open(pick);
        }}
      >
        <Text as="span" truncate sx={{ maxWidth: 140 }}>
          {!review.pick && delegated.docs.length > 0
            ? `Delegated${delegated.pendingCount > 0 ? ` · ${delegated.pendingCount}` : ""}`
            : `${spec ? "Spec" : "Doc"}${count > 1 ? ` · ${count}` : ""}`}
        </Text>
        <Keycap keys="␣F" />
      </Action>
    </Box>
  );
}
