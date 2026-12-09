import { resolveProviderAuthenticationPresentation } from "@cowboy/provider-ui";
import { ArrowBackRounded } from "@mui/icons-material";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  CircularProgress,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { ProviderAuthenticationOwner } from "../providerAuthenticationOwner";
import { ProviderAuthenticationProgress } from "../ProviderAuthenticationProgress.tsx";
import { ProviderMark } from "../ProviderSurface";
import { ServiceSignInPage, type useServiceSignInBrowser } from "../ServiceSignInPage";
import { ConfirmSheet } from "../Sheet";
import { desktopSize } from "../surface/desktopSize";
import type { useProviderAuthenticationDialog } from "../useProviderManagementDialogs";
import type { useReliableTouchTap } from "../useReliableTouchTap";
import { authenticationCopy } from "./providerManagementCopy";

type AuthenticationSnapshot = ReturnType<typeof useProviderAuthenticationDialog>["authentication"];
type AuthenticationFlow = NonNullable<NonNullable<AuthenticationSnapshot["value"]>["flow"]>;
type FlowEvent = AuthenticationFlow["events"][number];
type ChallengeEvent = Extract<FlowEvent, { event: "login_challenge" }>;
type LoginStateEvent = Extract<FlowEvent, { event: "login_state" }>;

interface ProviderAuthenticationDialogProps {
  authentication: AuthenticationSnapshot;
  owner: ProviderAuthenticationOwner | undefined;
  flow: AuthenticationFlow | null;
  loginInput: string;
  authenticationPendingMethod: string | null;
  authenticationError: string;
  authenticationClipboardNotice: string;
  challenge: ChallengeEvent | undefined;
  loginState: LoginStateEvent | undefined;
  loginSucceeded: boolean;
  loginPromoting: boolean;
  flowCopy: ReturnType<typeof authenticationCopy> | null;
  signInBrowser: ReturnType<typeof useServiceSignInBrowser>;
  authenticationPageTap: ReturnType<typeof useReliableTouchTap<HTMLButtonElement>>;
  authenticationSubmitTap: ReturnType<typeof useReliableTouchTap<HTMLButtonElement>>;
  onStartAuthentication: (method: string) => void;
  onReturnToMethods: () => void;
  onCancelAuthentication: () => void;
  onDismissAuthentication: () => void;
  copyAuthenticationCode: () => void;
  onOpenPage: () => void;
}

function ProviderAuthenticationChallenge({
  authentication,
  owner,
  flow,
  loginInput,
  authenticationClipboardNotice,
  challenge,
  flowCopy,
  signInBrowser,
  authenticationPageTap,
  authenticationSubmitTap,
  copyAuthenticationCode,
  onOpenPage,
}: Pick<
  ProviderAuthenticationDialogProps,
  | "authentication"
  | "owner"
  | "loginInput"
  | "authenticationClipboardNotice"
  | "flowCopy"
  | "signInBrowser"
  | "authenticationPageTap"
  | "authenticationSubmitTap"
  | "copyAuthenticationCode"
  | "onOpenPage"
> & {
  flow: AuthenticationFlow;
  challenge: ChallengeEvent;
}): React.JSX.Element {
  return (
    <Stack spacing={1}>
      <ServiceSignInPage
        browser={signInBrowser}
        flow={flow}
        challenge={challenge}
        busy={Boolean(authentication.busy)}
        externalAction={flowCopy?.externalAction}
        pageTap={authenticationPageTap}
        onCopyLink={() => owner?.copyCode("link")}
        onOpen={onOpenPage}
        notice={authenticationClipboardNotice}
      />
      {challenge.user_code ? (
        <Button variant="outlined" onClick={copyAuthenticationCode}>
          Copy {challenge.user_code}
        </Button>
      ) : null}
      {challenge.input_required ? (
        <Stack spacing={1}>
          <TextField
            label={challenge.input_label ?? "Authorization value"}
            type={challenge.secret_input ? "password" : "text"}
            value={loginInput}
            disabled={Boolean(authentication.busy)}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => owner?.setInput(event.target.value)}
          />
          <Button
            variant="contained"
            disabled={Boolean(authentication.busy) || !loginInput.trim()}
            {...authenticationSubmitTap}
            startIcon={
              authentication.busy === "submit" ? (
                <CircularProgress size={desktopSize(16)} color="inherit" />
              ) : undefined
            }
          >
            {authentication.busy === "submit" ? "Submitting…" : flowCopy?.submit}
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}

function ProviderAuthenticationStatusBanner({
  authentication,
  owner,
  authenticationError,
  loginState,
  loginSucceeded,
  loginPromoting,
  flowCopy,
}: Pick<
  ProviderAuthenticationDialogProps,
  | "authentication"
  | "owner"
  | "authenticationError"
  | "loginState"
  | "loginSucceeded"
  | "loginPromoting"
  | "flowCopy"
>): React.JSX.Element | null {
  if (loginSucceeded) {
    return (
      <Alert severity="success" aria-live="polite">
        <AlertTitle>{flowCopy?.completeTitle}</AlertTitle>
        {flowCopy?.completeDetail}
      </Alert>
    );
  }
  if (loginPromoting) {
    return (
      <Alert
        severity="info"
        icon={<CircularProgress size={desktopSize(20)} color="inherit" />}
        aria-live="polite"
      >
        <AlertTitle>{flowCopy?.promotingTitle}</AlertTitle>
        {flowCopy?.promotingDetail}
      </Alert>
    );
  }
  if (
    authentication.value?.submittedAt &&
    loginState?.event === "login_state" &&
    loginState.state === "pending"
  ) {
    return (
      <ProviderAuthenticationProgress
        key={authentication.value.submittedAt}
        failed={Boolean(authenticationError)}
        label="Code submitted. Waiting for the Provider…"
        onCheck={() => owner?.checkStatus()}
      />
    );
  }
  if (loginState?.event === "login_state") {
    return (
      <Alert
        severity={
          loginState.state === "error" || loginState.state === "unsupported" ? "error" : "info"
        }
      >
        {loginState.detail ?? loginState.state.replaceAll("_", " ")}
      </Alert>
    );
  }
  return null;
}

function ProviderAuthDialogTitle({
  flow,
  showFlowControls,
  busy,
  onReturnToMethods,
}: {
  flow: AuthenticationFlow | null;
  showFlowControls: boolean;
  busy: boolean;
  onReturnToMethods: () => void;
}): React.JSX.Element {
  return (
    <Box
      data-provider-auth-dialog-title
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        minWidth: 0,
        color: "text.primary",
      }}
    >
      {showFlowControls ? (
        <IconButton
          size="small"
          aria-label="Back to sign-in methods"
          disabled={busy}
          onClick={() => void onReturnToMethods()}
          sx={{ ml: -0.5 }}
        >
          <ArrowBackRounded fontSize="small" />
        </IconButton>
      ) : null}
      {flow ? <ProviderMark manifest={flow.provider.manifest} monochromeColor="inherit" /> : null}
      <Box component="span" sx={{ minWidth: 0 }}>
        {flow
          ? flow.sharedProviderNames.length > 1
            ? `Configure ${flow.credentialTitle}`
            : `${authenticationCopy(resolveProviderAuthenticationPresentation(flow.provider.manifest.authentication)).title} ${flow.provider.manifest.display.name}`
          : "Configure Provider"}
      </Box>
    </Box>
  );
}

