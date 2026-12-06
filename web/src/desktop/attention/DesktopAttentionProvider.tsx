import { Box } from "@mui/material";
import type { ReactNode } from "react";
import { DesktopAttentionContext } from "./attentionContext";
import {
  type DesktopAttentionOptions,
  useDesktopAttentionController,
} from "./useDesktopAttentionController";

/** Mount once for the entire Desktop work stage, including its top banner
 * and status line. Keep this host mounted across tab and layout changes. */
export function DesktopAttentionProvider({
  children,
  ...options
}: DesktopAttentionOptions & { children: ReactNode }) {
  const controller = useDesktopAttentionController(options);
  return (
    <DesktopAttentionContext.Provider value={controller}>
      <Box
        data-desktop-v4-attention-host=""
        sx={{
          display: "contents",
          // Compatibility while Wave 3 is migrating the still-shared reader
          // and Prompt. Their legacy delegated rows are not a second actionable
          // presentation under a stage that now owns all waiting sessions.
          "& [data-delegated-inputs-strip='desktop'], & [data-delegation-wait] [data-delegated-inputs]":
            { display: "none" },
        }}
      >
        {children}
      </Box>
    </DesktopAttentionContext.Provider>
  );
}
