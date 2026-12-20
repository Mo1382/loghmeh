import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

const NOW = 1_800_000_000_000;

/*
 * ============================================================================
 * Mocks
 * ============================================================================
 */

const mocks = vi.hoisted(() => ({
  getClientIpAddress: vi.fn(),

  createIpIdentifier: vi.fn(),
  createEmailIdentifier: vi.fn(),

  checkRateLimit: vi.fn(),

  resendVerificationCodeIpLimiter: {
    name: "resend-verification-code-ip-limiter",
  },

  resendVerificationCodeEmailLimiter: {
    name: "resend-verification-code-email-limiter",
  },

  resendVerificationCodeEmailCooldownLimiter: {
    name: "resend-verification-code-email-cooldown-limiter",
  },

  connectDB: vi.fn(),
  resendVerificationCodeService: vi.fn(),
}));

/*
 * ============================================================================
 * Module Mocks
 * ============================================================================
 */

vi.mock("@/lib/rate-limit/get-client-ip-address", () => ({
  getClientIpAddress: mocks.getClientIpAddress,
}));

vi.mock("@/lib/rate-limit/identifiers", () => ({
  createIpIdentifier: mocks.createIpIdentifier,
  createEmailIdentifier: mocks.createEmailIdentifier,
}));

vi.mock("@/lib/rate-limit/policies", () => ({
  resendVerificationCodeIpLimiter: mocks.resendVerificationCodeIpLimiter,

  resendVerificationCodeEmailLimiter: mocks.resendVerificationCodeEmailLimiter,

  resendVerificationCodeEmailCooldownLimiter:
    mocks.resendVerificationCodeEmailCooldownLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/services/auth.service", () => ({
  resendVerificationCode: mocks.resendVerificationCodeService,
}));

import { resendVerificationCodeAction } from "@/app/actions/auth/resend-verification-code";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const CLIENT_IP = "203.0.113.42";

const EMAIL = "user@example.com";
const SUBMITTED_EMAIL = " User@Example.COM ";

const MAX_LENGTH_EMAIL = `${"A".repeat(64)}@${"B".repeat(63)}.${"C".repeat(63)}.${"D".repeat(57)}.COM`;

const OVER_MAX_LENGTH_EMAIL = `${MAX_LENGTH_EMAIL}X`;

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:resend-verification-code";

const IP_RATE_LIMIT_IDENTIFIER =
  "mock-resend-verification-code-ip-rate-limit-identifier";

const EMAIL_RATE_LIMIT_IDENTIFIER =
  "mock-resend-verification-code-email-rate-limit-identifier";

const SUCCESS_MESSAGE =
  "در صورت واجد شرایط بودن حساب، کد تأیید ارسال خواهد شد.";

const INVALID_REQUEST_MESSAGE = "درخواست نامعتبر است.";

const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "در حال حاضر امکان بررسی محدودیت درخواست‌ها وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.";

const INTERNAL_SERVER_ERROR_MESSAGE = "خطای غیرمنتظره‌ای رخ داد.";

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Create a valid resend-verification-code FormData object.
 */
function createValidFormData(email = SUBMITTED_EMAIL) {
  const formData = new FormData();

  formData.set("email", email);

  return formData;
}

/**
 * Validate a successful Action response.
 */
function expectSuccessResponse(response, cooldownSeconds = 120) {
  expect(response).toEqual({
    success: true,
    data: {
      cooldownSeconds,
    },
    message: SUCCESS_MESSAGE,
  });
}

/**
 * Validate a failed Action response.
 */
function expectErrorResponse(response, code) {
  expect(response).toMatchObject({
    success: false,
    error: {
      code,
      fieldErrors: expect.any(Object),
      formErrors: expect.any(Array),
    },
  });
}

/**
 * Assert that the request did not reach database or Service operations.
 */
function expectResendWorkNotStarted() {
  expect(mocks.connectDB).not.toHaveBeenCalled();

  expect(mocks.resendVerificationCodeService).not.toHaveBeenCalled();
}

/**
 * Create a rate-limit exceeded error.
 */
function createRateLimitExceededError() {
  return new AppError(
    ERROR_CODES.RATE_LIMIT_EXCEEDED,
    "تعداد درخواست‌ها بیش از حد مجاز است.",
    {
      statusCode: 429,
      details: {
        retryAfter: 45,
      },
    }
  );
}

