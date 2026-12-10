import { UnfoldLessRounded, UnfoldMoreRounded } from "@mui/icons-material";
import { Box } from "@mui/material";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { isMac } from "../../platform";
import {
  KeyClaim,
  KeyScope,
  Text,
  WidgetChip,
  WidgetEvidence,
  WidgetField,
  UI_ICON,
  UI_SPACE,
  uiSize,
  useUiTokens,
} from "../../ui";
import type { DesktopApprovalDockChoice } from "../DesktopApprovalDockView";
import { courseFieldAction } from "./useApprovalCardController";

export function ApprovalChoiceButton({
  choice,
  index,
  path,
  available,
  busyId,
  localLetters,
  formFields,
}: {
  choice: DesktopApprovalDockChoice;
  index: number;
  path: string | null;
  available: boolean;
  busyId: string | null;
  localLetters: boolean;
  formFields: boolean;
}) {
  const localKey = !formFields && index < 9 ? String(index + 1) : path?.slice(1);
  const shortcut = localLetters ? localKey : path ? `␣${path}` : null;
  return (
    <WidgetChip
      title={choice.label}
      data-desktop-approval-choice={String(index + 1)}
      data-desktop-approval-letter={path?.slice(1)}
      data-desktop-approval-kind={choice.kind}
      variant={choice.reject ? "danger" : choice.primary ? "primary" : "secondary"}
      disabled={busyId !== null || choice.disabled === true}
      busy={busyId === choice.id}
      busyLabel="Answer sent, waiting for the session"
      shortcut={shortcut}
      inScope={available}
      onClick={choice.run}
    >
      {choice.label}
    </WidgetChip>
  );
}

export function ApprovalUnfold({
  expanded,
  available,
  disabled,
  onToggle,
}: {
  expanded: boolean;
  available: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <WidgetChip
      variant="ghost"
      shortcut="␣AE"
      inScope={available}
      disabled={disabled}
      aria-label={expanded ? "Collapse request" : "Show full request"}
      aria-expanded={expanded}
      icon={expanded ? <UnfoldLessRounded /> : <UnfoldMoreRounded />}
      onClick={onToggle}
    >
      {""}
    </WidgetChip>
  );
}

export function ApprovalEvidence({ subject, shell = true }: { subject: string; shell?: boolean }) {
  const tokens = useUiTokens();
  if (!shell)
    return (
      <Box data-desktop-approval-subject="">
        <Text
          role="body"
          as="div"
          sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", maxWidth: uiSize(760) }}
        >
          {subject}
        </Text>
      </Box>
    );
  return (
    <Box data-desktop-approval-subject="">
      <WidgetEvidence mono>
        <Box component="span" aria-hidden sx={{ color: tokens.text.muted }}>
          ${" "}
        </Box>
        {subject}
      </WidgetEvidence>
    </Box>
  );
}

export function ChangeCourseField({
  busy,
  onSend,
  onBack,
}: {
  busy: boolean;
  onSend: (text: string) => void;
  onBack: () => void;
}) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = () => {
    if (!busy && text.trim()) onSend(text.trim());
  };
  useEffect(() => ref.current?.focus(), []);
  return (
    <KeyClaim keys={["Esc"]} active={focused}>
      <KeyScope focused={focused}>
        <Box
          data-approval-course=""
          data-desktop-claims="Esc Enter Mod+Enter"
          onFocus={() => setFocused(true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}
          onKeyDown={(event) => {
            const action = courseFieldAction(event.nativeEvent);
            if (!action || (action === "send" && event.target !== ref.current)) return;
            event.preventDefault();
            event.stopPropagation();
            if (action === "back" && !busy) onBack();
            if (action === "send") submit();
          }}
          sx={{ display: "flex", flexDirection: "column", gap: uiSize(UI_SPACE.xs), minWidth: 0 }}
        >
          <Text role="caption" tone="secondary">
            Decline this request and tell the agent what to do instead.
          </Text>
          <WidgetField
            inputRef={ref}
            ariaLabel="Change course"
            placeholder="What should the agent do instead?"
            inputProps={{ "data-desktop-vim": "off" }}
            multiline
            minRows={2}
            maxRows={8}
            disabled={busy}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Box
            sx={{
              display: "flex",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: uiSize(UI_SPACE.xs),
            }}
          >
            <WidgetChip disabled={busy} onClick={onBack} shortcut="Esc" inScope={focused}>
              Back
            </WidgetChip>
            <WidgetChip
              variant="primary"
              disabled={busy || !text.trim()}
              busy={busy}
              onClick={submit}
              shortcut={isMac ? "⌘↵" : "Ctrl+↵"}
              inScope={focused}
            >
              Decline and send
            </WidgetChip>
          </Box>
        </Box>
      </KeyScope>
    </KeyClaim>
  );
}

export function ApprovalMetadata({
  mark,
  detail,
  where,
  waiting,
  riskLabel,
}: {
  mark?: ReactNode;
  detail: string | null;
  where?: string | undefined;
  waiting?: string | null | undefined;
  riskLabel?: string | undefined;
}) {
  return (
    <Text
      role="micro"
      tone="muted"
      as="div"
      sx={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        columnGap: uiSize(UI_SPACE.xs),
        rowGap: uiSize(UI_SPACE.xxs),
        minWidth: 0,
        overflowWrap: "anywhere",
      }}
    >
      {mark ? (
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            flexShrink: 0,
            "& svg": { fontSize: UI_ICON.xs, width: UI_ICON.xs, height: UI_ICON.xs },
          }}
        >
          {mark}
        </Box>
      ) : null}
      {[detail, where, riskLabel, waiting].filter(Boolean).map((item, index) => (
        <Box component="span" key={index}>
          {index > 0 ? "· " : ""}
          <span data-desktop-approval-waiting={item === waiting ? "" : undefined}>{item}</span>
        </Box>
      ))}
    </Text>
  );
}
