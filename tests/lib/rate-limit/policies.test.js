import { beforeAll, describe, expect, it, vi } from "vitest";
import * as policies from "@/lib/rate-limit/policies";

import {
  RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS,
  PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
} from "@/constants/auth";

const { RatelimitMock, slidingWindowMock, redisMock } = vi.hoisted(() => {
  const redisMock = { __mockRedis: true };

  const slidingWindowMock = vi.fn((requests, window) => ({
    type: "slidingWindow",
    requests,
    window,
  }));

  const RatelimitMock = vi.fn(function (options) {
    Object.assign(this, options);
  });

  RatelimitMock.slidingWindow = slidingWindowMock;

  return { RatelimitMock, slidingWindowMock, redisMock };
});

vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: RatelimitMock,
}));

vi.mock("@/lib/rate-limit/redis", () => ({
  redis: redisMock,
}));

const POLICY_CASES = [
  // Authentication
  {
    exportName: "loginIpLimiter",
    name: "auth:login:ip",
    requests: 5,
    window: "1 m",
  },
  {
    exportName: "loginIdentifierLimiter",
    name: "auth:login:identifier",
    requests: 5,
    window: "1 m",
  },
  {
    exportName: "registerIpLimiter",
    name: "auth:register:ip",
    requests: 3,
    window: "10 m",
  },
  {
    exportName: "changePasswordLimiter",
    name: "auth:change-password",
    requests: 5,
    window: "10 m",
  },
  {
    exportName: "verifyEmailIpLimiter",
    name: "auth:verify-email:ip",
    requests: 20,
    window: "10 m",
  },
  {
    exportName: "verifyEmailEmailLimiter",
    name: "auth:verify-email:email",
    requests: 5,
    window: "10 m",
  },
  {
    exportName: "resendVerificationCodeIpLimiter",
    name: "auth:resend-verification-code:ip",
    requests: 3,
    window: "10 m",
  },
  {
    exportName: "resendVerificationCodeEmailLimiter",
    name: "auth:resend-verification-code:email",
    requests: 3,
    window: "10 m",
  },
  {
    exportName: "resendVerificationCodeEmailCooldownLimiter",
    name: "auth:resend-verification-code:email-cooldown",
    requests: 1,
    window: `${RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS} s`,
  },
  {
    exportName: "forgotPasswordIpLimiter",
    name: "auth:forgot-password:ip",
    requests: 3,
    window: "10 m",
  },
  {
    exportName: "forgotPasswordEmailLimiter",
    name: "auth:forgot-password:email",
    requests: 3,
    window: "10 m",
  },
  {
    exportName: "forgotPasswordEmailCooldownLimiter",
    name: "auth:forgot-password:email-cooldown",
    requests: 1,
    window: "2 m",
  },
  {
    exportName: "verifyPasswordResetLimiter",
    name: "auth:verify-password-reset",
    requests: 5,
    window: "10 m",
  },
  {
    exportName: "resetPasswordLimiter",
    name: "auth:reset-password",
    requests: 5,
    window: "10 m",
  },

  // Content / Social
  {
    exportName: "createRecipeLimiter",
    name: "recipe:create",
    requests: 5,
    window: "10 m",
  },
  {
    exportName: "createCommentLimiter",
    name: "comment:create",
    requests: 10,
    window: "1 m",
  },
  {
    exportName: "createReplyLimiter",
    name: "comment:reply",
    requests: 10,
    window: "1 m",
  },
  {
    exportName: "ratingLimiter",
    name: "rating",
    requests: 10,
    window: "1 m",
  },
  {
    exportName: "reactionLimiter",
    name: "reaction",
    requests: 60,
    window: "1 m",
  },
  {
    exportName: "followLimiter",
    name: "follow",
    requests: 30,
    window: "1 m",
  },
  {
    exportName: "bookmarkLimiter",
    name: "bookmark",
    requests: 60,
    window: "1 m",
  },

  // Support
  {
    exportName: "createTicketLimiter",
    name: "support:create",
    requests: 3,
    window: "10 m",
  },
  {
    exportName: "createSupportReplyLimiter",
    name: "support:reply",
    requests: 20,
    window: "10 m",
  },
];

/**
 * Preserve the initialization calls before clearMocks clears mock history
 * between individual tests.
 */
let ratelimitConstructorCalls = [];
let slidingWindowCalls = [];

beforeAll(() => {
  ratelimitConstructorCalls = [...RatelimitMock.mock.calls];
  slidingWindowCalls = [...slidingWindowMock.mock.calls];
});

describe("policies.js", () => {
  it("exports exactly the expected rate-limit policies", () => {
    expect(Object.keys(policies).sort()).toEqual(
      POLICY_CASES.map(({ exportName }) => exportName).sort()
    );
  });

  it.each(POLICY_CASES)(
    "configures $exportName with the expected settings",
    ({ exportName, name, requests, window }) => {
      const policy = policies[exportName];

      expect(policy).toBeInstanceOf(RatelimitMock);
      expect(policy.redis).toBe(redisMock);
      expect(policy.prefix).toBe(`loghmeh:${name}`);
      expect(policy.analytics).toBe(true);
      expect(policy.timeout).toBe(5_000);

      expect(policy.limiter).toEqual({
        type: "slidingWindow",
        requests,
        window,
      });
    }
  );

  it("creates one Ratelimit instance and one sliding-window limiter per policy", () => {
    expect(ratelimitConstructorCalls).toHaveLength(POLICY_CASES.length);

    expect(slidingWindowCalls).toHaveLength(POLICY_CASES.length);
  });

  it("uses a unique prefix for every policy", () => {
    const prefixes = ratelimitConstructorCalls.map(
      ([options]) => options.prefix
    );

    expect(new Set(prefixes).size).toBe(POLICY_CASES.length);
  });
});
