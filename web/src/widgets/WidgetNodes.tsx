// Render validated widget content as data, with the shared widget kit.
// Input and image admission remain in WidgetInputs and WidgetImages.
import { Box } from "@mui/material";
import { ExpandLessRounded, ExpandMoreRounded, RemoveRounded } from "@mui/icons-material";
import type { ListItem, Step, Tone } from "../../../contracts/widget-v1.ts";
import { WIDGET_LIMITS } from "../../../contracts/widget-v1.ts";
import { Markdown } from "../Markdown";
import {
  FirstLineGlyph,
  glyphStatusFromWord,
  LoadingMark,
  LoadingSweepBar,
  Notice,
  Progress,
  StatusBadge,
  StatusGlyph,
  Text,
  WidgetFrame,
  UI_BORDER,
  UI_FONT_FAMILY,
  UI_ICON,
  UI_SPACE,
  UI_WEIGHT,
  uiSize,
  useUiTokens,
} from "../ui";
import { cellParts, widgetToneColor, widgetUiTone } from "./widgetFormat";
import type { ParsedNode } from "./widgetDocument";
import { WidgetLinkText } from "./WidgetLinkText";
import { WidgetTable } from "./WidgetTable";
import { GalleryNode, ImageNode } from "./WidgetImages";
import { ButtonNode, ChoiceNode, LinkNode, FileNode } from "./WidgetInputs";
import { moreLabel, previewSlice, useWidgetMode } from "./widgetMode";

const GAP = { xs: UI_SPACE.xxs, sm: UI_SPACE.xs, md: UI_SPACE.sm, lg: UI_SPACE.md } as const;
const proseSx = {
  minWidth: 0,
  maxWidth: uiSize(760),
  fontFamily: UI_FONT_FAMILY.ui,
  overflowWrap: "anywhere",
  // No pre-wrap: the Markdown renderer keeps "\n" text between blocks, which
  // pre-wrap would draw as blank lines.
  "& p, & [data-md-p='true']": { m: 0, fontFamily: "inherit" },
  "& [data-markdown-fallback]": { fontFamily: "inherit", fontSize: "inherit" },
} as const;

function ListItems({ items, ordered }: { items: ListItem[]; ordered: boolean }) {
  return (
    <Box
      component={ordered ? "ol" : "ul"}
      sx={{ m: 0, pl: uiSize(UI_SPACE.lg), "& li + li": { mt: uiSize(UI_SPACE.xxs) } }}
    >
      {items.map((item, index) => (
        <li key={index}>
          <Text role="body" sx={{ color: widgetToneColor(item.tone), overflowWrap: "anywhere" }}>
            {item.to?.kind === "url" ? (
              <WidgetLinkText url={item.to.url}>{item.text}</WidgetLinkText>
            ) : (
              item.text
            )}
          </Text>
          {item.children?.length ? <ListItems items={item.children} ordered={ordered} /> : null}
        </li>
      ))}
    </Box>
  );
}

function StepIcon({ state }: { state: Step["state"] }) {
  const tokens = useUiTokens();
  if (state === "skipped")
    return (
      <RemoveRounded titleAccess="Skipped" sx={{ fontSize: UI_ICON.sm, color: tokens.text.muted }} />
    );
  return (
    <StatusGlyph
      status={state === "pending" ? "waiting" : state === "active" ? "running" : state}
    />
  );
}

type Of<T extends ParsedNode["type"]> = Extract<ParsedNode, { type: T }>;

