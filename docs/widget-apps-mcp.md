---
description: Retired executable-widget design route; current JSON widget and compatibility pointers.
---

# Widget apps, phase C: MCP Apps from bound Plugin servers

**Retired design.** Executable widget apps are no longer a product capability. Use [JSON-only widget rendering](widgets.md#json-only-widget-rendering) and the [widget rendering Living Spec](../specs/ui/web/widget-rendering.md) for current behavior. Former frame, signed-view and receipt sections below are compatibility and history pointers only, not an admission or rollout matrix.

[Archived original at 68fa6edae](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md).

## 1. Scope

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#1-scope).

## 2. Authority model

Current compatibility/defensive boundary: [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority), [req-g1000a](../specs/domains/agent-api/skills-and-bindings.md#req-g1000a-user-mcp-binding-is-an-explicit-placement-bound-grant). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#2-authority-model).

## 3. Signed static views and tool visibility

Current compatibility/defensive boundary: [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority), [req-g1000a](../specs/domains/agent-api/skills-and-bindings.md#req-g1000a-user-mcp-binding-is-an-explicit-placement-bound-grant). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#3-signed-static-views-and-tool-visibility).

## 4. Assignment: the owner's grant

Current compatibility/defensive boundary: [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#4-assignment-the-owners-grant).

## 5. Serving a view

Current compatibility/defensive boundary: [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission), [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#5-serving-a-view).

## 6. Lease and revocation

Current compatibility/defensive boundary: [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority), [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#6-lease-and-revocation).

## 7. Bridge

Current compatibility/defensive boundary: [req-kmv9f2](../specs/ui/web/widget-rendering.md#req-kmv9f2-retained-signed-mcp-view-contracts-do-not-confer-executable-authority), [req-n9s002](../specs/domains/native-client.md#req-n9s002-scoped-native-ipc-and-desktop-links). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#7-bridge).

## 8. Transcript

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#8-transcript).

## 9. Compatibility profile and admission

Current compatibility/defensive boundary: [req-4083bv](../specs/ui/web/widget-rendering.md#req-4083bv-widget-documents-are-typed-json-never-executable-apps), [req-934h0v](../specs/ui/web/widget-rendering.md#req-934h0v-retained-frame-defenses-are-not-retired-app-admission), [req-n9s003](../specs/domains/native-client.md#req-n9s003-native-bridge-acceptance-boundary). [Historical design/evidence](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#9-compatibility-profile-and-admission).

### 9.1 Admission run (2026-11-17)

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#91-admission-run-2026-11-17) (not current product policy).

## 10. Order of work

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#10-order-of-work) (not current product policy).

## 11. Owner decisions (2026-11-11)

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#11-owner-decisions-2026-11-11) (not current product policy).

## 12. Review record

[Historical section](https://github.com/dravengarden/matrix/blob/68fa6edae9e525ce66d550eb02c406847f5a7e8f/docs/widget-apps-mcp.md#12-review-record) (not current product policy).
