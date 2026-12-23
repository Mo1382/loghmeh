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

  forgotPasswordIpLimiter: {
    name: "forgot-password-ip-limiter",
  },

  forgotPasswordEmailLimiter: {
    name: "forgot-password-email-limiter",
  },

  forgotPasswordEmailCooldownLimiter: {
    name: "forgot-password-email-cooldown-limiter",
  },

  connectDB: vi.fn(),
  requestPasswordResetService: vi.fn(),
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
  forgotPasswordIpLimiter: mocks.forgotPasswordIpLimiter,
  forgotPasswordEmailLimiter: mocks.forgotPasswordEmailLimiter,
  forgotPasswordEmailCooldownLimiter: mocks.forgotPasswordEmailCooldownLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/services/auth.service", () => ({
  requestPasswordReset: mocks.requestPasswordResetService,
}));

import { requestPasswordResetCodeAction } from "@/app/actions/auth/request-password-reset-code";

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

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:forgot-password";

const IP_RATE_LIMIT_IDENTIFIER =
  "mock-forgot-password-ip-rate-limit-identifier";

const EMAIL_RATE_LIMIT_IDENTIFIER =
  "mock-forgot-password-email-rate-limit-identifier";

const SUCCESS_MESSAGE =
  "اگر حسابی با این ایمیل وجود داشته باشد، درخواست بازیابی رمز عبور ثبت شده است.";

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
 * Create a valid password-reset resend FormData object.
 */
function createValidFormData(email = SUBMITTED_EMAIL) {
  const formData = new FormData();

  formData.set("email", email);

  return formData;
}

/**
 * Validate a successful Action response.
 */
