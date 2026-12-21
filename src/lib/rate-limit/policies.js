import { Ratelimit } from "@upstash/ratelimit";

import { redis } from "./redis";

import {
  RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS,
  PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
} from "@/constants/auth";

import { createCooldownLimiter } from "./cooldown-limiter";

// const DEFAULT_RATE_LIMIT_TIMEOUT_MS = 1_500;
const DEFAULT_RATE_LIMIT_TIMEOUT_MS = 5_000;

function createLimiter({
  name,
  requests,
  window,
  limiter,
  timeout = DEFAULT_RATE_LIMIT_TIMEOUT_MS,
}) {
  return new Ratelimit({
    redis,
    limiter: limiter ?? Ratelimit.slidingWindow(requests, window),
    prefix: `loghmeh:${name}`,
    // analytics: true,
    analytics: false,
    timeout,
  });
}

/*
 * Authentication
 */
export const loginIpLimiter = createLimiter({
  name: "auth:login:ip",
  requests: 5,
  window: "1 m",
});

export const loginIdentifierLimiter = createLimiter({
  name: "auth:login:identifier",
  requests: 5,
  window: "1 m",
});

export const registerIpLimiter = createLimiter({
  name: "auth:register:ip",
  requests: 3,
  window: "10 m",
});

export const changePasswordLimiter = createLimiter({
  name: "auth:change-password",
  requests: 5,
  window: "10 m",
});

export const verifyEmailIpLimiter = createLimiter({
  name: "auth:verify-email:ip",
  requests: 20,
  window: "10 m",
});

export const verifyEmailEmailLimiter = createLimiter({
  name: "auth:verify-email:email",
  requests: 5,
  window: "10 m",
});

export const resendVerificationCodeIpLimiter = createLimiter({
  name: "auth:resend-verification-code:ip",
  requests: 3,
  window: "10 m",
});

export const resendVerificationCodeEmailLimiter = createLimiter({
  name: "auth:resend-verification-code:email",
  requests: 3,
  window: "10 m",
});

export const resendVerificationCodeEmailCooldownLimiter = createCooldownLimiter(
  {
    name: "auth:resend-verification-code:email-cooldown",
    cooldownSeconds: RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS,
  }
);

export const forgotPasswordEmailCooldownLimiter = createCooldownLimiter({
  name: "auth:forgot-password:email-cooldown",
  cooldownSeconds: PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
});

export const forgotPasswordIpLimiter = createLimiter({
  name: "auth:forgot-password:ip",
  requests: 3,
  window: "10 m",
});

export const forgotPasswordEmailLimiter = createLimiter({
  name: "auth:forgot-password:email",
  requests: 3,
  window: "10 m",
});

export const verifyPasswordResetLimiter = createLimiter({
  name: "auth:verify-password-reset",
  requests: 5,
  window: "10 m",
});

export const resetPasswordLimiter = createLimiter({
  name: "auth:reset-password",
  requests: 5,
  window: "10 m",
});

/*
 * Content / Social
 */
export const createRecipeLimiter = createLimiter({
  name: "recipe:create",
  requests: 5,
  window: "10 m",
});

export const createCommentLimiter = createLimiter({
  name: "comment:create",
  requests: 10,
  window: "1 m",
});

export const createReplyLimiter = createLimiter({
  name: "comment:reply",
  requests: 10,
  window: "1 m",
});

export const ratingLimiter = createLimiter({
  name: "rating",
  requests: 10,
  window: "1 m",
});

export const reactionLimiter = createLimiter({
  name: "reaction",
  requests: 60,
  window: "1 m",
});

export const followLimiter = createLimiter({
  name: "follow",
  requests: 30,
  window: "1 m",
});

export const bookmarkLimiter = createLimiter({
  name: "bookmark",
  requests: 60,
  window: "1 m",
});

/*
 * Support
 */
export const createTicketLimiter = createLimiter({
  name: "support:create",
  requests: 3,
  window: "10 m",
});

export const createSupportReplyLimiter = createLimiter({
  name: "support:reply",
  requests: 20,
  window: "10 m",
});