/**
 * Create a rate-limit infrastructure error.
 */
function createRateLimitUnavailableError() {
  return new AppError(
    ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
    RATE_LIMIT_UNAVAILABLE_MESSAGE,
    {
      statusCode: 503,
      details: {
        reason: "limiter_error",
      },
    }
  );
}

/**
 * Make the specified rate limiter reject the request.
 *
 * Other rate-limit checks are allowed to pass.
 */
function mockRateLimitFailure(targetLimiter, error) {
  mocks.checkRateLimit.mockImplementation(async ({ limiter }) => {
    if (limiter === targetLimiter) {
      throw error;
    }

    return {
      success: true,
    };
  });
}

/*
 * ============================================================================
 * Rate-limit Test Cases
 * ============================================================================
 */

const RATE_LIMIT_CASES = [
  {
    name: "IP",
    limiter: mocks.resendVerificationCodeIpLimiter,
    expectedCalls: 1,
  },
  {
    name: "email cooldown",
    limiter: mocks.resendVerificationCodeEmailCooldownLimiter,
    expectedCalls: 2,
  },
  {
    name: "overall email",
    limiter: mocks.resendVerificationCodeEmailLimiter,
    expectedCalls: 3,
  },
];

/*
 * ============================================================================
 * Setup
 * ============================================================================
 */

