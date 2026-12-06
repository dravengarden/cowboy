import { Alert, Button, Stack, Typography } from "@mui/material";
import { AgentToolsSettings } from "../../AgentToolsPanel";
import { NotificationSettingsContent } from "../../NotificationSettings";
import { CowboyIntegrationSettings } from "../../integration/CowboyIntegrationSettings";
import { MachinesContent } from "../SettingsMachinesPanel";
import { UsageInfoSection } from "../../InfoSheet";
import { useInfoContentController } from "../../usage/useInfoSheetController";
import { UsageLogs } from "../../UsageLogs";
import { ExperimentsPanel } from "../../ExperimentsPanel";
import { SessionMaintenancePanel } from "../../SessionMaintenancePanel";
import { TelemetryBindingPanel } from "../../TelemetryBindingPanel";
import { CodeBufferCleanupPanel } from "../../CodeBufferCleanupPanel";
import { CodeBufferNavigationPanel } from "../../CodeBufferNavigationPanel";
import { CodeBufferSynchronizationPanel } from "../../CodeBufferSynchronizationPanel";
import { ClientStorageInfoSection, ServiceStorageInfoSection } from "../../InfoRuntimeMetrics";
import { ProductSyncDataNotice } from "../../ProductSyncDataNotice";
import { ReviewRoutingTable } from "./ReviewRoutingTable";
import { SettingsCard } from "./SettingsCard";
import { Section8Account } from "./Section8Account";

export function Notifications() {
  return (
    <SettingsCard title="Notification preferences" shortcut="A" initiallyOpen>
      <NotificationSettingsContent embedded />
    </SettingsCard>
  );
}
export function AgentsSkills() {
  return (
    <Stack spacing={1}>
      <SettingsCard title="Skills directory and configuration" shortcut="A" initiallyOpen>
        <CowboyIntegrationSettings />
      </SettingsCard>
      <SettingsCard title="Agent tools, context rollover and superagent" shortcut="T">
        <AgentToolsSettings />
      </SettingsCard>
      <SettingsCard title="Review routing" shortcut="R">
        <ReviewRoutingTable />
      </SettingsCard>
    </Stack>
  );
}
export function MachinesPlacement() {
  return (
    <SettingsCard title="Machine inventory, projects and rollout" shortcut="A" initiallyOpen>
      <MachinesContent />
    </SettingsCard>
  );
}
function UsageCards() {
  const { accounts, usage, issues, retryReads } = useInfoContentController();
  return (
    <Stack spacing={1}>
      {issues.map(({ key, failure }) => (
        <Alert
          key={key}
          severity="warning"
          action={<Button onClick={() => void retryReads()}>Retry</Button>}
        >
          {failure.message}
        </Alert>
      ))}
      <UsageInfoSection
        accounts={accounts}
        usage={usage}
        order={["google", "antigravity", "gemini", "anthropic", "claude", "openai", "codex"]}
        layoutAction={null}
      />
    </Stack>
  );
}
export function UsageQuotas({ logs }: { logs: boolean }) {
  return (
    <Stack spacing={1}>
      <SettingsCard title="Provider usage and cache metrics" shortcut="A" initiallyOpen={!logs}>
        <UsageCards />
      </SettingsCard>
      <SettingsCard title="Usage logs" shortcut="L" initiallyOpen={logs}>
        <UsageLogs />
      </SettingsCard>
    </Stack>
  );
}
export function AccountDiagnostics({ experiments }: { experiments: boolean }) {
  return (
    <Stack spacing={1}>
      <Section8Account />
      <SettingsCard title="Experiments" shortcut="E" initiallyOpen={experiments}>
        <ExperimentsPanel />
      </SettingsCard>
      <SettingsCard title="Runtime metrics and About" shortcut="A">
        <ServiceStorageInfoSection />
        <ClientStorageInfoSection />
        <ProductSyncDataNotice />
        <Typography>cowboy · Provider-driven multi-agent workspace</Typography>
      </SettingsCard>
      <SettingsCard title="Session maintenance" shortcut="M">
        <SessionMaintenancePanel />
      </SettingsCard>
      <SettingsCard title="Telemetry binding" shortcut="T">
        <TelemetryBindingPanel desktop />
      </SettingsCard>
      <SettingsCard title="Code buffers" shortcut="C">
        <CodeBufferCleanupPanel />
        <CodeBufferSynchronizationPanel />
        <CodeBufferNavigationPanel />
      </SettingsCard>
    </Stack>
  );
}
