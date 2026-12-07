import { Box } from "@mui/material";
import { Text, UI_RADIUS, UI_TYPE, uiSize } from "../../ui";
import { tokenVar } from "../../ui/themes/variables";
import { DesktopAttentionRequestCard } from "./DesktopAttentionRequestCard";
import { useDesktopDelegatedQuestionsController } from "./useDesktopDelegatedQuestionsController";

export function DesktopDelegatedQuestions({
  sessionId,
  active = true,
  onOpenTask,
}: {
  sessionId: string;
  /** Set only while Run Config Context is actually visible. */
  active?: boolean;
  onOpenTask?: ((childId: string) => void) | undefined;
}) {
  return active ? <ConnectedQuestions sessionId={sessionId} onOpenTask={onOpenTask} /> : null;
}

function ConnectedQuestions({
  sessionId,
  onOpenTask,
}: {
  sessionId: string;
  onOpenTask?: ((childId: string) => void) | undefined;
}) {
  const controller = useDesktopDelegatedQuestionsController(sessionId);
  if (controller.count === 0) return null;
  return (
    <Box
      data-ui-delegated-inputs-section=""
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: uiSize(6),
        minWidth: 0,
        "& [data-desktop-approval-framing='context']": { p: 0 },
        "& [data-desktop-approval-dock='question']": {
          bgcolor: tokenVar("status.warning.bg"),
          borderColor: tokenVar("status.warning.border"),
          borderRadius: `${UI_RADIUS.control}px`,
          gap: uiSize(4),
          p: uiSize(8),
        },
        "& [data-desktop-approval-subject]": { fontSize: UI_TYPE.md, p: uiSize(6) },
      }}
    >
      <Text role="overline" tone="warning">
        Children waiting on you · {controller.count}
      </Text>
      {controller.rows.map(({ request, answers }, index) => (
        <Box key={request.key} data-ui-delegated-input={request.identity}>
          <DesktopAttentionRequestCard
            request={request}
            answers={answers}
            waiting={controller.count}
            position={index + 1}
            framing="context"
            localLetters
            commandsActive={false}
            onOpenTask={() => (onOpenTask ?? controller.openTask)(request.owner.sessionId)}
          />
        </Box>
      ))}
    </Box>
  );
}
