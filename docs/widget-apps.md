---
description: Retired executable-widget design route; current JSON widget and compatibility pointers.
---

# Widget apps: agent-written TSX in a bounded interpreter, MCP Apps later

**Retired design.** Executable widget apps are no longer a product capability. Use [JSON-only widget rendering](widgets.md#json-only-widget-rendering) and the [widget rendering Living Spec](../specs/ui/web/widget-rendering.md) for current behavior. Former frame, signed-view and receipt sections below are compatibility and history pointers only, not an admission or rollout matrix.

[Archived original at 68fa6edae](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md).

## 0. Implementation status

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority), [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#0-implementation-status).

## 1. Goals and non-goals

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#1-goals-and-non-goals).

## 2. What the community does (2026-11)

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#2-what-the-community-does-2026-11) (not current product policy).

## 3. Architecture (phase A)

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#3-architecture-phase-a).

## 4. Isolation details

Current compatibility/defensive boundary: [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission), [req-n9s002](../specs/domains/native-client.md#req-n9s002-scoped-native-ipc-and-desktop-links). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#4-isolation-details).

### 4.1 Frame and boot

Current compatibility/defensive boundary: [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission), [req-n9s002](../specs/domains/native-client.md#req-n9s002-scoped-native-ipc-and-desktop-links). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#41-frame-and-boot).

### 4.2 Handshake and channel

Current compatibility/defensive boundary: [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#42-handshake-and-channel).

### 4.3 Egress table

Current compatibility/defensive boundary: [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#43-egress-table).

## 5. Runtime

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#5-runtime).

### 5.1 Execution budgets

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#51-execution-budgets).

### 5.2 Rendering protocol

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-ytv13c](../specs/ui/web/widget-rendering.md#req-ytv13c-shared-widgetrequest-kit-has-one-dense-presentation-vocabulary). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#52-rendering-protocol).

### 5.3 Identity and updates

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#53-identity-and-updates).

## 6. Components and their budgets

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-ytv13c](../specs/ui/web/widget-rendering.md#req-ytv13c-shared-widgetrequest-kit-has-one-dense-presentation-vocabulary). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#6-components-and-their-budgets).

## 7. Bridge and consent

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority), [req-n9s002](../specs/domains/native-client.md#req-n9s002-scoped-native-ipc-and-desktop-links). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#7-bridge-and-consent).

## 8. Contract and Controller

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#8-contract-and-controller).

## 9. Acceptance and release gates

Current compatibility/defensive boundary: [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission), [req-n9s002](../specs/domains/native-client.md#req-n9s002-scoped-native-ipc-and-desktop-links), [req-n9s003](../specs/domains/native-client.md#req-n9s003-native-bridge-acceptance-boundary). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#9-acceptance-and-release-gates).

## 10. Phases

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#10-phases) (not current product policy).

## 11. Decisions (owner delegated, 2026-11-09)

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#11-decisions-owner-delegated-2026-11-09) (not current product policy).

## 12. Review record

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps.md#12-review-record) (not current product policy).
