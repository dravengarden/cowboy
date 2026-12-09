// `button` and `choice` nodes (docs/widgets.md §5.2, §8). In a published
// widget a `prompt` button or a choice's Send asks the Controller for the
// exact message, shows it for confirmation and queues it as the person's
// message; a decided input shows what was sent and stays inert. `copy` and
// `open` act locally. Inline fences have no interaction context, so their
// decision inputs stay inert.

import { cssTint, tokenVar } from "../ui/themes/variables";
import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from "react";
import { Box, Button, Checkbox, FormControlLabel, Link, Radio, Typography } from "@mui/material";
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

const WidgetConfirm = lazy(() => import("./WidgetConfirm"));

type Of<T extends ParsedNode["type"]> = Extract<ParsedNode, { type: T }>;

export type OnOpenRef = (ref: WorkspaceOpenRef) => void;
/** The session's host owns workspace navigation. Inline and published
 * widgets can both open local refs without enabling decision inputs. */
export const WidgetOpenRefContext = createContext<OnOpenRef | null>(null);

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
      sx={{ textAlign: "left", font: "inherit" }}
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
    <Typography variant="body2">
      <RefText to={node.to} {...(onOpenRef ? { onOpenRef } : {})}>
        {node.label}
      </RefText>
    </Typography>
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
          gap: 0.5,
          alignItems: "center",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
          fontSize: "0.85em",
          border: 1,
          borderColor: "divider",
          borderRadius: 1,
          px: 0.75,
          py: 0.25,
          maxWidth: "100%",
          overflowWrap: "anywhere",
        }}
      >
        <InsertDriveFileOutlined sx={{ fontSize: "1.1em" }} />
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

function SentNote({ labels }: { labels: readonly string[] | null }): React.JSX.Element {
  return (
    <Typography
      variant="caption"
      color="success.main"
      data-widget-sent=""
      sx={{ display: "inline-flex", gap: 0.5, alignItems: "center" }}
    >
      <CheckRounded sx={{ fontSize: "1.1em" }} aria-hidden />
      {labels && labels.length > 0 ? `Sent: ${labels.join("; ")}` : "Sent"}
    </Typography>
  );
}

function ErrorNote({ text }: { text: string | null }): React.JSX.Element | null {
  return text ? (
    <Typography variant="caption" color="error.main" role="alert">
      {text}
    </Typography>
  ) : null;
}

function ButtonInput({
  node,
  onOpenRef,
}: {
  node: Of<"button">;
  onOpenRef?: OnOpenRef;
}): React.JSX.Element {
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
  return (
    <Box sx={{ display: "grid", gap: 0.5, justifyItems: "start", minWidth: 0 }}>
      <Button
        size="small"
        data-widget-button={node.id}
        disabled={!enabled || flow.pending}
        variant={
          node.variant === "primary" ? "contained" : node.variant === "text" ? "text" : "outlined"
        }
        color={node.variant === "destructive" ? "error" : "primary"}
        startIcon={chosen ? <CheckRounded /> : undefined}
        title={
          enabled || chosen || flow.decided
            ? undefined
            : action.kind === "open"
              ? "Open target unavailable"
              : "Read-only widget: reply in the composer"
        }
        onClick={onClick}
        sx={{
          textTransform: "none",
          minHeight: { xs: 44, sm: 32 },
          maxWidth: "100%",
          ...(node.variant === "text" ? {} : { px: { xs: 2, sm: 1.5 } }),
        }}
      >
        {copied ? "Copied" : node.label}
      </Button>
      {chosen ? <SentNote labels={null} /> : null}
      <ErrorNote text={flow.error} />
      {flow.confirm}
    </Box>
  );
}

// One line of choice label; the control box shares it so radio/checkbox stays
// aligned with the first line at every font scale without negative margins.
const CHOICE_LINE = "1.375rem";

