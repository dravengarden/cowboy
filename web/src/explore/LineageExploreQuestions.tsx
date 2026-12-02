import {
  Box,
  Button,
  ButtonBase,
  Collapse,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import CallSplitOutlined from "@mui/icons-material/CallSplitOutlined";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ExpandMore from "@mui/icons-material/ExpandMore";
import { useMemo } from "react";
import type { LineageHop } from "../ancestorHistory";
import { derive } from "../derive";
import { ReadOnlyAncestorItemView } from "../ReadOnlyAncestorItemView";
import { glyphSize } from "../surface/desktopSize";
import {
  type HopPagesState,
  type QuestionSummary,
  type SelectedAncestorPage,
  useLineageExploreQuestionsController,
} from "./useLineageExploreQuestionsController";

function LineageExploreHopSection({
  hop,
  state,
  expanded,
  onToggle,
  onLoadEarlier,
  onOpenPage,
}: {
  hop: LineageHop;
  state: HopPagesState;
  expanded: boolean;
  onToggle: () => void;
  onLoadEarlier: () => void;
  onOpenPage: (page: QuestionSummary) => void;
}): React.JSX.Element {
  return (
    <Box data-lineage-explore-hop={hop.session_id}>
      <ButtonBase
        onClick={onToggle}
        sx={{
          width: "100%",
          minHeight: 36,
          px: 1,
          borderRadius: 1.5,
          justifyContent: "space-between",
          color: "text.secondary",
          "&:hover": { bgcolor: "action.hover" },
        }}
      >
        <Stack direction="row" spacing={0.75} alignItems="center" sx={{ minWidth: 0 }}>
          <CallSplitOutlined
            sx={{ fontSize: glyphSize(15), color: "primary.main", flexShrink: 0 }}
          />
          <Typography variant="caption" noWrap sx={{ fontWeight: 600 }}>
            Earlier from {hop.title || hop.session_id} ({state.pages.length}
            {state.nextBeforeSeq !== null ? "+" : ""})
          </Typography>
        </Stack>
        <ExpandMore
          sx={{ fontSize: glyphSize(16), transform: expanded ? "rotate(180deg)" : undefined }}
        />
      </ButtonBase>
      <Collapse in={expanded}>
        <Stack spacing={0.25} sx={{ pt: 0.5 }}>
          {state.nextBeforeSeq !== null && (
            <Button
              size="small"
              variant="text"
              disabled={state.loading}
              onClick={onLoadEarlier}
              sx={{ alignSelf: "flex-start", textTransform: "none", fontSize: "0.72rem", px: 1 }}
            >
              {state.loading ? "Loading earlier questions…" : "Load earlier questions"}
            </Button>
          )}
          {state.pages.map((page) => (
            <ButtonBase
              key={`${hop.session_id}:${page.id}`}
              onClick={(): void => onOpenPage(page)}
              sx={{
                width: "100%",
                minHeight: 34,
                px: 1.25,
                py: 0.4,
                borderRadius: 1.25,
                justifyContent: "flex-start",
                textAlign: "left",
                "&:hover": { bgcolor: "action.hover" },
              }}
            >
              <Typography variant="caption" color="text.secondary" sx={{ mr: 0.75, flexShrink: 0 }}>
                #{page.ordinal}
              </Typography>
              <Typography variant="body2" noWrap sx={{ fontSize: "0.8rem" }}>
                {page.title}
              </Typography>
            </ButtonBase>
          ))}
        </Stack>
      </Collapse>
    </Box>
  );
}

function LineageExplorePageDialog({
  selected,
  desktop,
  onLoadMore,
  onClose,
}: {
  selected: SelectedAncestorPage;
  desktop: boolean;
  onLoadMore: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const items = useMemo(
    () => derive(selected.events).filter((item) => item.kind !== "forked"),
    [selected.events],
  );
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle
        sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", py: 1.25 }}
      >
        <Typography variant="subtitle2" noWrap sx={{ fontWeight: 600 }}>
          {selected.title}
        </Typography>
        <IconButton size="small" aria-label="Close" onClick={onClose}>
          <CloseRounded fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1}>
          {items.map((item) => (
            <ReadOnlyAncestorItemView
              key={item.key}
              item={item}
              originSessionId={selected.hop.session_id}
              provider={selected.hop.provider}
              desktop={desktop}
              selectedToolKey={null}
              onOpenTool={(): void => {}}
            />
          ))}
          {selected.nextAfterSeq !== null && (
            <Button
              size="small"
              variant="text"
              disabled={selected.loadingMore}
              onClick={onLoadMore}
              sx={{ alignSelf: "flex-start", textTransform: "none" }}
            >
              {selected.loadingMore ? "Loading more of this page…" : "Load rest of this page"}
            </Button>
          )}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}

/** Shows inherited ancestor Explore question pages across ALL reachable lineage
 *  hops strictly `< edge.before_seq`, with per-hop pagination. */
export function LineageExploreQuestions({
  sessionId,
  desktop,
  defaultExpanded = false,
}: {
  sessionId: string;
  desktop: boolean;
  defaultExpanded?: boolean;
}): React.JSX.Element | null {
  const {
    populatedHops,
    byHop,
    expandedByHop,
    setExpandedByHop,
    selected,
    setSelected,
    loadEarlierForHop,
    openPage,
    loadMoreSelected,
  } = useLineageExploreQuestionsController(sessionId);
  if (populatedHops.length === 0) return null;

  return (
    <Box
      data-lineage-explore-questions
      sx={{ mb: 1, borderBottom: 1, borderColor: "divider", pb: 0.75 }}
    >
      <Stack spacing={0.5}>
        {populatedHops.map((hop, idx) => {
          const expanded = expandedByHop[hop.session_id] ?? (defaultExpanded && idx === 0);
          return (
            <LineageExploreHopSection
              key={`${hop.session_id}:${hop.edge_version}`}
              hop={hop}
              state={byHop[hop.session_id]!}
              expanded={expanded}
              onToggle={(): void =>
                setExpandedByHop((prev) => ({ ...prev, [hop.session_id]: !expanded }))
              }
              onLoadEarlier={(): void => loadEarlierForHop(hop)}
              onOpenPage={(page): void => openPage(hop, page)}
            />
          );
        })}
      </Stack>
      {selected && (
        <LineageExplorePageDialog
          selected={selected}
          desktop={desktop}
          onLoadMore={loadMoreSelected}
          onClose={(): void => setSelected(null)}
        />
      )}
    </Box>
  );
}
