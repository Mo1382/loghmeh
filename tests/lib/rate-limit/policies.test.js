import { beforeAll, describe, expect, it, vi } from "vitest";
import * as policies from "@/lib/rate-limit/policies";

import {
  RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS,
  PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
} from "@/constants/auth";

const {
  RatelimitMock,
  slidingWindowMock,
  redisMock,
  createCooldownLimiterMock,
} = vi.hoisted(() => {
  const redisMock = { __mockRedis: true };

  const slidingWindowMock = vi.fn((requests, window) => ({
    type: "slidingWindow",
    requests,
    window,
  }));

  const RatelimitMock = vi.fn(function (options) {
    Object.assign(this, options);
  });

  const createCooldownLimiterMock = vi.fn(({ name, cooldownSeconds }) => ({
    type: "cooldown",
    name,
    cooldownSeconds,
    limit: vi.fn(),
    getRemaining: vi.fn(),
  }));

  RatelimitMock.slidingWindow = slidingWindowMock;

  return {
    RatelimitMock,
    slidingWindowMock,
    redisMock,
    createCooldownLimiterMock,
  };
});

vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: RatelimitMock,
}));

vi.mock("@/lib/rate-limit/redis", () => ({
  redis: redisMock,
}));

vi.mock("@/lib/rate-limit/cooldown-limiter", () => ({
  createCooldownLimiter: createCooldownLimiterMock,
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

const COOLDOWN_POLICY_CASES = [
  {
    exportName: "resendVerificationCodeEmailCooldownLimiter",
    name: "auth:resend-verification-code:email-cooldown",
    cooldownSeconds: RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS,
  },
  {
    exportName: "forgotPasswordEmailCooldownLimiter",
    name: "auth:forgot-password:email-cooldown",
    cooldownSeconds: PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
  },
];

/**
 * Preserve the initialization calls before clearMocks clears mock history
 * between individual tests.
 */
let ratelimitConstructorCalls = [];
let slidingWindowCalls = [];
let cooldownLimiterCalls = [];

beforeAll(() => {
  ratelimitConstructorCalls = [...RatelimitMock.mock.calls];
  slidingWindowCalls = [...slidingWindowMock.mock.calls];
  cooldownLimiterCalls = [...createCooldownLimiterMock.mock.calls];
});

describe("policies.js", () => {
  it("exports exactly the expected rate-limit policies", () => {
    const expectedExports = [...POLICY_CASES, ...COOLDOWN_POLICY_CASES].map(
      ({ exportName }) => exportName
    );

    expect(Object.keys(policies).sort()).toEqual(expectedExports.sort());
  });

  it.each(POLICY_CASES)(
    "configures $exportName with the expected settings",
    ({ exportName, name, requests, window }) => {
      const policy = policies[exportName];

      expect(policy).toBeInstanceOf(RatelimitMock);
      expect(policy.redis).toBe(redisMock);
      expect(policy.prefix).toBe(`loghmeh:${name}`);
      expect(policy.analytics).toBe(false);
      expect(policy.timeout).toBe(5_000);

      expect(policy.limiter).toEqual({
        type: "slidingWindow",
        requests,
        window,
      });
    }
  );

  it.each(COOLDOWN_POLICY_CASES)(
    "configures $exportName with the dedicated cooldown limiter",
    ({ exportName, name, cooldownSeconds }) => {
      const policy = policies[exportName];

      expect(policy).toMatchObject({
        type: "cooldown",
        name,
        cooldownSeconds,
      });

      expect(policy.limit).toEqual(expect.any(Function));
      expect(policy.getRemaining).toEqual(expect.any(Function));
    }
  );

  it("creates the expected limiter implementation for every policy", () => {
    expect(ratelimitConstructorCalls).toHaveLength(POLICY_CASES.length);

    expect(slidingWindowCalls).toHaveLength(POLICY_CASES.length);

    expect(cooldownLimiterCalls).toHaveLength(COOLDOWN_POLICY_CASES.length);

    expect(cooldownLimiterCalls).toEqual(
      COOLDOWN_POLICY_CASES.map(({ name, cooldownSeconds }) => [
        {
          name,
          cooldownSeconds,
        },
      ])
    );
  });

  it("uses a unique name for every policy", () => {
    const names = [...POLICY_CASES, ...COOLDOWN_POLICY_CASES].map(
      ({ name }) => name
    );

    expect(new Set(names).size).toBe(names.length);
  });
});