function Card({ node, children }: { node: Of<"card">; children?: React.ReactNode }) {
  return (
    <WidgetFrame variant="nested">
      {node.title || node.status ? (
        <Box
          sx={{ display: "flex", gap: uiSize(UI_SPACE.sm), alignItems: "center", flexWrap: "wrap" }}
        >
          {node.title ? (
            <Text
              role="body"
              weight={UI_WEIGHT.strong}
              sx={{ flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere" }}
            >
              {node.title}
            </Text>
          ) : null}
          {node.status ? <WidgetStatus label={node.status.label} tone={node.status.tone} /> : null}
        </Box>
      ) : null}
      {node.subtitle ? (
        <Text role="caption" tone="secondary">
          {node.subtitle}
        </Text>
      ) : null}
      {children}
      {node.actions?.length ? (
        <Box sx={{ display: "flex", gap: uiSize(UI_SPACE.xs), flexWrap: "wrap" }}>
          {node.actions.map((action) => (
            <WidgetNode key={action.id} node={action} />
          ))}
        </Box>
      ) : null}
    </WidgetFrame>
  );
}

export function WidgetStatus({ label, tone }: { label: string; tone?: Tone | undefined }) {
  // A lifecycle word draws as its glyph; a data pill shrinks and ellipsizes.
  const pill = !glyphStatusFromWord(label);
  return (
    <StatusBadge
      label={label}
      tone={widgetUiTone(tone)}
      sx={
        pill
          ? {
              maxWidth: "100%",
              minWidth: 0,
              flexShrink: 1,
              "& > span:last-of-type": {
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
              },
            }
          : undefined
      }
    />
  );
}

function StackNode({ node, children }: { node: Of<"stack">; children?: React.ReactNode }) {
  return (
    <Box
      data-widget-stack={node.direction ?? "column"}
      sx={{
        display: "flex",
        flexDirection: node.direction === "row" ? "row" : "column",
        flexWrap: node.direction === "row" ? "wrap" : "nowrap",
        gap: uiSize(GAP[node.gap ?? "sm"]),
        alignItems:
          node.align === "center"
            ? "center"
            : node.align === "end"
              ? "flex-end"
              : node.align === "stretch"
                ? "stretch"
                : node.direction === "row"
                  ? "flex-start"
                  : "stretch",
        minWidth: 0,
        // A row keeps ≥120 CSS pixels per child and wraps on a narrow surface.
        ...(node.direction === "row"
          ? { "& > *": { flex: "1 1 120px", minWidth: "min(120px, 100%)" } }
          : {}),
      }}
    >
      {children}
    </Box>
  );
}

function SectionNode({ node, children }: { node: Of<"section">; children?: React.ReactNode }) {
  const tokens = useUiTokens();
  return (
    <Box
      component="details"
      open={!node.collapsed}
      sx={{
        minWidth: 0,
        "& > summary": {
          display: "flex",
          alignItems: "center",
          gap: uiSize(UI_SPACE.xs),
          cursor: "pointer",
          minHeight: uiSize(28),
          listStyle: "none",
          "&::-webkit-details-marker": { display: "none" },
          color: tokens.text.secondary,
        },
        "&[open] > summary > .widget-section-closed, &:not([open]) > summary > .widget-section-open":
          { display: "none" },
      }}
    >
      <Box component="summary" role="button" tabIndex={0} data-desktop-claims="Space">
        <ExpandMoreRounded className="widget-section-closed" sx={{ fontSize: UI_ICON.xs }} />
        <ExpandLessRounded className="widget-section-open" sx={{ fontSize: UI_ICON.xs }} />
        <Text role="caption" weight={UI_WEIGHT.strong} sx={{ overflowWrap: "anywhere" }}>
          {node.title}
        </Text>
      </Box>
      <Box sx={{ display: "grid", gap: uiSize(6), minWidth: 0 }}>{children}</Box>
    </Box>
  );
}

function TextNode({ node }: { node: Of<"text"> }) {
  const role =
    node.variant === "title" ? "section" : node.variant === "caption" ? "caption" : "body";
  return (
    <Text
      as="div"
      role={role}
      tone={node.variant === "caption" ? "muted" : "primary"}
      weight={node.variant === "subtitle" ? UI_WEIGHT.strong : undefined}
      sx={{ ...proseSx, color: widgetToneColor(node.tone) }}
    >
      <Markdown text={node.text} />
    </Text>
  );
}

/** Says how many entries the transcript preview left for the inspector. */
function MoreCaption({ hidden, noun }: { hidden: number; noun: string }) {
  return hidden > 0 ? (
    <Text role="caption" tone="muted" as="div">
      {moreLabel(hidden, noun)}
    </Text>
  ) : null;
}

function ListNode({ node }: { node: Of<"list"> }) {
  const { shown, hidden } = previewSlice(node.items, WIDGET_LIMITS.previewItems, useWidgetMode());
  return (
    <Box sx={{ minWidth: 0, maxWidth: uiSize(760) }}>
      <ListItems items={[...shown]} ordered={node.ordered ?? false} />
      <MoreCaption hidden={hidden} noun="item" />
    </Box>
  );
}

function KvNode({ node }: { node: Of<"kv"> }) {
  const { shown, hidden } = previewSlice(node.items, WIDGET_LIMITS.previewItems, useWidgetMode());
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box
        component="dl"
        data-widget-kv=""
        sx={{
          m: 0,
          display: "grid",
          gridTemplateColumns: `repeat(auto-fit, minmax(min(${uiSize(200)}, 100%), 1fr))`,
          gap: uiSize(UI_SPACE.sm),
        }}
      >
        {shown.map((item, index) => {
          const parts = cellParts(
            { v: item.v, ...(item.tone ? { tone: item.tone } : {}) },
            undefined,
          );
          return (
            <Box key={index} sx={{ minWidth: 0 }}>
              <Box component="dt">
                <Text role="caption" tone="muted">
                  {item.k}
                </Text>
              </Box>
              <Box component="dd" sx={{ m: 0, overflowWrap: "anywhere" }}>
                <Text
                  role="body"
                  weight={UI_WEIGHT.medium}
                  sx={{ color: widgetToneColor(parts.tone) }}
                >
                  {item.to?.kind === "url" ? (
                    <WidgetLinkText url={item.to.url}>{parts.text}</WidgetLinkText>
                  ) : (
                    parts.text
                  )}
                </Text>
              </Box>
            </Box>
          );
        })}
      </Box>
      <MoreCaption hidden={hidden} noun="item" />
    </Box>
  );
}

function ProgressNode({ node }: { node: Of<"progress"> }) {
  const tone = widgetUiTone(node.tone, "accent");
  const circular = node.variant === "circular";
  return (
    <Box sx={{ display: "grid", gap: uiSize(UI_SPACE.xs) }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", gap: uiSize(UI_SPACE.sm) }}>
        {node.label ? <Text role="caption">{node.label}</Text> : null}
        {node.value !== undefined ? (
          <Text role="caption" tone="muted" tabular>
            {Math.round(node.value * 100)}%
          </Text>
        ) : null}
      </Box>
      {node.value !== undefined ? (
        <Progress
          value={node.value * 100}
          variant={circular ? "ring" : "bar"}
          tone={tone}
          sx={{ "& *": { transition: "none" } }}
        />
      ) : circular ? (
        <LoadingMark tone={tone} size="lg" label={node.label ?? "Running"} />
      ) : (
        <LoadingSweepBar label={node.label ?? "Running"} />
      )}
      {node.detail ? (
        <Text role="caption" tone="muted">
          {node.detail}
        </Text>
      ) : null}
    </Box>
  );
}

function StepsNode({ node }: { node: Of<"steps"> }) {
  return (
    <Box
      component="ol"
      sx={{ m: 0, p: 0, listStyle: "none", display: "grid", gap: uiSize(UI_SPACE.xs) }}
    >
      {node.steps.map((step, index) => (
        <Box
          component="li"
          key={index}
          data-step-state={step.state}
          sx={{ display: "flex", gap: uiSize(UI_SPACE.sm), alignItems: "flex-start", minWidth: 0 }}
        >
          <FirstLineGlyph linePx={12.5} lineHeight={1.48}>
            <StepIcon state={step.state} />
          </FirstLineGlyph>
          <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <Text
              role="body"
              as="div"
              tone={step.state === "skipped" ? "muted" : "primary"}
              weight={step.state === "active" ? UI_WEIGHT.strong : undefined}
            >
              {step.label}
            </Text>
            {step.detail ? (
              <Text role="caption" tone="muted">
                {step.detail}
              </Text>
            ) : null}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

function AlertNode({ node }: { node: Of<"alert"> }) {
  return (
    <Notice tone={node.severity} title={node.title} sx={proseSx}>
      <Markdown text={node.text} />
    </Notice>
  );
}

type Leaf = Of<
  "progress" | "steps" | "alert" | "image" | "gallery" | "button" | "choice" | "unsupported"
>;
function WidgetLeaf({ node }: { node: Leaf }) {
  switch (node.type) {
    case "progress":
      return <ProgressNode node={node} />;
    case "steps":
      return <StepsNode node={node} />;
    case "alert":
      return <AlertNode node={node} />;
    case "image":
      return <ImageNode node={node} />;
    case "gallery":
      return <GalleryNode node={node} />;
    case "button":
      return <ButtonNode node={node} />;
    case "choice":
      return <ChoiceNode node={node} />;
    case "unsupported":
      return node.fallback ? (
        <Text role="caption" tone="muted" as="div" sx={proseSx}>
          <Markdown text={node.fallback} />
        </Text>
      ) : (
        <Box data-widget-unsupported={node.original}>
          <Text
            role="caption"
            tone="muted"
          >{`Unsupported widget component: ${node.original}`}</Text>
        </Box>
      );
  }
}

export function WidgetNode({
  node,
  children,
}: {
  node: ParsedNode;
  children?: React.ReactNode;
}): React.JSX.Element | null {
  switch (node.type) {
    case "stack":
      return <StackNode node={node}>{children}</StackNode>;
    case "card":
      return <Card node={node}>{children}</Card>;
    case "section":
      return <SectionNode node={node}>{children}</SectionNode>;
    case "divider":
      return <Box sx={{ borderTop: UI_BORDER.subtle }} />;
    case "text":
      return <TextNode node={node} />;
    case "kv":
      return <KvNode node={node} />;
    case "list":
      return <ListNode node={node} />;
    case "table":
      return <WidgetTable node={node} />;
    case "link":
      return <LinkNode node={node} />;
    case "file":
      return <FileNode node={node} />;
    case "status":
      return (
        <Box>
          <WidgetStatus label={node.label} tone={node.tone} />
        </Box>
      );
    default:
      return <WidgetLeaf node={node} />;
  }
}
