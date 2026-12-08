import { Box } from "@mui/material";
import type { ReactNode } from "react";
import {
  KeyLayerGate,
  KeyScope,
  Text,
  UI_FONT_FAMILY,
  UI_RADIUS,
  UI_TYPE,
  UI_WEIGHT,
  UI_FOCUS,
  uiFocusRegionSx,
  uiSize,
  useUiTokens,
} from "../ui";
import { type DesktopApprovalChoice } from "./DesktopApprovalCommands";
import {
  ApprovalChoiceButton,
  ApprovalEvidence,
  ApprovalMetadata,
  ApprovalUnfold,
  ChangeCourseField,
} from "./attention/ApprovalCardParts";
import { ApprovalRiskGlyph, approvalRiskLabel } from "./attention/ApprovalRiskGlyph";
import { type ApprovalRisk, classifyApprovalRisk } from "./attention/approvalRisk";
import {
  useApprovalCardController,
  useCompactApprovalRow,
} from "./attention/useApprovalCardController";
import { useAttentionLayerLive } from "./attention/useAttentionLayerLive";

export interface DesktopApprovalDockChoice extends DesktopApprovalChoice {
  id: string;
  reject: boolean;
  primary: boolean;
}

export interface DesktopApprovalDockViewProps {
  kind: "permission" | "call" | "question" | "unavailable";
  sessionId: string;
  approvalTarget: string;
  approvalRequest: string;
  region?: string | undefined;
  promptKey: string;
  /** Legacy callers can supply the previous tone/icon; risk drives v4. */
  tone?: "warning" | "primary" | undefined;
  icon?: ReactNode;
  mark?: ReactNode;
  title: string;
  detail: string | null;
  where?: string | undefined;
  waiting?: string | null | undefined;
  summary?: string | undefined;
  subject?: string | undefined;
  risk?: ApprovalRisk | undefined;
  choices: readonly DesktopApprovalDockChoice[];
  busyId: string | null;
  notice: string | null;
  noticeTone: "error" | "warning";
  children?: ReactNode;
  /** Full card in Peek (and non-shell forms). */
  framing?: "dock" | "peek" | "context" | undefined;
  /** The one surface whose letters are actually registered in the hub. */
  commandsActive?: boolean | undefined;
  /** The banner keeps a request's controller mounted before opening Peek. */
  hidden?: boolean | undefined;
  /** Run Config Context: letters are local to the focused question, not a
   * second globally registered Answer group under an exclusive modal. */
  localLetters?: boolean | undefined;
  onSendCourse?: ((text: string) => void) | undefined;
}

function ApprovalFooter({
  choices,
  paths,
  busyId,
  keysLive,
  compact,
  localLetters,
}: {
  choices: readonly DesktopApprovalDockChoice[];
  paths: readonly (string | null)[];
  busyId: string | null;
  keysLive: boolean;
  compact: boolean;
  localLetters: boolean;
}) {
  const tokens = useUiTokens();
  const slots = choices.map((choice, index) => ({
    choice,
    index,
    button: (
      <ApprovalChoiceButton
        key={choice.id}
        choice={choice}
        index={index}
        path={paths[index] ?? null}
        available={keysLive}
        busyId={busyId}
        compact={compact}
        localLetters={localLetters}
      />
    ),
  }));
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: uiSize(4),
        flexWrap: compact ? "nowrap" : "wrap",
        flexShrink: compact ? 0 : undefined,
        minWidth: 0,
        ...(compact ? {} : { borderTop: `1px solid ${tokens.border.subtle}`, pt: uiSize(6) }),
      }}
    >
      {slots.filter(({ choice }) => !choice.reject && choice.primary).map(({ button }) => button)}
      {slots.filter(({ choice }) => !choice.reject && !choice.primary).map(({ button }) => button)}
      {!compact && slots.some(({ choice }) => choice.reject) ? <Box sx={{ flex: 1 }} /> : null}
      {slots.filter(({ choice }) => choice.reject).map(({ button }) => button)}
    </Box>
  );
}

function ApprovalNotice({ notice, tone }: { notice: string | null; tone: "error" | "warning" }) {
  return notice ? (
    <Box role="alert">
      <Text role="caption" tone={tone}>
        {notice}
      </Text>
    </Box>
  ) : null;
}

/** The actual v4 card and compact row used in both the pane and Peek. Props
 * are display data/handlers only, so the same component can be rendered in
 * Storybook without creating a connection or reading a session store. */
