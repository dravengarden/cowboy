import { Box, Modal } from "@mui/material";
import type { ReactNode, RefObject } from "react";
import { KeyScope, ModalLayer } from "../ui";
import { handleDesktopModalKey } from "./commands/modalNavigation";
import { topmostDialog } from "./commands/modalGuard";

/** MUI supplies the viewport portal and focus containment/restoration; the
 *  design-system ModalLayer owns centering, material and exclusive input. */
export function DesktopDecisionModalHost({
  children,
  nodeRef,
  onDismiss,
  closeOnEscape = false,
  navigateControls = false,
}: {
  children: ReactNode;
  nodeRef?: RefObject<HTMLDivElement | null> | undefined;
  onDismiss: () => void;
  closeOnEscape?: boolean | undefined;
  /** Simple decision forms reuse the ordinary modal rows and Vim motions.
   * Prompt interruption modals keep their own chord-only grammar. */
  navigateControls?: boolean | undefined;
}): React.JSX.Element {
  return (
    <Modal open hideBackdrop disableEscapeKeyDown>
      <Box
        ref={nodeRef}
        tabIndex={-1}
        onKeyDown={
          navigateControls
            ? (event) => {
                const modal = topmostDialog();
                if (
                  !event.defaultPrevented &&
                  modal &&
                  event.currentTarget.contains(modal) &&
                  handleDesktopModalKey(event.nativeEvent, modal)
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                }
              }
            : undefined
        }
        sx={{ position: "relative", height: "100%", outline: "none" }}
      >
        <KeyScope focused>
          <ModalLayer onDismiss={onDismiss} closeOnEscape={closeOnEscape}>
            {children}
          </ModalLayer>
        </KeyScope>
      </Box>
    </Modal>
  );
}
