import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
import { PASSWORD_RESET_TOKEN_TTL_SECONDS } from "@/constants/auth";

import {
  PASSWORD_RESET_TOKEN_COOKIE_NAME,
  PASSWORD_RESET_TOKEN_COOKIE_OPTIONS,
} from "@/lib/auth/password-reset-cookie";

import AppError from "@/lib/errors/AppError";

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

  verifyPasswordResetLimiter: {
    name: "verify-password-reset-limiter",
  },

  connectDB: vi.fn(),
  verifyPasswordResetCodeService: vi.fn(),

  cookies: vi.fn(),

  cookieStore: {
    set: vi.fn(),
  },

  redirect: vi.fn(),
  redirectSignal: new Error("Mocked Next.js redirect"),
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
  verifyPasswordResetLimiter: mocks.verifyPasswordResetLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/services/auth.service", () => ({
  verifyPasswordResetCode: mocks.verifyPasswordResetCodeService,
}));

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  RedirectType: {
    replace: "replace",
  },
}));

import { verifyResetCodeAction } from "@/app/actions/auth/verify-reset-code";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const CLIENT_IP = "203.0.113.42";

const EMAIL = "user@example.com";
const SUBMITTED_EMAIL = " User@Example.COM ";

const VERIFICATION_CODE = "123456";

const RESET_TOKEN = "mock.signed.password-reset.token";

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:verify-password-reset";

const IP_RATE_LIMIT_IDENTIFIER =
  "mock-verify-password-reset-ip-rate-limit-identifier";

const EMAIL_RATE_LIMIT_IDENTIFIER =
  "mock-verify-password-reset-email-rate-limit-identifier";

const REDIRECT_PATH = "/reset-password";
const REDIRECT_TYPE = "replace";

const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "در حال حاضر امکان بررسی محدودیت درخواست‌ها وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.";

const INVALID_REQUEST_MESSAGE = "درخواست نامعتبر است.";

const INTERNAL_SERVER_ERROR_MESSAGE = "خطای غیرمنتظره‌ای رخ داد.";

const INVALID_RESET_CODE_MESSAGE =
  "کد بازیابی نامعتبر است یا منقضی شده است. لطفاً کد جدید درخواست کنید.";

const EXPIRED_RESET_CODE_MESSAGE =
  "کد بازیابی رمز عبور منقضی شده است. لطفاً کد جدید درخواست کنید.";

const INVALID_SERVICE_TOKEN_MESSAGE =
  "Password-reset verification service returned an invalid reset token.";

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Create a valid password-reset verification FormData object.
 */
function createValidFormData({
  email = SUBMITTED_EMAIL,
  code = VERIFICATION_CODE,
} = {}) {
  const formData = new FormData();

  formData.set("email", email);
  formData.set("code", code);

  return formData;
}

/**
 * Simulate the Next.js redirect control flow.
 *
 * The real redirect() throws a framework-managed control-flow error.
 */
async function expectResetPasswordRedirect(formData = createValidFormData()) {
  await expect(verifyResetCodeAction(formData)).rejects.toBe(
    mocks.redirectSignal
  );

  expect(mocks.redirect).toHaveBeenCalledTimes(1);

  expect(mocks.redirect).toHaveBeenCalledWith(REDIRECT_PATH, REDIRECT_TYPE);
}

/**
 * Validate a failed Action response.
 *
 * A failed verification must never trigger navigation.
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

  expect(mocks.redirect).not.toHaveBeenCalled();
}

/**
 * Assert that no reset-token cookie has been created.
 */
function expectNoResetTokenCookie() {
  expect(mocks.cookies).not.toHaveBeenCalled();

  expect(mocks.cookieStore.set).not.toHaveBeenCalled();
}

/**
 * Assert that the request did not reach database or Service operations.
 */
