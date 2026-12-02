import type { ProductMe } from "./authApi";
import { ProductPasskeysView } from "./ProductPasskeysView";
import { useProductPasskeysController } from "./useProductPasskeysController";

export { SessionPolicySummary } from "./SessionPolicySummary";

export function ProductPasskeysPanel({
  onMe,
}: {
  onMe?: (me: ProductMe) => void;
}): React.JSX.Element {
  const controller = useProductPasskeysController(onMe);
  return (
    <ProductPasskeysView
      me={controller.me}
      policy={controller.policy}
      sessionPolicy={controller.sessionPolicy}
      passkeys={controller.passkeys}
      listState={controller.listState}
      loadError={controller.loadError}
      nickname={controller.nickname}
      onNicknameChange={controller.setNickname}
      showAddAnother={controller.showAddAnother}
      onShowAddAnother={() => controller.setShowAddAnother(true)}
      enabled={controller.enabled}
      reauthAfterMs={controller.reauthAfterMs}
      error={controller.error}
      notice={controller.notice}
      busy={controller.busy}
      refreshEnabled={controller.refreshEnabled}
      refreshIntervals={controller.refreshIntervals}
      canCreate={controller.canCreate}
      passkeyStatusLabel={controller.passkeyStatusLabel}
      passkeyDescription={controller.passkeyDescription}
      onReload={controller.reload}
      onAdd={controller.add}
      onRevoke={controller.revoke}
      onToggle={controller.toggle}
      onChangeInterval={controller.changeInterval}
      onVerifyCurrentSession={controller.verifyCurrentSession}
    />
  );
}