function expectSuccessResponse(
  response,
  message = SUCCESS_MESSAGE,
  cooldownSeconds = 120
) {
  expect(response).toEqual({
    success: true,
    data: {
      cooldownSeconds,
    },
    message,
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

  // Internal error details must never be exposed by an Action response.
  expect(response.error).not.toHaveProperty("details");
}

/**
 * Assert that the request did not reach database or Service operations.
 */
function expectPasswordResetWorkNotStarted() {
  expect(mocks.connectDB).not.toHaveBeenCalled();
  expect(mocks.requestPasswordResetService).not.toHaveBeenCalled();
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
function mockRateLimitCheckFailure(targetLimiter, error) {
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
    limiter: mocks.forgotPasswordIpLimiter,
    expectedCalls: 1,
  },
  {
    name: "email cooldown",
    limiter: mocks.forgotPasswordEmailCooldownLimiter,
    expectedCalls: 2,
  },
  {
    name: "overall email",
    limiter: mocks.forgotPasswordEmailLimiter,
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

  // The Service returns the generic public success message by default.
  mocks.requestPasswordResetService.mockResolvedValue({
    message: SUCCESS_MESSAGE,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/*
 * ============================================================================
 * Successful Request
 * ============================================================================
 */

describe("Successful password-reset code request", () => {
  it("returns a successful response when the Service completes", async () => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectSuccessResponse(response);
    expect(mocks.requestPasswordResetService).toHaveBeenCalledOnce();
  });

  it("passes the normalized email to the Service", async () => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData(" User@Example.COM ")
    );

    expectSuccessResponse(response);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      EMAIL
    );

    expect(mocks.requestPasswordResetService).toHaveBeenCalledWith({
      email: EMAIL,
    });
  });

  it("ignores unsupported FormData fields", async () => {
    const formData = createValidFormData();

    formData.set("role", "ADMIN");
    formData.set("isAdmin", "true");
    formData.set("unexpectedField", "unexpected-value");

    const response = await requestPasswordResetCodeAction(formData);

    expectSuccessResponse(response);

    expect(mocks.requestPasswordResetService).toHaveBeenCalledWith({
      email: EMAIL,
    });
  });

  it("accepts an email address at the 254-character limit", async () => {
    expect(MAX_LENGTH_EMAIL).toHaveLength(254);

    const response = await requestPasswordResetCodeAction(
      createValidFormData(MAX_LENGTH_EMAIL)
    );

    expectSuccessResponse(response);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      MAX_LENGTH_EMAIL.toLowerCase()
    );

    expect(mocks.requestPasswordResetService).toHaveBeenCalledWith({
      email: MAX_LENGTH_EMAIL.toLowerCase(),
    });
  });
});

/*
 * ============================================================================
 * Client IP Dependency
 * ============================================================================
 */

describe("Client IP dependency", () => {
  it("retrieves the client IP and uses it for IP-based rate limiting", async () => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectSuccessResponse(response);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.forgotPasswordIpLimiter,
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

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
  });

  it("returns an internal error when retrieving the client IP throws unexpectedly", async () => {
    const helperError = new Error("Client IP helper failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getClientIpAddress.mockRejectedValueOnce(helperError);

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(JSON.stringify(response)).not.toContain(helperError.message);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();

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

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();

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
    const response = await requestPasswordResetCodeAction({
      email: EMAIL,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

    // IP-based limiting intentionally happens before FormData validation.
    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
  });

  it("rejects a missing email field", async () => {
    const formData = createValidFormData();
    formData.delete("email");

    const response = await requestPasswordResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("email");
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
  });

  it("rejects duplicate email values", async () => {
    const formData = createValidFormData();
    formData.append("email", "another@example.com");

    expect(formData.getAll("email")).toHaveLength(2);

    const response = await requestPasswordResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("email");
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
  });

  it.each([
    { description: "an empty email", email: "" },
    { description: "an email containing only whitespace", email: "   " },
    { description: "an invalid email address", email: "invalid-email" },
  ])("rejects $description", async ({ email }) => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData(email)
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("email");
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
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

    const response = await requestPasswordResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("email");
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
  });

  it("rejects an email address exceeding the 254-character limit", async () => {
    expect(OVER_MAX_LENGTH_EMAIL).toHaveLength(255);

    const response = await requestPasswordResetCodeAction(
      createValidFormData(OVER_MAX_LENGTH_EMAIL)
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("email");
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectPasswordResetWorkNotStarted();
  });
});

/*
 * ============================================================================
 * Rate Limiting
 * ============================================================================
 */

describe("Rate limiting", () => {
  it("checks IP, email cooldown, and overall email limits in the expected order", async () => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectSuccessResponse(response);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.forgotPasswordIpLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.forgotPasswordEmailCooldownLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(3, {
      limiter: mocks.forgotPasswordEmailLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    const callOrder = mocks.checkRateLimit.mock.invocationCallOrder;

    expect(callOrder[0]).toBeLessThan(callOrder[1]);
    expect(callOrder[1]).toBeLessThan(callOrder[2]);
  });

  it("uses the normalized email to create one identifier shared by both email limits", async () => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData(" User@Example.COM ")
    );

    expectSuccessResponse(response);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();
    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      EMAIL
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.forgotPasswordEmailCooldownLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(3, {
      limiter: mocks.forgotPasswordEmailLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    expect(
      mocks.createEmailIdentifier.mock.invocationCallOrder[0]
    ).toBeLessThan(mocks.checkRateLimit.mock.invocationCallOrder[1]);
  });

  it.each(RATE_LIMIT_CASES)(
    "stops when the $name rate limit rejects the request",
    async ({ limiter, expectedCalls }) => {
      mockRateLimitCheckFailure(limiter, createRateLimitExceededError());

      const response = await requestPasswordResetCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);
      expect(response.error.retryAfter).toBe(45);
      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectPasswordResetWorkNotStarted();

      if (limiter === mocks.forgotPasswordIpLimiter) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();
      }
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "stops when the $name rate limiter is unavailable",
    async ({ limiter, expectedCalls }) => {
      mockRateLimitCheckFailure(limiter, createRateLimitUnavailableError());

      const response = await requestPasswordResetCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
      expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);
      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectPasswordResetWorkNotStarted();

      if (limiter === mocks.forgotPasswordIpLimiter) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledOnce();
      }
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "returns an internal error when the $name rate-limit check throws an unexpected error",
    async ({ limiter, expectedCalls }) => {
      const rateLimitError = new Error(`Unexpected ${limiter.name} failure`);
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      mockRateLimitCheckFailure(limiter, rateLimitError);

      const response = await requestPasswordResetCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
      expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
      expect(JSON.stringify(response)).not.toContain(rateLimitError.message);
      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectPasswordResetWorkNotStarted();
      expect(consoleErrorSpy).toHaveBeenCalledOnce();
      expect(consoleErrorSpy).toHaveBeenCalledWith(rateLimitError);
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

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expectPasswordResetWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(identifierError);
  });

  it("returns the remaining password-reset cooldown after the Service completes", async () => {
    let currentTime = NOW;

    vi.spyOn(Date, "now").mockImplementation(() => currentTime);

    const cooldownResult = {
      success: true,
      limit: 1,
      remaining: 0,
      reset: NOW + 120_000,
    };

    mocks.checkRateLimit.mockImplementation(async ({ limiter }) => {
      if (limiter === mocks.forgotPasswordEmailCooldownLimiter) {
        return cooldownResult;
      }

      return {
        success: true,
        limit: 3,
        remaining: 2,
        reset: NOW + 600_000,
      };
    });

    mocks.requestPasswordResetService.mockImplementation(async () => {
      currentTime = NOW + 35_000;

      return {
        message: SUCCESS_MESSAGE,
      };
    });

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectSuccessResponse(response, SUCCESS_MESSAGE, 85);
  });
});

/*
 * ============================================================================
 * Database Connection
 * ============================================================================
 */

describe("Database connection", () => {
  it("connects only after all rate limits pass and before calling the Service", async () => {
    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectSuccessResponse(response);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);
    expect(mocks.connectDB).toHaveBeenCalledOnce();

    expect(mocks.checkRateLimit.mock.invocationCallOrder[2]).toBeLessThan(
      mocks.connectDB.mock.invocationCallOrder[0]
    );

    expect(mocks.connectDB.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.requestPasswordResetService.mock.invocationCallOrder[0]
    );
  });

  it("returns an internal error when the database connection fails", async () => {
    const databaseError = new Error("Database connection failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(3);
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.requestPasswordResetService).not.toHaveBeenCalled();

    expect(consoleErrorSpy).toHaveBeenCalledOnce();
    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });
});

/*
 * ============================================================================
 * Password-reset Request Service
 * ============================================================================
 */

describe("Password-reset request service", () => {
  it("returns the Service's public message without modifying it", async () => {
    const serviceMessage = "پیام عمومی سرویس بازیابی رمز عبور.";

    mocks.requestPasswordResetService.mockResolvedValueOnce({
      message: serviceMessage,
    });

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectSuccessResponse(response, serviceMessage);
  });

  it.each([
    { description: "an undefined result", result: undefined },
    { description: "a null result", result: null },
    { description: "a result without a message", result: {} },
    { description: "a non-string message", result: { message: 123 } },
    { description: "an empty message", result: { message: "" } },
    {
      description: "a whitespace-only message",
      result: { message: "   " },
    },
  ])(
    "returns an internal error when the Service returns $description",
    async ({ result }) => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      mocks.requestPasswordResetService.mockResolvedValueOnce(result);

      const response = await requestPasswordResetCodeAction(
        createValidFormData()
      );

      expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
      expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
      expect(JSON.stringify(response)).not.toContain(
        "Password-reset request service returned an invalid success message."
      );

      expect(mocks.connectDB).toHaveBeenCalledOnce();
      expect(mocks.requestPasswordResetService).toHaveBeenCalledOnce();
      expect(consoleErrorSpy).toHaveBeenCalledOnce();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            "Password-reset request service returned an invalid success message.",
        })
      );
    }
  );

  it("returns an internal error when the Service throws an unexpected error", async () => {
    const serviceError = new Error("Password-reset request service failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.requestPasswordResetService.mockRejectedValueOnce(serviceError);

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(JSON.stringify(response)).not.toContain(serviceError.message);

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.requestPasswordResetService).toHaveBeenCalledOnce();
    expect(consoleErrorSpy).toHaveBeenCalledOnce();
    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
  });

  it("preserves an AppError code and public message when the Service rejects", async () => {
    // Use a generic application error to test the Action's error handling.
    // This does not represent an email-delivery failure in the actual Service.
    const serviceError = new AppError(
      ERROR_CODES.USER_LIFECYCLE_CONFLICT,
      "امکان انجام این عملیات در وضعیت فعلی وجود ندارد.",
      {
        statusCode: 409,
        details: {
          reason: "service_operation_conflict",
        },
      }
    );

    mocks.requestPasswordResetService.mockRejectedValueOnce(serviceError);

    const response = await requestPasswordResetCodeAction(
      createValidFormData()
    );

    expectErrorResponse(response, ERROR_CODES.USER_LIFECYCLE_CONFLICT);

    expect(response.error.message).toBe(
      "امکان انجام این عملیات در وضعیت فعلی وجود ندارد."
    );

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.requestPasswordResetService).toHaveBeenCalledOnce();
  });
});