function expectVerificationWorkNotStarted() {
  expect(mocks.connectDB).not.toHaveBeenCalled();

  expect(mocks.verifyPasswordResetCodeService).not.toHaveBeenCalled();

  expectNoResetTokenCookie();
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
 * Make a specific rate-limit check reject the request.
 *
 * The Action uses the same Policy for IP and email limits.
 * Therefore, the failing check is selected by its call order.
 *
 * @param {number} callNumber One-based checkRateLimit call number.
 * @param {Error} error Error to throw.
 */
function mockRateLimitFailureAtCall(callNumber, error) {
  if (callNumber === 1) {
    mocks.checkRateLimit.mockRejectedValueOnce(error);
    return;
  }

  if (callNumber === 2) {
    mocks.checkRateLimit
      .mockResolvedValueOnce({
        success: true,
      })
      .mockRejectedValueOnce(error);

    return;
  }

  throw new Error(`Unsupported rate-limit call number: ${callNumber}`);
}

/*
 * ============================================================================
 * Rate-limit Test Cases
 * ============================================================================
 */

const RATE_LIMIT_CASES = [
  {
    name: "IP",
    callNumber: 1,
    expectedCalls: 1,
  },
  {
    name: "email",
    callNumber: 2,
    expectedCalls: 2,
  },
];

const SERVICE_ERROR_CASES = [
  {
    description: "an invalid or missing reset code",
    code: ERROR_CODES.PASSWORD_RESET_CODE_INVALID,
    message: INVALID_RESET_CODE_MESSAGE,
  },
  {
    description: "an expired reset code",
    code: ERROR_CODES.PASSWORD_RESET_CODE_EXPIRED,
    message: EXPIRED_RESET_CODE_MESSAGE,
  },
];

const INVALID_SERVICE_RESULT_CASES = [
  {
    description: "an undefined Service result",
    result: undefined,
  },
  {
    description: "a null Service result",
    result: null,
  },
  {
    description: "a result without resetToken",
    result: {},
  },
  {
    description: "an empty resetToken",
    result: {
      resetToken: "",
    },
  },
  {
    description: "a whitespace-only resetToken",
    result: {
      resetToken: "   ",
    },
  },
  {
    description: "a non-string resetToken",
    result: {
      resetToken: 123456,
    },
  },
  {
    description: "a null resetToken",
    result: {
      resetToken: null,
    },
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
  });

  // Database connection succeeds by default.
  mocks.connectDB.mockResolvedValue(undefined);

  // Service returns a valid reset token by default.
  mocks.verifyPasswordResetCodeService.mockResolvedValue({
    resetToken: RESET_TOKEN,
  });

  // Cookie access succeeds by default.
  mocks.cookies.mockResolvedValue(mocks.cookieStore);

  // Simulate the Next.js redirect control-flow error.
  mocks.redirect.mockImplementation(() => {
    throw mocks.redirectSignal;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

/*
 * ============================================================================
 * Client IP Dependency
 * ============================================================================
 */

describe("Client IP dependency", () => {
  it("retrieves and uses the client IP for IP-based rate limiting", async () => {
    await expectResetPasswordRedirect();

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.verifyPasswordResetLimiter,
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

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);

    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it("returns an internal error when retrieving the client IP throws an unexpected error", async () => {
    const helperError = new Error("Client IP helper failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getClientIpAddress.mockRejectedValueOnce(helperError);

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();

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

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();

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
    const response = await verifyResetCodeAction({
      email: EMAIL,
      code: VERIFICATION_CODE,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

    // IP-based limiting intentionally happens before FormData validation.
    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it.each(["email", "code"])("rejects a missing %s field", async (field) => {
    const formData = createValidFormData();

    formData.delete(field);

    const response = await verifyResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty(field);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it.each(["email", "code"])(
    "rejects duplicate values for the %s field",
    async (field) => {
      const formData = createValidFormData();

      formData.append(
        field,
        field === "email" ? "another@example.com" : "654321"
      );

      expect(formData.getAll(field)).toHaveLength(2);

      const response = await verifyResetCodeAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

      expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

      expectVerificationWorkNotStarted();
    }
  );

  it.each(["email", "code"])("rejects an empty %s field", async (field) => {
    const formData = createValidFormData();

    formData.set(field, "");

    const response = await verifyResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty(field);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it.each([
    {
      field: "email",
      value: "   ",
    },
    {
      field: "code",
      value: "   ",
    },
  ])("rejects a whitespace-only $field field", async ({ field, value }) => {
    const formData = createValidFormData();

    formData.set(field, value);

    const response = await verifyResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toHaveProperty(field);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it.each(["email", "code"])(
    "rejects a File value for the %s field",
    async (field) => {
      const formData = createValidFormData();

      formData.set(
        field,
        new Blob(["unexpected-value"], {
          type: "text/plain",
        }),
        "unexpected.txt"
      );

      const response = await verifyResetCodeAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

      expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

      expectVerificationWorkNotStarted();
    }
  );

  it("rejects an invalid email and malformed verification code", async () => {
    const formData = createValidFormData({
      email: "invalid-email",
      code: "1234",
    });

    const response = await verifyResetCodeAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toMatchObject({
      email: expect.any(Array),
      code: expect.any(Array),
    });

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it("ignores unsupported FormData fields", async () => {
    const formData = createValidFormData();

    formData.set("role", "ADMIN");
    formData.set("isAdmin", "true");
    formData.set("unexpectedField", "unexpected-value");

    await expectResetPasswordRedirect(formData);

    expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledWith({
      email: EMAIL,
      code: VERIFICATION_CODE,
    });
  });
});

/*
 * ============================================================================
 * Rate Limiting
 * ============================================================================
 */

describe("Rate limiting", () => {
  it("checks IP and email limits in the expected order", async () => {
    await expectResetPasswordRedirect();

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);

    // The same Policy is used with two independent identifiers.
    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.verifyPasswordResetLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.verifyPasswordResetLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    const callOrder = mocks.checkRateLimit.mock.invocationCallOrder;

    expect(callOrder[0]).toBeLessThan(callOrder[1]);
  });

  it("uses the normalized email to create the email-based rate-limit identifier", async () => {
    const formData = createValidFormData({
      email: SUBMITTED_EMAIL,
    });

    await expectResetPasswordRedirect(formData);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      EMAIL
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.verifyPasswordResetLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });
  });

  it.each([
    {
      description: "Persian digits",
      submittedCode: " ۱۲۳۴۵۶ ",
    },
    {
      description: "Arabic-Indic digits",
      submittedCode: " ١٢٣٤٥٦ ",
    },
  ])(
    "normalizes the email and $description before calling the Service",
    async ({ submittedCode }) => {
      const formData = createValidFormData({
        email: SUBMITTED_EMAIL,
        code: submittedCode,
      });

      await expectResetPasswordRedirect(formData);

      expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
        RATE_LIMIT_IDENTIFIER_PREFIX,
        EMAIL
      );

      expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledTimes(1);

      expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledWith({
        email: EMAIL,
        code: VERIFICATION_CODE,
      });
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "stops when the $name rate limit rejects the request",
    async ({ callNumber, expectedCalls }) => {
      mockRateLimitFailureAtCall(callNumber, createRateLimitExceededError());

      const response = await verifyResetCodeAction(createValidFormData());

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);

      expect(response.error.retryAfter).toBe(45);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectVerificationWorkNotStarted();

      if (callNumber === 1) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
      }
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "stops when the $name rate limiter is unavailable",
    async ({ callNumber, expectedCalls }) => {
      mockRateLimitFailureAtCall(callNumber, createRateLimitUnavailableError());

      const response = await verifyResetCodeAction(createValidFormData());

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);

      expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

      // Internal limiter details must not be exposed.
      expect(response.error).not.toHaveProperty("details");

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectVerificationWorkNotStarted();

      if (callNumber === 1) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
      }
    }
  );

  it.each(RATE_LIMIT_CASES)(
    "returns an internal error when the $name limiter throws an unexpected error",
    async ({ callNumber, expectedCalls }) => {
      const rateLimitError = new Error("Unexpected rate limiter failure");

      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      mockRateLimitFailureAtCall(callNumber, rateLimitError);

      const response = await verifyResetCodeAction(createValidFormData());

      expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

      expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

      expect(response.error).not.toHaveProperty("details");

      expect(JSON.stringify(response)).not.toContain(rateLimitError.message);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      expectVerificationWorkNotStarted();

      expect(consoleErrorSpy).toHaveBeenCalledWith(rateLimitError);

      if (callNumber === 1) {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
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

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    // IP limiting succeeds, but email limiting cannot be constructed.
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);

    expectVerificationWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(identifierError);
  });
});

/*
 * ============================================================================
 * Database Connection
 * ============================================================================
 */

describe("Database connection", () => {
  it("connects to the database only after both rate limits pass", async () => {
    await expectResetPasswordRedirect();

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);

    expect(mocks.connectDB).toHaveBeenCalledTimes(1);

    expect(mocks.checkRateLimit.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.connectDB.mock.invocationCallOrder[0]
    );

    expect(mocks.connectDB.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.verifyPasswordResetCodeService.mock.invocationCallOrder[0]
    );
  });

  it("returns an internal error when the database connection fails", async () => {
    const databaseError = new Error("Database connection failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);

    expect(mocks.connectDB).toHaveBeenCalledTimes(1);

    expect(mocks.verifyPasswordResetCodeService).not.toHaveBeenCalled();

    expectNoResetTokenCookie();

    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });
});

/*
 * ============================================================================
 * Password Reset Verification Service
 * ============================================================================
 */

describe("Password reset verification service", () => {
  it.each(SERVICE_ERROR_CASES)(
    "returns the Service error for $description",
    async ({ code, message }) => {
      const serviceError = new AppError(code, message, {
        statusCode: 400,
        details: {
          email: EMAIL,
          verificationCode: VERIFICATION_CODE,
        },
      });

      mocks.verifyPasswordResetCodeService.mockRejectedValueOnce(serviceError);

      const response = await verifyResetCodeAction(createValidFormData());

      expectErrorResponse(response, code);

      expect(response.error.message).toBe(message);

      // Internal Service details must not reach the Client.
      expect(response.error).not.toHaveProperty("details");

      expect(JSON.stringify(response)).not.toContain(EMAIL);

      expect(JSON.stringify(response)).not.toContain(VERIFICATION_CODE);

      expect(mocks.connectDB).toHaveBeenCalledTimes(1);

      expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledTimes(1);

      expectNoResetTokenCookie();
    }
  );

  it("returns an internal error when the Service throws an unexpected error", async () => {
    const serviceError = new Error("Password reset verification failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.verifyPasswordResetCodeService.mockRejectedValueOnce(serviceError);

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(JSON.stringify(response)).not.toContain(serviceError.message);

    expect(mocks.connectDB).toHaveBeenCalledTimes(1);

    expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledTimes(1);

    expectNoResetTokenCookie();

    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
  });

  it.each(INVALID_SERVICE_RESULT_CASES)(
    "rejects $description",
    async ({ result }) => {
      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      mocks.verifyPasswordResetCodeService.mockResolvedValueOnce(result);

      const response = await verifyResetCodeAction(createValidFormData());

      expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

      expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

      // The internal Service-contract error must never reach the Client.
      expect(JSON.stringify(response)).not.toContain(
        INVALID_SERVICE_TOKEN_MESSAGE
      );

      expect(mocks.connectDB).toHaveBeenCalledTimes(1);

      expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledTimes(1);

      expectNoResetTokenCookie();

      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Error",
          message: INVALID_SERVICE_TOKEN_MESSAGE,
        })
      );
    }
  );
});

/*
 * ============================================================================
 * Reset Token Cookie
 * ============================================================================
 */

describe("Reset token cookie", () => {
  it("stores the reset token using the shared cookie configuration", async () => {
    await expectResetPasswordRedirect();

    expect(mocks.cookies).toHaveBeenCalledTimes(1);

    expect(mocks.cookieStore.set).toHaveBeenCalledTimes(1);

    const [cookieName, resetToken, cookieOptions] =
      mocks.cookieStore.set.mock.calls[0];

    expect(cookieName).toBe(PASSWORD_RESET_TOKEN_COOKIE_NAME);

    expect(resetToken).toBe(RESET_TOKEN);

    // Verify that the Action uses the shared cookie configuration.
    expect(cookieOptions).toBe(PASSWORD_RESET_TOKEN_COOKIE_OPTIONS);

    // Verify the actual options passed to cookieStore.set().
    expect(cookieOptions).toEqual({
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/reset-password",
      maxAge: PASSWORD_RESET_TOKEN_TTL_SECONDS,
    });
  });

  it("stores the cookie only after the Service successfully issues a token", async () => {
    await expectResetPasswordRedirect();

    expect(
      mocks.verifyPasswordResetCodeService.mock.invocationCallOrder[0]
    ).toBeLessThan(mocks.cookies.mock.invocationCallOrder[0]);

    expect(mocks.cookies.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.cookieStore.set.mock.invocationCallOrder[0]
    );
  });

  it("returns an internal error when accessing the Cookie store fails", async () => {
    const cookieError = new Error("Cookie store access failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.cookies.mockRejectedValueOnce(cookieError);

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledTimes(1);

    expect(mocks.cookies).toHaveBeenCalledTimes(1);

    expect(mocks.cookieStore.set).not.toHaveBeenCalled();

    expect(consoleErrorSpy).toHaveBeenCalledWith(cookieError);
  });

  it("returns an internal error when setting the reset token cookie fails", async () => {
    const cookieError = new Error("Reset token cookie could not be set");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.cookieStore.set.mockImplementationOnce(() => {
      throw cookieError;
    });

    const response = await verifyResetCodeAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledTimes(1);

    expect(mocks.cookies).toHaveBeenCalledTimes(1);

    expect(mocks.cookieStore.set).toHaveBeenCalledTimes(1);

    expect(consoleErrorSpy).toHaveBeenCalledWith(cookieError);
  });

  it("enables the Secure flag in production", async () => {
    vi.stubEnv("NODE_ENV", "production");

    vi.resetModules();

    try {
      const { PASSWORD_RESET_TOKEN_COOKIE_OPTIONS: productionCookieOptions } =
        await import("@/lib/auth/password-reset-cookie");

      expect(productionCookieOptions.secure).toBe(true);
    } finally {
      vi.resetModules();
    }
  });
});

/*
 * ============================================================================
 * Successful Password Reset Code Verification and Redirect
 * ============================================================================
 */

describe("Successful password reset code verification and redirect", () => {
  it("stores the reset token before redirecting to the password-reset page", async () => {
    await expectResetPasswordRedirect();

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      EMAIL
    );

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);

    expect(mocks.connectDB).toHaveBeenCalledTimes(1);

    expect(mocks.verifyPasswordResetCodeService).toHaveBeenCalledWith({
      email: EMAIL,
      code: VERIFICATION_CODE,
    });

    expect(mocks.cookieStore.set).toHaveBeenCalledWith(
      PASSWORD_RESET_TOKEN_COOKIE_NAME,
      RESET_TOKEN,
      PASSWORD_RESET_TOKEN_COOKIE_OPTIONS
    );

    // Verify the complete execution sequence.
    const callOrder = [
      mocks.getClientIpAddress.mock.invocationCallOrder[0],
      mocks.createIpIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[0],
      mocks.createEmailIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[1],
      mocks.connectDB.mock.invocationCallOrder[0],
      mocks.verifyPasswordResetCodeService.mock.invocationCallOrder[0],
      mocks.cookies.mock.invocationCallOrder[0],
      mocks.cookieStore.set.mock.invocationCallOrder[0],
      mocks.redirect.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);

    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });
});
