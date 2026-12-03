import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

const mocks = vi.hoisted(() => ({
  getClientIpAddress: vi.fn(),

  createIpIdentifier: vi.fn(),
  createEmailIdentifier: vi.fn(),

  checkRateLimit: vi.fn(),

  verifyEmailIpLimiter: { name: "verify-email-ip-limiter" },
  verifyEmailEmailLimiter: { name: "verify-email-email-limiter" },

  connectDB: vi.fn(),
  verifyEmailService: vi.fn(),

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

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
  RedirectType: {
    replace: "replace",
  },
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/lib/rate-limit/identifiers", () => ({
  createIpIdentifier: mocks.createIpIdentifier,
  createEmailIdentifier: mocks.createEmailIdentifier,
}));

vi.mock("@/lib/rate-limit/policies", () => ({
  verifyEmailIpLimiter: mocks.verifyEmailIpLimiter,
  verifyEmailEmailLimiter: mocks.verifyEmailEmailLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/services/auth.service", () => ({
  verifyEmail: mocks.verifyEmailService,
}));

import { verifyEmailAction } from "@/app/actions/auth/verify-email";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const CLIENT_IP = "203.0.113.42";

const EMAIL = "user@example.com";
const VERIFICATION_CODE = "123456";

const IP_RATE_LIMIT_IDENTIFIER = "mock-verify-email-ip-rate-limit-identifier";

const EMAIL_RATE_LIMIT_IDENTIFIER =
  "mock-verify-email-email-rate-limit-identifier";

const REDIRECT_PATH = "/login";
const REDIRECT_TYPE = "replace";

const EMAIL_VERIFICATION_FAILED_MESSAGE =
  "در حال حاضر امکان تأیید ایمیل با اطلاعات واردشده وجود ندارد. لطفاً اطلاعات را بررسی کرده و دوباره تلاش کنید.";

const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "در حال حاضر امکان بررسی محدودیت درخواست‌ها وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.";

const INVALID_REQUEST_MESSAGE = "درخواست نامعتبر است.";
const INTERNAL_SERVER_ERROR_MESSAGE = "خطای غیرمنتظره‌ای رخ داد.";

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Create a valid email-verification FormData object.
 */