function ChoiceInput({ node }: { node: Of<"choice"> }): React.JSX.Element {
  const multiple = node.multiple === true;
  const max = multiple ? (node.max_selected ?? WIDGET_LIMITS.maxSelected) : 1;
  const initial =
    node.value === undefined ? [] : Array.isArray(node.value) ? node.value : [node.value];
  const [selected, setSelected] = useState<string[]>(initial.slice(0, max));
  const flow = useDecision(node.id, node.submit?.confirm, false);
  const decidedLabels = flow.decided?.labels ?? null;
  const shown = decidedLabels
    ? node.options.filter((o) => decidedLabels.includes(o.label)).map((o) => o.value)
    : selected;
  const editable = flow.live && !flow.pending;
  const toggle = (value: string): void => {
    if (!multiple) return setSelected([value]);
    setSelected((current) =>
      current.includes(value)
        ? current.filter((v) => v !== value)
        : current.length < max
          ? [...current, value]
          : current,
    );
  };
  return (
    <Box sx={{ display: "grid", gap: 0.75, minWidth: 0 }} data-widget-choice={node.id}>
      <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>
        {node.label}
      </Typography>
      <Box
        role={multiple ? "group" : "radiogroup"}
        aria-label={node.label}
        sx={{ display: "grid", gap: 0.75, minWidth: 0 }}
      >
        {node.options.map((option) => {
          const checked = shown.includes(option.value);
          const disabled = !editable || (multiple && !checked && selected.length >= max);
          const Control = multiple ? Checkbox : Radio;
          return (
            <FormControlLabel
              key={option.value}
              data-widget-choice-option=""
              data-selected={checked ? "true" : undefined}
              disabled={disabled}
              sx={(t) => ({
                display: "flex",
                alignItems: "flex-start",
                gap: 1,
                m: 0,
                minWidth: 0,
                px: 1.25,
                py: 0.875,
                minHeight: { xs: 44, sm: "auto" },
                borderRadius: 1.5,
                border: 1,
                borderColor: checked ? cssTint(tokenVar("accent.solid"), 0.55) : "divider",
                bgcolor: checked
                  ? cssTint(tokenVar("accent.solid"), t.palette.mode === "dark" ? 0.18 : 0.08)
                  : cssTint(tokenVar("surface.panel"), 0.6),
                transition: "background-color 120ms ease, border-color 120ms ease",
                "@media (hover: hover)": {
                  "&:hover": disabled
                    ? {}
                    : { borderColor: cssTint(tokenVar("accent.solid"), 0.4) },
                },
                "& .MuiFormControlLabel-label": { flex: 1, minWidth: 0 },
                "& .MuiRadio-root, & .MuiCheckbox-root": {
                  p: 0,
                  flexShrink: 0,
                  height: CHOICE_LINE,
                  "& .MuiSvgIcon-root": { fontSize: "1.25rem" },
                },
              })}
              control={
                <Control
                  size="small"
                  checked={checked}
                  disabled={disabled}
                  onChange={(): void => toggle(option.value)}
                />
              }
              label={
                <Box component="span" sx={{ display: "grid", gap: 0.25, minWidth: 0 }}>
                  <Typography
                    variant="body2"
                    component="span"
                    sx={{
                      lineHeight: CHOICE_LINE,
                      fontWeight: checked ? 600 : 400,
                      overflowWrap: "anywhere",
                    }}
                  >
                    {option.label}
                  </Typography>
                  {option.detail ? (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      component="span"
                      sx={{ lineHeight: 1.4, overflowWrap: "anywhere" }}
                    >
                      {option.detail}
                    </Typography>
                  ) : null}
                </Box>
              }
            />
          );
        })}
      </Box>
      {decidedLabels || flow.sent ? (
        <SentNote labels={decidedLabels} />
      ) : flow.interaction ? (
        <Box sx={{ pt: 0.25 }}>
          <Button
            size="small"
            variant="contained"
            data-widget-choice-send={node.id}
            disabled={!editable || selected.length === 0}
            onClick={(): void => void flow.start(selected)}
            sx={{
              textTransform: "none",
              minHeight: { xs: 44, sm: 32 },
              px: { xs: 2, sm: 1.5 },
              maxWidth: "100%",
            }}
          >
            {node.submit?.label ?? "Send"}
          </Button>
        </Box>
      ) : null}
      <ErrorNote text={flow.error} />
      {flow.confirm}
    </Box>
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