export function DesktopApprovalDockView(
  props: DesktopApprovalDockViewProps,
): React.JSX.Element | null {
  const tokens = useUiTokens();
  const risk = props.risk ?? classifyApprovalRisk(props.subject ?? "");
  const full = props.framing === "peek" || props.framing === "context";
  const canCompact =
    !!props.subject && ((props.kind === "permission" && !props.children) || props.kind === "call");
  const controls = useApprovalCardController({
    promptKey: props.promptKey,
    choices: props.choices,
    risk,
    busy: props.busyId !== null,
    hidden: props.hidden === true,
    full,
    commandsActive: props.commandsActive !== false,
    localLetters: props.localLetters === true,
    canCompact,
    onSendCourse: props.onSendCourse,
  });
  const compactCandidate =
    !full &&
    canCompact &&
    risk === "read" &&
    !controls.expanded &&
    props.notice === null &&
    !props.hidden;
  const layout = useCompactApprovalRow(
    compactCandidate,
    JSON.stringify(controls.choiceRows.map((c) => c.label)),
  );
  const layerLive = useAttentionLayerLive(layout.frame);
  if (props.hidden) return null;

  const mark = props.mark ?? props.icon;
  const footer = (
    <ApprovalFooter
      choices={controls.choiceRows}
      paths={controls.paths}
      busyId={props.busyId}
      keysLive={controls.keysLive}
      compact={layout.compact}
      localLetters={props.localLetters === true}
    />
  );
  const toggle =
    !props.localLetters && controls.canExpand ? (
      <ApprovalUnfold
        expanded={!layout.compact}
        available={controls.keysLive}
        onToggle={controls.toggle}
      />
    ) : null;

  return (
    <KeyLayerGate live={layerLive}>
      <KeyScope focused={controls.keysLive}>
        <Box
          ref={layout.frame}
          data-desktop-approval-framing={props.framing ?? "dock"}
          sx={{
            flexShrink: 0,
            minWidth: 0,
            px: uiSize(8),
            pb: uiSize(8),
            pt: uiSize(full ? 0 : 4),
          }}
        >
          <Box
            ref={layout.compact ? layout.row : undefined}
            role="group"
            aria-label={props.title}
            data-desktop-approval-dock={props.kind}
            data-desktop-approval-risk={risk}
            data-desktop-approval-layout={layout.compact ? "row" : "card"}
            data-approval-session={props.sessionId}
            data-approval-target={props.approvalTarget}
            data-approval-request={props.approvalRequest}
            data-desktop-attention-request-key={props.promptKey}
            data-desktop-region={props.region ?? "conversation.approval"}
            data-desktop-keys={props.localLetters ? "own" : undefined}
            tabIndex={-1}
            {...controls.focusProps}
            onKeyDown={controls.onLocalKeyDown}
            sx={{
              minWidth: 0,
              outline: "none",
              display: "flex",
              gap: uiSize(6),
              fontFamily: UI_FONT_FAMILY.ui,
              bgcolor: tokens.surface.elevated,
              border: `1px solid ${tokens.border.strong}`,
              borderRadius: `${UI_RADIUS.panel}px`,
              transition: UI_FOCUS.transition,
              // A workspace region already owns the shared ::after frame.
              // Embedded approval cards also need the same frame when
              // keyboard focus enters them outside that workspace.
              "&:focus-within:not([data-desktop-focused='true'])": uiFocusRegionSx(),
              ...(layout.compact
                ? {
                    alignItems: "center",
                    minHeight: uiSize(38),
                    px: uiSize(8),
                    overflow: "hidden",
                  }
                : {
                    flexDirection: "column",
                    p: uiSize(8),
                    maxHeight: "min(58vh, 520px)",
                    overflowY: "auto",
                  }),
            }}
          >
            {layout.compact ? (
              <CompactApprovalContent
                risk={risk}
                mark={mark}
                subject={props.subject}
                subjectRef={layout.subject}
                waiting={props.waiting}
                toggle={toggle}
                footer={footer}
              />
            ) : (
              <>
                <ApprovalCardHeader {...props} risk={risk} mark={mark} toggle={toggle} />
                {props.children ??
                  (props.subject ? (
                    <ApprovalEvidence subject={props.subject} shell={props.kind === "permission"} />
                  ) : null)}
                {controls.courseOpen && props.onSendCourse ? (
                  <ChangeCourseField
                    busy={props.busyId !== null}
                    onSend={props.onSendCourse}
                    onBack={controls.closeCourse}
                  />
                ) : (
                  footer
                )}
                <ApprovalNotice notice={props.notice} tone={props.noticeTone} />
              </>
            )}
          </Box>
        </Box>
      </KeyScope>
    </KeyLayerGate>
  );
}

function CompactApprovalContent({
  risk,
  mark,
  subject,
  subjectRef,
  waiting,
  toggle,
  footer,
}: {
  risk: ApprovalRisk;
  mark?: ReactNode;
  subject?: string | undefined;
  subjectRef: React.RefObject<HTMLSpanElement | null>;
  waiting?: string | null | undefined;
  toggle: ReactNode;
  footer: ReactNode;
}) {
  const tokens = useUiTokens();
  return (
    <>
      <ApprovalRiskGlyph risk={risk} />
      {mark}
      <Box
        component="span"
        ref={subjectRef}
        data-desktop-approval-subject=""
        title={subject}
        sx={{
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.md,
          color: tokens.text.primary,
        }}
      >
        {subject?.replace(/\s+/g, " ")}
      </Box>
      {waiting ? (
        <Text role="micro" tone="muted" sx={{ flexShrink: 0 }}>
          <span data-desktop-approval-waiting="">{waiting}</span>
        </Text>
      ) : null}
      {toggle}
      {footer}
    </>
  );
}

function ApprovalCardHeader({
  title,
  summary,
  detail,
  mark,
  where,
  waiting,
  risk,
  toggle,
}: DesktopApprovalDockViewProps & {
  risk: ApprovalRisk;
  toggle: ReactNode;
}) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: uiSize(8), minWidth: 0 }}>
      <ApprovalRiskGlyph risk={risk} tile />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Text role="body" weight={UI_WEIGHT.heading} sx={{ overflowWrap: "anywhere" }}>
          {summary || title}
        </Text>
        <ApprovalMetadata
          mark={mark}
          detail={detail}
          where={where}
          waiting={waiting}
          riskLabel={approvalRiskLabel(risk)}
        />
      </Box>
      {toggle}
    </Box>
  );
}
