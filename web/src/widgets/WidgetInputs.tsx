// `button` and `choice` nodes (docs/widgets.md §5.2, §8). In a published
// widget a `prompt` button or a choice's Send asks the Controller for the
// exact message, shows it for confirmation and queues it as the person's
// message; a decided input shows what was sent and stays inert. `copy` and
// `open` act locally. Inline fences have no interaction context, so their
// decision inputs stay inert.

import { tokenVar } from "../ui/themes/variables";
import { SurfaceContext } from "../surface/SurfaceProfile";
import { isMac } from "../platform";
import { handleOptionListKey, isWidgetSubmitKey } from "../desktop/commands/widgetFormKeys";
import {
  KeyScope,
  OptionList,
  StatusGlyph,
  Text,
  WidgetChip,
  UI_BORDER,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_RADIUS,
  UI_SPACE,
  UI_TOUCH_TARGET,
  UI_TYPE,
  UI_WEIGHT,
  uiSize,
  type WidgetChipVariant,
} from "../ui";
import { lazy, Suspense, useContext, useState, type ReactNode } from "react";
import { Box, Button, Link } from "@mui/material";
import CheckRounded from "@mui/icons-material/CheckRounded";
import InsertDriveFileOutlined from "@mui/icons-material/InsertDriveFileOutlined";
import { WIDGET_LIMITS } from "../../../contracts/widget-v1.ts";
import { openExternalUrl, safeExternalUrl } from "../openExternal";
import {
  isWorkspaceOpenRef,
  type ParsedNode,
  type Ref,
  type WorkspaceOpenRef,
} from "./widgetDocument";
import type { ConfirmTarget } from "./WidgetConfirm";
import { requestInteraction, useWidgetInteraction } from "./widgetInteractions";
import { WidgetLinkText } from "./WidgetLinkText";

import { WidgetOpenRefContext, type OnOpenRef } from "./widgetOpenRefContext";
export { WidgetOpenRefContext, type OnOpenRef } from "./widgetOpenRefContext";

const WidgetConfirm = lazy(() => import("./WidgetConfirm"));

type Of<T extends ParsedNode["type"]> = Extract<ParsedNode, { type: T }>;

export function widgetOpenAction(to: Ref, onOpenRef?: OnOpenRef): (() => void) | undefined {
  if (to?.kind === "url" && typeof to.url === "string" && to.url.startsWith("https:")) {
    const url = safeExternalUrl(to.url);
    return url ? () => openExternalUrl(url) : undefined;
  }
  if (onOpenRef && isWorkspaceOpenRef(to)) return () => onOpenRef(to);
  return undefined;
}

function useOpenRef(onOpenRef?: OnOpenRef): OnOpenRef | undefined {
  const inherited = useContext(WidgetOpenRefContext);
  return onOpenRef ?? inherited ?? undefined;
}

function RefText({
  to,
  children,
  onOpenRef,
}: {
  to: Ref;
  children: ReactNode;
  onOpenRef?: OnOpenRef;
}) {
  const handler = useOpenRef(onOpenRef);
  if (to.kind === "url") return <WidgetLinkText url={to.url}>{children}</WidgetLinkText>;
  const open = widgetOpenAction(to, handler);
  return open ? (
    <Link
      component="button"
      type="button"
      underline="hover"
      onClick={open}
      sx={{ textAlign: "left", font: "inherit", color: tokenVar("text.link") }}
    >
      {children}
    </Link>
  ) : (
    <>{children}</>
  );
}

/** Reference-aware leaf views for the widget renderer. They share the same
 * optional local navigation context as the open button. */
export function LinkNode({ node, onOpenRef }: { node: Of<"link">; onOpenRef?: OnOpenRef }) {
  return (
    <Text role="body" as="div" sx={{ color: tokenVar("text.link") }}>
      <RefText to={node.to} {...(onOpenRef ? { onOpenRef } : {})}>
        {node.label}
      </RefText>
    </Text>
  );
}

export function FileNode({ node, onOpenRef }: { node: Of<"file">; onOpenRef?: OnOpenRef }) {
  const to: WorkspaceOpenRef = {
    kind: "file",
    path: node.path,
    ...(node.line !== undefined ? { line: node.line } : {}),
  };
  return (
    <RefText to={to} {...(onOpenRef ? { onOpenRef } : {})}>
      <Box
        component="span"
        sx={{
          display: "inline-flex",
          gap: uiSize(UI_SPACE.xs),
          alignItems: "center",
          fontFamily: UI_FONT_FAMILY.mono,
          fontSize: UI_TYPE.md,
          bgcolor: tokenVar("surface.panel"),
          border: UI_BORDER.subtle,
          borderRadius: `${UI_RADIUS.inset}px`,
          px: uiSize(6),
          py: uiSize(UI_SPACE.xxs),
          maxWidth: "100%",
          overflowWrap: "anywhere",
        }}
      >
        <InsertDriveFileOutlined sx={{ fontSize: UI_ICON.xs, flexShrink: 0 }} />
        {node.path}
        {node.line ? `:${node.line}` : ""}
        {node.summary ? (
          <Box component="span" sx={{ color: "text.secondary", fontFamily: "inherit" }}>
            {` — ${node.summary}`}
          </Box>
        ) : null}
      </Box>
    </RefText>
  );
}