export function ProviderAuthenticationDialog(
  props: ProviderAuthenticationDialogProps,
): React.JSX.Element {
  const {
    authentication,
    owner,
    flow,
    authenticationPendingMethod,
    authenticationError,
    challenge,
    loginSucceeded,
    loginPromoting,
    flowCopy,
    onStartAuthentication,
    onReturnToMethods,
    onCancelAuthentication,
    onDismissAuthentication,
  } = props;
  const showFlowControls = Boolean(flow?.requestId && !loginSucceeded && !loginPromoting);

  return (
    <ConfirmSheet
      open={flow !== null}
      onClose={onDismissAuthentication}
      wide
      title={
        <ProviderAuthDialogTitle
          flow={flow}
          showFlowControls={showFlowControls}
          busy={Boolean(authentication.busy)}
          onReturnToMethods={onReturnToMethods}
        />
      }
      actions={
        <>
          {showFlowControls ? (
            <Button
              color="inherit"
              disabled={Boolean(authentication.busy)}
              onClick={() => void onReturnToMethods()}
            >
              Back
            </Button>
          ) : null}
          {showFlowControls ? (
            <Button
              color="inherit"
              disabled={Boolean(authentication.busy)}
              onClick={() => void onCancelAuthentication()}
            >
              Cancel sign-in
            </Button>
          ) : null}
          <Button color="inherit" onClick={onDismissAuthentication}>
            {loginSucceeded ? "Done" : "Close"}
          </Button>
        </>
      }
    >
      {flow ? (
        <Stack spacing={1.5} sx={{ pt: 0.5 }}>
          <Alert severity="info">{flowCopy?.serviceDetail}</Alert>
          {authentication.busy || flow.requestId ? (
            <Typography variant="caption" color="text.secondary">
              Closing this window won’t cancel sign-in.
            </Typography>
          ) : null}
          {authenticationError ? <Alert severity="error">{authenticationError}</Alert> : null}
          {!flow.requestId ? (
            <Stack spacing={1}>
              <Typography variant="body2">{flowCopy?.chooseMethod}</Typography>
              {flow.provider.manifest.authentication.methods.map((method) => (
                <Button
                  key={method.id}
                  variant="contained"
                  disabled={Boolean(authentication.busy)}
                  startIcon={
                    authenticationPendingMethod === method.id ? (
                      <CircularProgress size={desktopSize(16)} color="inherit" />
                    ) : undefined
                  }
                  onClick={() => void onStartAuthentication(method.id)}
                >
                  {method.label}
                </Button>
              ))}
            </Stack>
          ) : null}
          {!loginSucceeded && !loginPromoting && challenge?.event === "login_challenge" ? (
            <ProviderAuthenticationChallenge
              authentication={authentication}
              owner={owner}
              flow={flow}
              loginInput={props.loginInput}
              authenticationClipboardNotice={props.authenticationClipboardNotice}
              challenge={challenge}
              flowCopy={flowCopy}
              signInBrowser={props.signInBrowser}
              authenticationPageTap={props.authenticationPageTap}
              authenticationSubmitTap={props.authenticationSubmitTap}
              copyAuthenticationCode={props.copyAuthenticationCode}
              onOpenPage={props.onOpenPage}
            />
          ) : flow.requestId && !loginSucceeded && !loginPromoting ? (
            <ProviderAuthenticationProgress
              key={flow.requestId}
              failed={Boolean(authenticationError)}
              label={flowCopy?.waiting ?? "Preparing sign-in…"}
              onCheck={() => owner?.checkStatus()}
            />
          ) : null}
          <ProviderAuthenticationStatusBanner
            authentication={authentication}
            owner={owner}
            authenticationError={authenticationError}
            loginState={props.loginState}
            loginSucceeded={loginSucceeded}
            loginPromoting={loginPromoting}
            flowCopy={flowCopy}
          />
        </Stack>
      ) : null}
    </ConfirmSheet>
  );
}