function createValidFormData({ email = EMAIL, code = VERIFICATION_CODE } = {}) {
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
async function expectVerifyEmailRedirect(formData = createValidFormData()) {
  await expect(verifyEmailAction(formData)).rejects.toBe(mocks.redirectSignal);

  expect(mocks.redirect).toHaveBeenCalledTimes(1);
  expect(mocks.redirect).toHaveBeenCalledWith(REDIRECT_PATH, REDIRECT_TYPE);
}

/**
 * Validate a failed Action response.
 *
 * A failed email-verification attempt must never trigger navigation.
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
 * Assert that a request did not reach the database or verification service.
 */
function expectVerificationWorkNotStarted() {
  expect(mocks.connectDB).not.toHaveBeenCalled();
  expect(mocks.verifyEmailService).not.toHaveBeenCalled();
}

/**
 * Create a rate-limit exceeded error.
 */
function createRateLimitError() {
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

/*
 * ============================================================================
 * Setup
 * ============================================================================
 */

beforeEach(() => {
  vi.resetAllMocks();

  // Client IP retrieval succeeds by default.
  mocks.getClientIpAddress.mockResolvedValue(CLIENT_IP);

  // Rate-limit identifier generation succeeds by default.
  mocks.createIpIdentifier.mockReturnValue(IP_RATE_LIMIT_IDENTIFIER);
  mocks.createEmailIdentifier.mockReturnValue(EMAIL_RATE_LIMIT_IDENTIFIER);

  // Both rate limits pass by default.
  mocks.checkRateLimit.mockResolvedValue({
    success: true,
  });

  // Database connection succeeds by default.
  mocks.connectDB.mockResolvedValue(undefined);

  // Email verification succeeds by default.
  mocks.verifyEmailService.mockResolvedValue(undefined);

  // Simulate the Next.js redirect control-flow error.
  mocks.redirect.mockImplementation(() => {
    throw mocks.redirectSignal;
  });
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
  it("retrieves and uses the client IP for IP-based rate limiting", async () => {
    await expectVerifyEmailRedirect();

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);
    expect(mocks.createIpIdentifier).toHaveBeenCalledTimes(1);
    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      "auth:verify-email",
      CLIENT_IP
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.verifyEmailIpLimiter,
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

    const response = await verifyEmailAction(createValidFormData());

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

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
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

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);
    expect(mocks.createIpIdentifier).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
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
    const response = await verifyEmailAction({
      email: EMAIL,
      code: VERIFICATION_CODE,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

    // IP-based rate limiting intentionally occurs before FormData validation.
    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expectVerificationWorkNotStarted();
  });

  it.each(["email", "code"])("rejects a missing %s field", async (field) => {
    const formData = createValidFormData();
    formData.delete(field);

    const response = await verifyEmailAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty(field);

    // Invalid input must be rejected before email-based limiting.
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

      const response = await verifyEmailAction(formData);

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

    const response = await verifyEmailAction(formData);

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

      const response = await verifyEmailAction(formData);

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

    const response = await verifyEmailAction(formData);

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

    await expectVerifyEmailRedirect(formData);

    expect(mocks.verifyEmailService).toHaveBeenCalledWith({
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
    await expectVerifyEmailRedirect();

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.verifyEmailIpLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.verifyEmailEmailLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.checkRateLimit.mock.invocationCallOrder[1]
    );
  });

  it("uses the normalized email to create the email-based rate-limit identifier", async () => {
    const formData = createValidFormData({
      email: " User@Example.COM ",
    });

    await expectVerifyEmailRedirect(formData);

    expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      "auth:verify-email",
      EMAIL
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.verifyEmailEmailLimiter,
      identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
    });
  });

  it("stops when the IP-based rate limit rejects the request", async () => {
    mocks.checkRateLimit.mockRejectedValueOnce(createRateLimitError());

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(response.error.retryAfter).toBe(45);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
    expectVerificationWorkNotStarted();
  });

  it("stops when the email-based rate limit rejects the request", async () => {
    mocks.checkRateLimit
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce(createRateLimitError());

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(response.error.retryAfter).toBe(45);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);
    expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
    expectVerificationWorkNotStarted();
  });

  it.each([
    { limiterType: "IP", expectedCalls: 1 },
    { limiterType: "email", expectedCalls: 2 },
  ])(
    "stops verification when the $limiterType rate limiter is unavailable",
    async ({ limiterType, expectedCalls }) => {
      const rateLimitError = createRateLimitUnavailableError();

      if (limiterType === "IP") {
        mocks.checkRateLimit.mockRejectedValueOnce(rateLimitError);
      } else {
        mocks.checkRateLimit
          .mockResolvedValueOnce({ success: true })
          .mockRejectedValueOnce(rateLimitError);
      }

      const response = await verifyEmailAction(createValidFormData());

      expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
      expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

      // Internal limiter details must not be exposed.
      expect(response.error).not.toHaveProperty("details");

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);
      expectVerificationWorkNotStarted();

      if (limiterType === "IP") {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
      }
    }
  );

  it.each([
    {
      limiterType: "IP",
      expectedCalls: 1,
    },
    {
      limiterType: "email",
      expectedCalls: 2,
    },
  ])(
    "returns an internal error when the $limiterType rate limiter throws an unexpected error",
    async ({ limiterType, expectedCalls }) => {
      const rateLimitError = new Error(
        `Unexpected ${limiterType} rate limiter failure`
      );

      const consoleErrorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      if (limiterType === "IP") {
        mocks.checkRateLimit.mockRejectedValueOnce(rateLimitError);
      } else {
        mocks.checkRateLimit
          .mockResolvedValueOnce({ success: true })
          .mockRejectedValueOnce(rateLimitError);
      }

      const response = await verifyEmailAction(createValidFormData());

      expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

      expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

      expect(response.error).not.toHaveProperty("details");

      expect(JSON.stringify(response)).not.toContain(rateLimitError.message);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(expectedCalls);

      if (limiterType === "IP") {
        expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();
      } else {
        expect(mocks.createEmailIdentifier).toHaveBeenCalledTimes(1);
      }

      // Neither failure may allow verification work to continue.
      expectVerificationWorkNotStarted();

      expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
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

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    // IP limiting succeeds, but email limiting cannot be invoked.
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
  it("returns an internal error when connecting to the database fails", async () => {
    const databaseError = new Error("Database connection failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);
    expect(mocks.connectDB).toHaveBeenCalledTimes(1);
    expect(mocks.verifyEmailService).not.toHaveBeenCalled();

    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });
});

/*
 * ============================================================================
 * Email Verification Service
 * ============================================================================
 */

describe("Email verification service", () => {
  it.each([
    {
      description: "a missing user",
      code: ERROR_CODES.USER_NOT_FOUND,
    },
    {
      description: "an already verified email",
      code: ERROR_CODES.EMAIL_ALREADY_VERIFIED,
    },
    {
      description: "a forbidden account state",
      code: ERROR_CODES.FORBIDDEN,
    },
    {
      description: "a missing verification code",
      code: ERROR_CODES.VERIFICATION_CODE_NOT_FOUND,
    },
    {
      description: "an invalid verification code",
      code: ERROR_CODES.INVALID_VERIFICATION_CODE,
    },
  ])("returns a generic error response for $description", async ({ code }) => {
    const internalMessage = `Internal verification failure for ${EMAIL} with code ${VERIFICATION_CODE}.`;

    const serviceError = new AppError(code, internalMessage, {
      statusCode: 400,
      details: {
        email: EMAIL,
        verificationCode: VERIFICATION_CODE,
      },
    });

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    mocks.verifyEmailService.mockRejectedValueOnce(serviceError);

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.EMAIL_VERIFICATION_FAILED);

    expect(response).toEqual({
      success: false,
      error: {
        code: ERROR_CODES.EMAIL_VERIFICATION_FAILED,
        message: EMAIL_VERIFICATION_FAILED_MESSAGE,
        fieldErrors: {},
        formErrors: [],
      },
    });

    // No account or verification-code information may reach the client.
    expect(JSON.stringify(response)).not.toContain(EMAIL);
    expect(JSON.stringify(response)).not.toContain(VERIFICATION_CODE);
    expect(JSON.stringify(response)).not.toContain(internalMessage);

    // The internal log contains only the event name and stable error code.
    expect(consoleWarnSpy).toHaveBeenCalledTimes(1);
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      "Email verification attempt rejected.",
      {
        event: "auth.email_verification.rejected",
        errorCode: code,
      }
    );

    expect(mocks.verifyEmailService).toHaveBeenCalledTimes(1);
  });

  it("preserves non-hidden AppError responses", async () => {
    const serviceError = new AppError(
      ERROR_CODES.VERIFICATION_CODE_EXPIRED,
      "کد تأیید منقضی شده است.",
      {
        statusCode: 400,
        details: {
          reason: "expired",
        },
      }
    );

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    mocks.verifyEmailService.mockRejectedValueOnce(serviceError);

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.VERIFICATION_CODE_EXPIRED);
    expect(response.error.message).toBe("کد تأیید منقضی شده است.");

    // Action responses intentionally omit arbitrary internal details.
    expect(response.error).not.toHaveProperty("details");
    expect(consoleWarnSpy).not.toHaveBeenCalled();
  });

  it("does not hide a non-AppError even when it has a hidden error code", async () => {
    const serviceError = Object.assign(new Error("Unexpected service error"), {
      code: ERROR_CODES.USER_NOT_FOUND,
    });

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    mocks.verifyEmailService.mockRejectedValueOnce(serviceError);

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
    expect(consoleWarnSpy).not.toHaveBeenCalled();
  });

  it("returns an internal error when the verification service throws an unexpected error", async () => {
    const serviceError = new Error("Email verification service failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    mocks.verifyEmailService.mockRejectedValueOnce(serviceError);

    const response = await verifyEmailAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.verifyEmailService).toHaveBeenCalledTimes(1);
    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
    expect(consoleWarnSpy).not.toHaveBeenCalled();
  });
});