/** Preview, confirm and send one decision of input `nodeId`. */
function useDecision(nodeId: string, agentNote: string | undefined, destructive: boolean) {
  const interaction = useWidgetInteraction();
  const [target, setTarget] = useState<ConfirmTarget | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const decided = interaction?.decided[nodeId];
  const live = interaction !== null && !interaction.closed && !decided && !sent;
  const start = async (values: string[]): Promise<void> => {
    if (!interaction || !live) return;
    setPending(true);
    setError(null);
    const request = { revision: interaction.revision, node_id: nodeId, values };
    const reply = await requestInteraction(interaction.sessionId, interaction.widgetId, request);
    setPending(false);
    if (reply.kind === "preview" || reply.kind === "changed") {
      setTarget({
        sessionId: interaction.sessionId,
        widgetId: interaction.widgetId,
        request,
        message: reply.message,
        messageSha256: reply.messageSha256,
        agentNote,
        destructive,
      });
    } else if (reply.kind === "refused") {
      setError(reply.message);
    }
  };
  const confirm = target ? (
    <Suspense fallback={null}>
      <WidgetConfirm
        target={target}
        onClose={(done): void => {
          setTarget(null);
          if (done) setSent(true);
        }}
      />
    </Suspense>
  ) : null;
  return { interaction, decided, sent, live, pending, error, start, confirm };
}

function SentNote({ labels }: { labels: readonly string[] | null }) {
  return (
    <Box
      data-widget-sent=""
      sx={{ display: "inline-flex", alignItems: "center", gap: uiSize(UI_SPACE.xs) }}
    >
      <StatusGlyph status="done" size="xs" tooltip={false} />
      <Text role="caption" tone="success">
        {labels && labels.length > 0 ? `Sent: ${labels.join("; ")}` : "Sent"}
      </Text>
    </Box>
  );
}

function ErrorNote({ text }: { text: string | null }) {
  return text ? (
    <Box role="alert">
      <Text role="caption" tone="error">
        {text}
      </Text>
    </Box>
  ) : null;
}

function chipVariant(variant: Of<"button">["variant"]): WidgetChipVariant {
  return variant === "primary"
    ? "primary"
    : variant === "text"
      ? "ghost"
      : variant === "destructive"
        ? "danger"
        : "secondary";
}

function ButtonInput({
  node,
  onOpenRef,
}: {
  node: Of<"button">;
  onOpenRef?: OnOpenRef;
}): React.JSX.Element {
  const desktop = useContext(SurfaceContext)?.kind === "desktop";
  const flow = useDecision(node.id, node.confirm, node.variant === "destructive");
  const [copied, setCopied] = useState(false);
  const handler = useOpenRef(onOpenRef);
  const action = node.action;
  const open = action.kind === "open" ? widgetOpenAction(action.to, handler) : undefined;
  const local = action.kind === "copy" || open !== undefined;
  const enabled = !node.disabled && (local || (action.kind === "prompt" && flow.live));
  const chosen = flow.decided?.chosen === true || flow.sent;
  const onClick = (): void => {
    if (!enabled || flow.pending) return;
    if (action.kind === "copy") {
      void navigator.clipboard?.writeText(action.text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      });
    } else if (action.kind === "open") {
      open?.();
    } else {
      void flow.start([]);
    }
  };
  const title =
    enabled || chosen || flow.decided
      ? undefined
      : action.kind === "open"
        ? "Open target unavailable"
        : "Read-only widget: reply in the composer";
  return (
    <Box sx={{ display: "grid", gap: uiSize(UI_SPACE.xs), justifyItems: "start", minWidth: 0 }}>
      {desktop ? (
        <WidgetChip
          data-widget-button={node.id}
          variant={chipVariant(node.variant)}
          disabled={!enabled || flow.pending}
          busy={flow.pending}
          title={title}
          onClick={onClick}
        >
          {copied ? "Copied" : node.label}
        </WidgetChip>
      ) : (
        <Button
          size="small"
          data-widget-button={node.id}
          disabled={!enabled || flow.pending}
          variant={
            node.variant === "primary" ? "contained" : node.variant === "text" ? "text" : "outlined"
          }
          color={node.variant === "destructive" ? "error" : "primary"}
          startIcon={chosen ? <CheckRounded /> : undefined}
          title={title}
          onClick={onClick}
          sx={{
            textTransform: "none",
            minHeight: UI_TOUCH_TARGET.frequent,
            "@media (pointer: coarse)": { minHeight: UI_TOUCH_TARGET.frequent },
            maxWidth: "100%",
            ...(node.variant === "text" ? {} : { px: { xs: 2, sm: 1.5 } }),
          }}
        >
          {copied ? "Copied" : node.label}
        </Button>
      )}
      {chosen ? <SentNote labels={null} /> : null}
      <ErrorNote text={flow.error} />
      {flow.confirm}
    </Box>
  );
}

