import FingerprintRounded from "@mui/icons-material/FingerprintRounded";
import { Alert, Button, CircularProgress } from "@mui/material";
import { desktopSize, glyphSize } from "../surface/desktopSize";
import type { ProductMe } from "./authApi";
import { useCardeaPasskeyController } from "./useCardeaPasskeyController";

export function CardeaShieldIcon(): React.JSX.Element {
  return (
    <svg width={glyphSize(18)} height={glyphSize(18)} viewBox="0 0 512 512" aria-hidden="true">
      <path
        d="M256 72 C202 120, 146 136, 98 136 L98 272 C98 378, 174 440, 256 472 C338 440, 414 378, 414 272 L414 136 C366 136, 310 120, 256 72 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="36"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M256 154 L277 219 L325 182 L296 231 L362 252 L296 273 L325 322 L277 285 L256 350 L235 285 L187 322 L216 273 L150 252 L216 231 L187 182 L235 219 Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function CardeaPasskeyAction({
  providerId,
  startUrl,
  disabled,
  actionSx,
  onBusy,
  onAuthed,
  onVisibleChange,
}: {
  providerId: string;
  startUrl: string;
  disabled: boolean;
  actionSx: Record<string, unknown>;
  onBusy?: ((busy: boolean) => void) | undefined;
  onAuthed: (me: ProductMe) => void;
  onVisibleChange: (visible: boolean) => void;
}): React.JSX.Element | null {
  const { state, visible, warning, handleSignIn } = useCardeaPasskeyController({
    providerId,
    startUrl,
    disabled,
    onBusy,
    onAuthed,
    onVisibleChange,
  });

  if (!visible) return null;
  return (
    <>
      <Button
        type="button"
        variant="contained"
        size="large"
        fullWidth
        disableElevation
        disabled={disabled || state === "busy"}
        onClick={() => void handleSignIn()}
        startIcon={
          state === "busy" ? (
            <CircularProgress size={desktopSize(18)} color="inherit" />
          ) : (
            <FingerprintRounded />
          )
        }
        sx={actionSx}
      >
        {state === "busy" ? "Verifying with Face ID…" : "Sign in with Face ID / Passkey"}
      </Button>
      {warning && (
        <Alert severity="warning" role="alert">
          {warning}
        </Alert>
      )}
    </>
  );
}
