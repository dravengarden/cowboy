import { expect, test } from "bun:test";
import { authStatusFromJson } from "./auth/authTypes";
import {
  disableFrontendPerformancePilot,
  frontendPerformancePilotUser,
  rememberLiveFrontendPerformancePolicy,
} from "./frontendPerformancePolicy";

const registration = { enabled: false, mode: "disabled", accepts_registration: false };
const me = { user_id: "account-a", account: "fixture", role: "owner" };

test("the performance pilot requires a matching live authenticated status", () => {
  try {
    rememberLiveFrontendPerformancePolicy(authStatusFromJson({ registration, me }));
    expect(frontendPerformancePilotUser()).toBeNull();
    rememberLiveFrontendPerformancePolicy(authStatusFromJson({
      registration, frontend_performance_pilot: true,
    }));
    expect(frontendPerformancePilotUser()).toBeNull();
    rememberLiveFrontendPerformancePolicy(authStatusFromJson({
      registration, me, frontend_performance_pilot: "true",
    }));
    expect(frontendPerformancePilotUser()).toBeNull();
    rememberLiveFrontendPerformancePolicy(authStatusFromJson({
      registration, me, frontend_performance_pilot: true,
    }));
    expect(frontendPerformancePilotUser()).toBe("account-a");
    rememberLiveFrontendPerformancePolicy(undefined);
    expect(frontendPerformancePilotUser()).toBeNull();
  } finally {
    disableFrontendPerformancePilot();
  }
});