/*
 * ============================================================================
 * Successful Email Verification and Redirect
 * ============================================================================
 */

describe("Successful email verification and redirect", () => {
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
    "normalizes the email and $description before calling the service",
    async ({ submittedCode }) => {
      const formData = createValidFormData({
        email: " User@Example.COM ",
        code: submittedCode,
      });

      await expectVerifyEmailRedirect(formData);

      expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
        "auth:verify-email",
        EMAIL
      );

      expect(mocks.verifyEmailService).toHaveBeenCalledTimes(1);
      expect(mocks.verifyEmailService).toHaveBeenCalledWith({
        email: EMAIL,
        code: VERIFICATION_CODE,
      });

      expect(mocks.connectDB).toHaveBeenCalledTimes(1);
      expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

      expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
        "auth:verify-email",
        CLIENT_IP
      );

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);
      expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
        limiter: mocks.verifyEmailIpLimiter,
        identifier: IP_RATE_LIMIT_IDENTIFIER,
      });
      expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
        limiter: mocks.verifyEmailEmailLimiter,
        identifier: EMAIL_RATE_LIMIT_IDENTIFIER,
      });

      // Verify the full sequence from IP lookup through successful redirect.
      const callOrder = [
        mocks.getClientIpAddress.mock.invocationCallOrder[0],
        mocks.createIpIdentifier.mock.invocationCallOrder[0],
        mocks.checkRateLimit.mock.invocationCallOrder[0],
        mocks.createEmailIdentifier.mock.invocationCallOrder[0],
        mocks.checkRateLimit.mock.invocationCallOrder[1],
        mocks.connectDB.mock.invocationCallOrder[0],
        mocks.verifyEmailService.mock.invocationCallOrder[0],
        mocks.redirect.mock.invocationCallOrder[0],
      ];

      expect(callOrder.every(Number.isInteger)).toBe(true);
      expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
    }
  );
});