function ChoiceInput({ node }: { node: Of<"choice"> }): React.JSX.Element {
  const desktop = useContext(SurfaceContext)?.kind === "desktop";
  const multiple = node.multiple === true;
  const max = multiple ? (node.max_selected ?? WIDGET_LIMITS.maxSelected) : 1;
  const initial =
    node.value === undefined ? [] : Array.isArray(node.value) ? node.value : [node.value];
  const [selected, setSelected] = useState<string[]>(initial.slice(0, max));
  const [focused, setFocused] = useState(false);
  const flow = useDecision(node.id, node.submit?.confirm, false);
  const decidedLabels = flow.decided?.labels ?? null;
  const shown = decidedLabels
    ? node.options.filter((o) => decidedLabels.includes(o.label)).map((o) => o.value)
    : selected;
  const editable = flow.live && !flow.pending;
  const toggle = (value: string): void => {
    if (!editable) return;
    if (!multiple) return setSelected([value]);
    setSelected((current) =>
      current.includes(value)
        ? current.filter((v) => v !== value)
        : current.length < max
          ? [...current, value]
          : current,
    );
  };
  const submit = () => {
    if (!editable || selected.length === 0) return false;
    void flow.start(selected);
    return true;
  };
  return (
    <KeyScope focused={focused}>
      <Box
        data-widget-choice={node.id}
        onFocus={(event) => setFocused(event.currentTarget.contains(event.target))}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
        }}
        onKeyDown={
          desktop
            ? (event) => {
                if (
                  event.defaultPrevented ||
                  !(event.target instanceof Node && event.currentTarget.contains(event.target))
                )
                  return;
                if (
                  isWidgetSubmitKey(event.nativeEvent) &&
                  ((!event.repeat && submit()) ||
                    (event.target instanceof HTMLElement && event.target.matches("button")))
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }
            : undefined
        }
        sx={{ display: "grid", gap: uiSize(UI_SPACE.xs), minWidth: 0, maxWidth: uiSize(760) }}
      >
        <Text role="caption" weight={UI_WEIGHT.strong} sx={{ overflowWrap: "anywhere" }}>
          {node.label}
        </Text>
        <OptionList
          ariaLabel={node.label}
          selected={shown}
          multiple={multiple}
          disabled={!editable}
          density={desktop ? "compact" : "touch"}
          onToggle={toggle}
          options={node.options.map((option) => ({
            value: option.value,
            title: option.label,
            description: option.detail,
            disabled: multiple && !shown.includes(option.value) && selected.length >= max,
            data: { "data-widget-choice-option": "" },
          }))}
          onKeyDown={(event) => {
            if (
              handleOptionListKey(event.nativeEvent, event.currentTarget, {
                onPick: (index) => {
                  const option = node.options[index];
                  if (option) toggle(option.value);
                },
                onSubmit: submit,
              })
            ) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
        />
        {decidedLabels || flow.sent ? (
          <SentNote labels={decidedLabels} />
        ) : flow.interaction ? (
          <Box>
            {desktop ? (
              <WidgetChip
                variant="primary"
                data-widget-choice-send={node.id}
                disabled={!editable || selected.length === 0}
                busy={flow.pending}
                shortcut={isMac ? "⌘↵" : "Ctrl+↵"}
                inScope={focused}
                onClick={submit}
              >
                {node.submit?.label ?? "Send"}
              </WidgetChip>
            ) : (
              <Button
                size="small"
                variant="contained"
                data-widget-choice-send={node.id}
                disabled={!editable || selected.length === 0}
                onClick={submit}
                sx={{
                  textTransform: "none",
                  minHeight: UI_TOUCH_TARGET.frequent,
                  "@media (pointer: coarse)": { minHeight: UI_TOUCH_TARGET.frequent },
                  px: { xs: 2, sm: 1.5 },
                  maxWidth: "100%",
                }}
              >
                {node.submit?.label ?? "Send"}
              </Button>
            )}
          </Box>
        ) : null}
        <ErrorNote text={flow.error} />
        {flow.confirm}
      </Box>
    </KeyScope>
  );
}

/** What the person sees and chooses from on an input. Local state (sent,
 *  selection, errors, a pending confirm) belongs to one signature: when the
 *  agent changes the input, it starts fresh. */
function inputSignature(node: Of<"button"> | Of<"choice">): string {
  return JSON.stringify(
    node.type === "choice"
      ? [
          node.type,
          node.label,
          node.options.map((o) => [o.value, o.label]),
          node.multiple,
          node.max_selected,
          node.group,
        ]
      : [node.type, node.label, node.action.kind, node.group],
  );
}

export function ButtonNode({
  node,
  onOpenRef,
}: {
  node: Of<"button">;
  onOpenRef?: OnOpenRef;
}): React.JSX.Element {
  return (
    <ButtonInput key={inputSignature(node)} node={node} {...(onOpenRef ? { onOpenRef } : {})} />
  );
}

export function ChoiceNode({ node }: { node: Of<"choice"> }): React.JSX.Element {
  return <ChoiceInput key={inputSignature(node)} node={node} />;
}
