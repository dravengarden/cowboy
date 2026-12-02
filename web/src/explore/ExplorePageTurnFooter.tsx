import { ChevronLeft, ChevronRight } from "@mui/icons-material";
import { Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { desktopEmbeddedControlSx } from "../desktop/DesktopEmbeddedControl";
import { HintTooltip } from "../HintTooltip";
import { Kbd } from "../Kbd";
import { desktopSize } from "../surface/desktopSize";

function PageTurnDirectionLabel({
  direction,
  question,
  loading,
  unavailable,
  desktop,
}: {
  direction: "previous" | "next";
  question: string | null;
  loading: boolean;
  unavailable: boolean;
  desktop: boolean;
}): React.JSX.Element {
  const previous = direction === "previous";
  return (
    <Stack
      direction="row"
      spacing={0.75}
      alignItems="center"
      sx={{ minWidth: 0, width: "100%", position: "relative" }}
    >
      {previous &&
        (loading ? (
          <CircularProgress size={desktopSize(16)} sx={{ flexShrink: 0 }} />
        ) : (
          <ChevronLeft sx={{ flexShrink: 0 }} />
        ))}
      <Box
        sx={{
          minWidth: 0,
          flex: 1,
          textAlign: previous ? "left" : "right",
          ...(desktop && (previous ? { pr: 4 } : { pl: 4 })),
        }}
      >
        <Typography
          component="span"
          variant="caption"
          sx={{ display: "block", fontWeight: 700, lineHeight: 1.2 }}
        >
          {previous ? "Previous" : "Next"}
        </Typography>
        <HintTooltip title={question ?? "Untitled page"}>
          <Typography
            component="span"
            variant="caption"
            color="text.secondary"
            sx={{
              display: "-webkit-box",
              overflow: "hidden",
              overflowWrap: "anywhere",
              WebkitBoxOrient: "vertical",
              WebkitLineClamp: desktop ? 1 : 2,
              lineHeight: 1.25,
            }}
          >
            {question ?? "Untitled page"}
          </Typography>
        </HintTooltip>
      </Box>
      {desktop && (
        <Box
          sx={{
            position: "absolute",
            top: 0,
            ...(previous ? { right: 0 } : { left: 0 }),
            display: "inline-flex",
            alignItems: "center",
            pointerEvents: "none",
            "& kbd": { ml: "0 !important" },
          }}
        >
          <Kbd
            keys={previous ? "[" : "]"}
            variant="global"
            availability={unavailable ? "inactive" : "available"}
          />
        </Box>
      )}
      {!previous &&
        (loading ? (
          <CircularProgress size={desktopSize(16)} sx={{ flexShrink: 0 }} />
        ) : (
          <ChevronRight sx={{ flexShrink: 0 }} />
        ))}
    </Stack>
  );
}

export interface PageTurnFooterProps {
  currentOrdinal: number;
  total: number;
  previousDisabled: boolean;
  nextDisabled: boolean;
  previousQuestion: string | null;
  nextQuestion: string | null;
  loadingPrevious: boolean;
  loadingNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  desktop: boolean;
}

/** Pure presentational page-turn navigation footer for Explore Page View. */
export function PageTurnFooter({
  currentOrdinal,
  total,
  previousDisabled,
  nextDisabled,
  previousQuestion,
  nextQuestion,
  loadingPrevious,
  loadingNext,
  onPrevious,
  onNext,
  desktop,
}: PageTurnFooterProps): React.JSX.Element | null {
  if (previousDisabled && nextDisabled) return null;
  const actionSx = desktop
    ? {
        ...desktopEmbeddedControlSx(),
        minHeight: desktopSize(52),
        px: 1.25,
        textTransform: "none",
      }
    : {
        minHeight: 64,
        px: 1.25,
        border: 1,
        borderColor: "divider",
        borderRadius: 1,
        bgcolor: "transparent",
        textTransform: "none",
        "&:active": { bgcolor: "action.selected" },
      };
  const unavailable = loadingPrevious || loadingNext;
  return (
    <Box
      component="nav"
      aria-label="Page footer navigation"
      data-page-turn-footer
      sx={{
        mt: 2.5,
        mb: desktop ? 0.5 : 1.5,
        pt: 1.5,
        borderTop: 1,
        borderColor: "divider",
        display: "grid",
        gridTemplateColumns: desktop
          ? "minmax(0, 1fr) auto minmax(0, 1fr)"
          : "repeat(2, minmax(0, 1fr))",
        alignItems: "center",
        gap: 1,
      }}
    >
      {previousDisabled ? (
        <Box aria-hidden />
      ) : (
        <Button
          aria-label={`Previous page: ${previousQuestion ?? "Untitled page"}`}
          disabled={unavailable}
          onClick={onPrevious}
          sx={{ ...actionSx, justifySelf: "stretch", minWidth: 0, width: "100%" }}
        >
          <PageTurnDirectionLabel
            direction="previous"
            question={previousQuestion}
            loading={loadingPrevious}
            unavailable={unavailable}
            desktop={desktop}
          />
        </Button>
      )}
      {desktop && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
        >
          {currentOrdinal} / {total}
        </Typography>
      )}
      {nextDisabled ? (
        <Box aria-hidden />
      ) : (
        <Button
          aria-label={`Next page: ${nextQuestion ?? "Untitled page"}`}
          disabled={unavailable}
          onClick={onNext}
          sx={{ ...actionSx, justifySelf: "stretch", minWidth: 0, width: "100%" }}
        >
          <PageTurnDirectionLabel
            direction="next"
            question={nextQuestion}
            loading={loadingNext}
            unavailable={unavailable}
            desktop={desktop}
          />
        </Button>
      )}
    </Box>
  );
}
