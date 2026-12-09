import { Box } from "@mui/material";
import { DescriptionOutlined } from "@mui/icons-material";
import { Action, Keycap, Text } from "../../ui";
import { usePinnedDocSwitcher } from "../../pinnedDocs/usePinnedDocSwitcher";

export function DesktopPinnedDocPill() {
  const review = usePinnedDocSwitcher();
  if (!review.pick) return null;
  const spec = review.changeId || review.preferred?.source_kind === "vasco_spec";
  const title = review.preferred?.title ?? review.spec?.title ?? review.changeId ?? "Pinned review";
  return (
    <Box data-pinned-doc-pill="" title={title} sx={{ display: "inline-flex", flexShrink: 0 }}>
      <Action
        icon={<DescriptionOutlined />}
        ariaLabel={`Open ${title}`}
        disabled={review.busy}
        onClick={() => {
          if (review.pick) void review.open(review.pick);
        }}
      >
        <Text as="span" truncate sx={{ maxWidth: 120 }}>
          {spec ? "Spec" : "Doc"}
          {review.docs.length > 1 ? ` · ${review.docs.length}` : ""}
        </Text>
        <Keycap keys="␣F" />
      </Action>
    </Box>
  );
}