beforeEach(() => {
  vi.resetAllMocks();

  // Client IP retrieval succeeds by default.
  mocks.getClientIpAddress.mockResolvedValue(CLIENT_IP);

  // Identifier generation succeeds by default.
  mocks.createIpIdentifier.mockReturnValue(IP_RATE_LIMIT_IDENTIFIER);

  mocks.createEmailIdentifier.mockReturnValue(EMAIL_RATE_LIMIT_IDENTIFIER);

  // All rate-limit checks pass by default.
  mocks.checkRateLimit.mockResolvedValue({
    success: true,
    limit: 1,
    remaining: 0,
    reset: NOW + 120_000,
  });

  // Database connection succeeds by default.
  mocks.connectDB.mockResolvedValue(undefined);

  // Service completes without returning a value.
  mocks.resendVerificationCodeService.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/*
 * ============================================================================
 * Client IP Dependency
 * ============================================================================
 */

describe("Client IP dependency", () => {
  it("retrieves the client IP and uses it for IP-based rate limiting", async () => {
    const response = await resendVerificationCodeAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).toHaveBeenCalledOnce();

    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.resendVerificationCodeIpLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    const callOrder = [
      mocks.getClientIpAddress.mock.invocationCallOrder[0],
      mocks.createIpIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);

    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });

  it("stops when retrieving the client IP fails with a rate-limit error", async () => {
    mocks.getClientIpAddress.mockRejectedValueOnce(
      createRateLimitUnavailableError()
    );

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);

    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("returns an internal error when retrieving the client IP throws an unexpected error", async () => {
    const helperError = new Error("Client IP helper failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getClientIpAddress.mockRejectedValueOnce(helperError);

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectResendWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(helperError);
  });

  it("returns an internal error when IP identifier creation fails", async () => {
    const identifierError = new Error("IP identifier creation failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.createIpIdentifier.mockImplementationOnce(() => {
      throw identifierError;
    });

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();

    expect(mocks.createIpIdentifier).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectResendWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(identifierError);
  });
});

/*
 * ============================================================================
 * FormData Extraction and Validation
 * ============================================================================
 */

describe("FormData extraction and validation", () => {
  it("rejects a non-FormData input", async () => {
    const response = await resendVerificationCodeAction({
      email: EMAIL,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

    // IP-based limiting intentionally happens before FormData validation.
    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("rejects a missing email field", async () => {
    const formData = createValidFormData();

    formData.delete("email");

    const response = await resendVerificationCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("rejects duplicate email values", async () => {
    const formData = createValidFormData();

    formData.append("email", "another@example.com");

    expect(formData.getAll("email")).toHaveLength(2);

    const response = await resendVerificationCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("rejects an empty email field", async () => {
    const formData = createValidFormData("");

    const response = await resendVerificationCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("rejects an email containing only whitespace", async () => {
    const formData = createValidFormData("   ");

    const response = await resendVerificationCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    // Invalid input must not reach email-based rate limiting.
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("rejects an invalid email address", async () => {
    const formData = createValidFormData("invalid-email");

    const response = await resendVerificationCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("rejects a File value for the email field", async () => {
    const formData = new FormData();

    formData.set(
      "email",
      new Blob(["unexpected-value"], {
        type: "text/plain",
      }),
      "unexpected.txt"
    );

    const response = await resendVerificationCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });

  it("ignores unsupported FormData fields", async () => {
    const formData = createValidFormData();

    formData.set("role", "ADMIN");
    formData.set("isAdmin", "true");
    formData.set("unexpectedField", "unexpected-value");

    const response = await resendVerificationCodeAction(formData);

    expectSuccessResponse(response);

    expect(mocks.resendVerificationCodeService).toHaveBeenCalledWith({
      email: EMAIL,
    });
  });

  it("accepts an email address at the 254-character limit", async () => {
    expect(MAX_LENGTH_EMAIL).toHaveLength(254);

    const response = await resendVerificationCodeAction(
      createValidFormData(MAX_LENGTH_EMAIL)
    );

    expectSuccessResponse(response);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      MAX_LENGTH_EMAIL.toLowerCase()
    );

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);

    expect(mocks.resendVerificationCodeService).toHaveBeenCalledOnce();

    expect(mocks.resendVerificationCodeService).toHaveBeenCalledWith({
      email: MAX_LENGTH_EMAIL.toLowerCase(),
    });

    expect(mocks.connectDB).toHaveBeenCalledOnce();
  });

  it("rejects an email address exceeding the 254-character limit", async () => {
    expect(OVER_MAX_LENGTH_EMAIL).toHaveLength(255);

    const response = await resendVerificationCodeAction(
      createValidFormData(OVER_MAX_LENGTH_EMAIL)
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty("email");

    // Invalid input must not reach email-based rate limiting.
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectResendWorkNotStarted();
  });
});

/*
 * ============================================================================
 * Rate Limiting
 * ============================================================================
 */

describe("Rate limiting", () => {
  it("checks IP, email cooldown, and overall email limits in the expected order", async () => {
    const response = await resendVerificationCodeAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.resendVerificationCodeIpLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.resendVerificationCodeEmailCooldownLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(3, {
      limiter: mocks.resendVerificationCodeEmailLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    const callOrder = mocks.checkRateLimit.mock.invocationCallOrder;

    expect(callOrder[0]).toBeLessThan(callOrder[1]);
    expect(callOrder[1]).toBeLessThan(callOrder[2]);
  });

  it("uses the normalized email to create a shared identifier for both email limits", async () => {
    const response = await resendVerificationCodeAction(
      createValidFormData(" User@Example.COM ")
    );

    expectSuccessResponse(response);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      EMAIL
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.resendVerificationCodeEmailCooldownLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(3, {
      limiter: mocks.resendVerificationCodeEmailLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    const ipLimitCallOrder = mocks.checkRateLimit.mock.invocationCallOrder[0];

    const emailIdentifierCallOrder =
      mocks.createEmailIdentifier.mock.invocationCallOrder[0];

    const cooldownCallOrder = mocks.checkRateLimit.mock.invocationCallOrder[1];

    const emailLimitCallOrder =
      mocks.checkRateLimit.mock.invocationCallOrder[2];

    expect(ipLimitCallOrder).toBeLessThan(emailIdentifierCallOrder);
    expect(emailIdentifierCallOrder).toBeLessThan(cooldownCallOrder);
    expect(cooldownCallOrder).toBeLessThan(emailLimitCallOrder);
  });

  it.each(RATE_LIMIT_CASES)(
    "stops when the $name rate limit rejects the request",
    async ({ limiter, expectedCalls }) => {
      mockRateLimitFailure(limiter, createRateLimitExceededError());

      const response = await resendVerificationCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);

      expect(response.error.retryAfter).toBe(45);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectResendWorkNotStarted();

      if (limiter === mocks.resendVerificationCodeIpLimiter) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();
      }
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "stops when the $name rate limiter is unavailable",
    async ({ limiter, expectedCalls }) => {
      mockRateLimitFailure(limiter, createRateLimitUnavailableError());

      const response = await resendVerificationCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);

      expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

      // Internal limiter details must not be exposed.
      expect(response.error).not.toHaveProperty("details");

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectResendWorkNotStarted();

      if (limiter === mocks.resendVerificationCodeIpLimiter) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();
      }
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "returns an internal error when the $name limiter throws an unexpected error",
    async ({ limiter, expectedCalls }) => {
      const rateLimitError = new Error(`Unexpected ${limiter.name} failure`);

      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      mockRateLimitFailure(limiter, rateLimitError);

      const response = await resendVerificationCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

      expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

      expect(response.error).not.toHaveProperty("details");

      expect(JSON.stringify(response)).not.toContain(rateLimitError.message);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectResendWorkNotStarted();

      expect(consoleErrorSpy).toHaveBeenCalledWith(rateLimitError);

      if (limiter === mocks.resendVerificationCodeIpLimiter) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();
      }
    }
  );

  it("returns an internal error when email identifier creation fails", async () => {
    const identifierError = new Error("Email identifier creation failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.createEmailIdentifier.mockImplementationOnce(() => {
      throw identifierError;
    });

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    // IP limiting succeeds, but email limiting cannot be constructed.
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();

    expectResendWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(identifierError);
  });
});

/*
 * ============================================================================
 * Database Connection
 * ============================================================================
 */

describe("Database connection", () => {
  it("connects to the database only after all rate limits pass", async () => {
    const response = await resendVerificationCodeAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);

    expect(mocks.connectDB).toHaveBeenCalledOnce();

    expect(mocks.checkRateLimit.mock.invocationCallOrder[2]).toBeLessThan(
      mocks.connectDB.mock.invocationCallOrder[0]
    );

    expect(mocks.connectDB.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.resendVerificationCodeService.mock.invocationCallOrder[0]
    );
  });

  it("returns an internal error when the database connection fails", async () => {
    const databaseError = new Error("Database connection failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);

    expect(mocks.connectDB).toHaveBeenCalledOnce();

    expect(mocks.resendVerificationCodeService).not.toHaveBeenCalled();

    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });
});

/*
 * ============================================================================
 * Resend Verification Code Service
 * ============================================================================
 */

describe("Resend verification code service", () => {
  it("passes the normalized email to the Service", async () => {
    const response = await resendVerificationCodeAction(
      createValidFormData(" User@Example.COM ")
    );

    expectSuccessResponse(response);

    expect(mocks.resendVerificationCodeService).toHaveBeenCalledOnce();

    expect(mocks.resendVerificationCodeService).toHaveBeenCalledWith({
      email: EMAIL,
    });
  });

  it("returns the generic success response independently of the Service result", async () => {
    // The Service contract is void. This unexpected value ensures that
    // the Action never uses a Service return value as its public response.
    mocks.resendVerificationCodeService.mockResolvedValueOnce({
      message: "Sensitive account information",
    });

    const response = await resendVerificationCodeAction(createValidFormData());

    expect(response).toEqual({
      success: true,
      data: {
        cooldownSeconds: 120,
      },
      message: SUCCESS_MESSAGE,
    });

    expect(JSON.stringify(response)).not.toContain(
      "Sensitive account information"
    );
  });

  it("returns an internal error when the Service throws an unexpected error", async () => {
    const serviceError = new Error("Verification email service failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.resendVerificationCodeService.mockRejectedValueOnce(serviceError);

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(JSON.stringify(response)).not.toContain(serviceError.message);

    expect(mocks.connectDB).toHaveBeenCalledOnce();

    expect(mocks.resendVerificationCodeService).toHaveBeenCalledOnce();

    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
  });

  it("preserves an AppError's code and message when the Service dependency rejects", async () => {
    const serviceError = new AppError(
      ERROR_CODES.EMAIL_DELIVERY_FAILED,
      "ارسال ایمیل در حال حاضر امکان‌پذیر نیست.",
      {
        statusCode: 503,
        details: {
          reason: "provider_unavailable",
        },
      }
    );

    mocks.resendVerificationCodeService.mockRejectedValueOnce(serviceError);

    const response = await resendVerificationCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.EMAIL_DELIVERY_FAILED);

    expect(response.error.message).toBe(
      "ارسال ایمیل در حال حاضر امکان‌پذیر نیست."
    );

    // Internal Service details must not be exposed.
    expect(response.error).not.toHaveProperty("details");

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.resendVerificationCodeService).toHaveBeenCalledOnce();
  });
});
