import { Box } from "@mui/material";
import { useEffect, useRef, useState } from "react";
import { ChoiceMenu } from "../../../ui";
import type { DesktopReviewContext } from "../useDesktopReviewContext";
import { REVIEW_CONTEXT_GROUPS } from "../reviewContextOptions";
import { useReviewContextOptions } from "./useReviewContextOptions";

export function ReviewContextMenu({
  context,
  openRequest,
  onChoose,
}: {
  context: DesktopReviewContext;
  openRequest: number;
  onChoose: (value: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const handled = useRef(openRequest);
  useEffect(() => {
    if (openRequest === handled.current) return;
    handled.current = openRequest;
    setOpen(true);
  }, [openRequest]);
  const { session, options } = useReviewContextOptions(context);
  return (
    <Box data-review-context sx={{ px: 1, py: 0.5, minWidth: 0 }}>
      <ChoiceMenu
        label="Review context"
        chord="␣VX"
        open={open}
        onOpenChange={setOpen}
        value={context.choice ?? "default"}
        options={options.map((option) => ({
          id: option.value ?? "default",
          title: option.title,
          short: option.title,
          detail: [REVIEW_CONTEXT_GROUPS[option.group], option.detail].filter(Boolean).join(" · "),
        }))}
        onChange={(value) => {
          setOpen(false);
          if (session) onChoose(value === "default" ? `session::${session.id}` : value);
        }}
      />
    </Box>
  );
}
