import { expect, test } from "bun:test";
import { authStatusFromJson } from "./auth/authTypes";
import {
  disableFrontendPerformancePilot,
  frontendPerformanceAllowed,
  frontendPerformanceIdentity,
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
      registration, frontend_performance_scope: "desktop-blink",
    }));
    expect(frontendPerformancePilotUser()).toBeNull();
    rememberLiveFrontendPerformancePolicy(authStatusFromJson({
      registration, me, frontend_performance_pilot: true,
    }));
    expect(frontendPerformancePilotUser()).toBeNull();
    rememberLiveFrontendPerformancePolicy(authStatusFromJson({
      registration, me, frontend_performance_scope: "desktop-blink",
    }));
    expect(frontendPerformancePilotUser()).toBe("account-a");
    rememberLiveFrontendPerformancePolicy(undefined);
    expect(frontendPerformancePilotUser()).toBeNull();
  } finally {
    disableFrontendPerformancePilot();
  }
});

test("desktop policy excludes touch surfaces, iOS Chrome and WebKit desktop", () => {
  const chrome = frontendPerformanceIdentity("X11 AppleWebKit/537.36 Chrome/151.0", 0);
  const safari = frontendPerformanceIdentity("Macintosh AppleWebKit/605.1 Version/27 Safari/605.1", 0);
  const ipad = frontendPerformanceIdentity("Macintosh AppleWebKit/605.1 CriOS/151.0", 5);
  expect(frontendPerformanceAllowed("desktop", chrome)).toBe(true);
  expect(frontendPerformanceAllowed("mobile", chrome)).toBe(false);
  expect(frontendPerformanceAllowed("tablet", chrome)).toBe(false);
  expect(frontendPerformanceAllowed("desktop", safari)).toBe(false);
  expect(frontendPerformanceAllowed("desktop", ipad)).toBe(false);
});
