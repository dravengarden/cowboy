import {
  useDesktopPriorSendController,
  useDesktopPriorSendDecision,
} from "./shell/useDesktopPriorSendController";
import type { PriorSendDecision } from "../priorSendDecision";
import type { ComponentProps, ReactNode } from "react";
import {
  DesktopAccountRecoveryStrip,
  DesktopUpdateBanner,
  DesktopPriorSendModal,
  DesktopUncertainEffectModal,
  DesktopHoldUnconfirmedNotice,
  DesktopReadOnlySystemSession,
  DesktopEmptyWorkspaceStage,
} from "./shell/ResilienceSurfaces";
export * from "./shell/ResilienceSurfaces";

/** Mount in the Desktop work-stage rail; Mobile and auth retain their own hosts. */
export interface DesktopShellResilienceHostProps {
  update?: ComponentProps<typeof DesktopUpdateBanner>;
  account?: ComponentProps<typeof DesktopAccountRecoveryStrip>;
  priorSend?: ComponentProps<typeof DesktopPriorSendModal>;
  uncertain?: ComponentProps<typeof DesktopUncertainEffectModal>;
  hold?: ComponentProps<typeof DesktopHoldUnconfirmedNotice>;
  readOnly?: boolean;
  empty?: ComponentProps<typeof DesktopEmptyWorkspaceStage>;
  sessionGuardTrigger?: ReactNode;
}
export function DesktopShellResilienceHost(props: DesktopShellResilienceHostProps) {
  return (
    <>
      {props.sessionGuardTrigger}
      {props.update && <DesktopUpdateBanner {...props.update} />}
      {props.account && <DesktopAccountRecoveryStrip {...props.account} />}
      {props.readOnly && <DesktopReadOnlySystemSession />}
      {props.hold && <DesktopHoldUnconfirmedNotice {...props.hold} />}
      {props.empty && <DesktopEmptyWorkspaceStage {...props.empty} />}
      {props.priorSend && <DesktopPriorSendModal {...props.priorSend} />}
      {props.uncertain && <DesktopUncertainEffectModal {...props.uncertain} />}
    </>
  );
}

/** Desktop-only replacement for the legacy shared PriorSendDecisionSheet. */
export function DesktopPriorSendDecisionHost() {
  const request = useDesktopPriorSendController();
  return request ? <PriorSendDecisionView key={request.id} request={request} /> : null;
}
function PriorSendDecisionView({ request }: { request: PriorSendDecision }) {
  const props = useDesktopPriorSendDecision(request);
  return props ? <DesktopPriorSendModal {...props} /> : null;
}
