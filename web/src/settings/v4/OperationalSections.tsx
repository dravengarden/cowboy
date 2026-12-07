import {
  AutoAwesomeOutlined,
  BuildOutlined,
  ComputerOutlined,
  DataUsageOutlined,
  DescriptionOutlined,
  MonitorHeartOutlined,
  NotificationsOutlined,
  RateReviewOutlined,
  ScienceOutlined,
  SmartToyOutlined,
  StorageOutlined,
  TerminalOutlined,
} from "@mui/icons-material";
import { Stack } from "@mui/material";
import { Action, Notice, Text } from "../../ui/primitives";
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
import { SettingsCard, SettingsGroup } from "./SettingsCard";
import { Section8Account } from "./Section8Account";

export function Notifications() {
  return (
    <SettingsGroup title="Delivery & alerts" shortcuts="a">
      <SettingsCard
        title="Notification preferences"
        shortcut="A"
        description="System permission, categories, sound and vibration"
        icon={<NotificationsOutlined />}
        initiallyOpen
      >
        <NotificationSettingsContent embedded />
      </SettingsCard>
    </SettingsGroup>
  );
}
export function AgentsSkills() {
  return (
    <SettingsGroup title="Agent capabilities" shortcuts="atr">
      <SettingsCard
        title="Skills directory and configuration"
        shortcut="A"
        description="Installed Cowboy skills and their configuration"
        icon={<AutoAwesomeOutlined />}
        initiallyOpen
      >
        <CowboyIntegrationSettings />
      </SettingsCard>
      <SettingsCard
        title="Agent tools, context rollover and superagent"
        shortcut="T"
        description="Call defaults, memory and coordination"
        icon={<SmartToyOutlined />}
      >
        <AgentToolsSettings />
      </SettingsCard>
      <SettingsCard
        title="Review routing"
        shortcut="R"
        description="Automatic reviewer by Provider and risk tier"
        icon={<RateReviewOutlined />}
      >
        <ReviewRoutingTable />
      </SettingsCard>
    </SettingsGroup>
  );
}
export function MachinesPlacement() {
  return (
    <SettingsGroup title="Connected Machines" shortcuts="a">
      <SettingsCard
        title="Machine inventory, projects and rollout"
        shortcut="A"
        description="Placement, runtime components and updates"
        icon={<ComputerOutlined />}
        initiallyOpen
      >
        <MachinesContent />
      </SettingsCard>
    </SettingsGroup>
  );
}
function UsageCards() {
  const { accounts, usage, issues, retryReads } = useInfoContentController();
  return (
    <Stack spacing={1}>
      {issues.map(({ key, failure }) => (
        <Notice key={key} tone="warning">
          {failure.message} <Action onClick={() => void retryReads()}>Retry</Action>
        </Notice>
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
    <SettingsGroup title="Usage & history" shortcuts="ao">
      <SettingsCard
        title="Provider usage and cache metrics"
        shortcut="A"
        description="Live usage, quota windows, credits and cache"
        icon={<DataUsageOutlined />}
        initiallyOpen={!logs}
      >
        <UsageCards />
      </SettingsCard>
      <SettingsCard
        title="Usage logs"
        shortcut="O"
        description="Historical usage records"
        icon={<DescriptionOutlined />}
        initiallyOpen={logs}
      >
        <UsageLogs />
      </SettingsCard>
    </SettingsGroup>
  );
}
export function AccountDiagnostics({ experiments }: { experiments: boolean }) {
  return (
    <Stack spacing={1}>
      <Section8Account />
      <SettingsGroup title="Diagnostics & maintenance" shortcuts="eamtc">
        <SettingsCard
          title="Experiments"
          shortcut="E"
          description="Experiment status and details"
          icon={<ScienceOutlined />}
          initiallyOpen={experiments}
        >
          <ExperimentsPanel />
        </SettingsCard>
        <SettingsCard
          title="Runtime metrics and About"
          shortcut="A"
          description="Service and client storage, synchronization"
          icon={<StorageOutlined />}
        >
          <ServiceStorageInfoSection />
          <ClientStorageInfoSection />
          <ProductSyncDataNotice />
          <Text role="caption">cowboy · Provider-driven multi-agent workspace</Text>
        </SettingsCard>
        <SettingsCard
          title="Session maintenance"
          shortcut="M"
          description="Inspect and maintain session data"
          icon={<BuildOutlined />}
        >
          <SessionMaintenancePanel />
        </SettingsCard>
        <SettingsCard
          title="Telemetry binding"
          shortcut="T"
          description="Client diagnostics and telemetry connection"
          icon={<MonitorHeartOutlined />}
        >
          <TelemetryBindingPanel desktop />
        </SettingsCard>
        <SettingsCard
          title="Code buffers"
          shortcut="C"
          description="Cleanup, synchronization and navigation"
          icon={<TerminalOutlined />}
        >
          <CodeBufferCleanupPanel />
          <CodeBufferSynchronizationPanel />
          <CodeBufferNavigationPanel />
        </SettingsCard>
      </SettingsGroup>
    </Stack>
  );
}
