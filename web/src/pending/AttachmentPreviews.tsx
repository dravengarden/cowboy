import { Close, InsertDriveFileOutlined } from "@mui/icons-material";
import { Box, IconButton, Stack, Typography } from "@mui/material";
import { useState } from "react";
import type { Attachment } from "../attachments";
import { ProtectedImage } from "../ProtectedImage";
import { openLightbox } from "../ResourceLightbox";
import { glyphSize } from "../surface/desktopSize";

/** Staged-attachment strip shown above the editor. Image attachments render as
 * capped thumbnails; other files as a labelled chip with remove button. */
export function AttachmentPreviews({
  attachments,
  onRemove,
  onOpen,
}: {
  attachments: Attachment[];
  onRemove: (id: string) => void;
  onOpen?: (attachments: Attachment[], index: number) => void;
}): React.JSX.Element {
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());
  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{
        mb: 1,
        pb: 0.5,
        overflowX: "auto",
        scrollbarWidth: "thin",
        "&::-webkit-scrollbar": { height: 6 },
      }}
    >
      {attachments.map((a, i) => (
        <Box
          key={a.id}
          onClick={(): void => (onOpen ?? openLightbox)(attachments, i)}
          sx={{ position: "relative", flexShrink: 0, cursor: "pointer" }}
        >
          {a.isImage && a.previewUrl && !failedIds.has(a.id) ? (
            <Box
              component={ProtectedImage}
              src={a.previewUrl}
              alt={a.name}
              onError={(): void =>
                setFailedIds((prev) => new Set(prev).add(a.id))
              }
              sx={{
                width: 56,
                height: 56,
                objectFit: "cover",
                borderRadius: 1,
                border: 1,
                borderColor: "divider",
                display: "block",
              }}
            />
          ) : (
            <Stack
              direction="row"
              spacing={0.75}
              alignItems="center"
              sx={{
                height: 56,
                maxWidth: 180,
                px: 1,
                borderRadius: 1,
                border: 1,
                borderColor: "divider",
                bgcolor: "action.hover",
              }}
            >
              <InsertDriveFileOutlined
                fontSize="small"
                sx={{ color: "text.secondary", flexShrink: 0 }}
              />
              <Typography variant="caption" noWrap sx={{ minWidth: 0 }}>
                {a.name}
              </Typography>
            </Stack>
          )}
          <IconButton
            aria-label={`remove ${a.name}`}
            size="small"
            onClick={(e): void => {
              e.stopPropagation();
              onRemove(a.id);
            }}
            sx={{
              position: "absolute",
              top: 3,
              right: 3,
              width: 20,
              height: 20,
              color: "var(--cb-status-neutral-onSolid)",
              bgcolor: "var(--cb-status-neutral-solid)",
              "&:hover": { bgcolor: "var(--cb-accent-solid)", color: "var(--cb-accent-onSolid)" },
            }}
          >
            <Close sx={{ fontSize: glyphSize(13) }} />
          </IconButton>
        </Box>
      ))}
    </Stack>
  );
}
