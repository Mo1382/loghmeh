import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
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
  checkRateLimit: vi.fn(),

  resetPasswordLimiter: {
    name: "reset-password-limiter",
  },

  connectDB: vi.fn(),
  resetPasswordService: vi.fn(),

  cookies: vi.fn(),
  cookieStore: {
    get: vi.fn(),
    set: vi.fn(),
  },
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
}));

vi.mock("@/lib/rate-limit/policies", () => ({
  resetPasswordLimiter: mocks.resetPasswordLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/services/auth.service", () => ({
  resetPassword: mocks.resetPasswordService,
}));

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}));

import { resetPasswordAction } from "@/app/actions/auth/reset-password";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const CLIENT_IP = "203.0.113.42";
const NEW_PASSWORD = "StrongPassword123!";
const CONFIRM_PASSWORD = NEW_PASSWORD;
const RESET_TOKEN = "mock.signed.password-reset.token";

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:reset-password";
const IP_RATE_LIMIT_IDENTIFIER = "mock-reset-password-ip-rate-limit-identifier";

const INVALID_REQUEST_MESSAGE = "درخواست نامعتبر است.";
const INVALID_RESET_TOKEN_MESSAGE =
  "نشست بازیابی رمز عبور معتبر نیست. لطفاً فرایند بازیابی رمز عبور را از ابتدا انجام دهید.";
const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "در حال حاضر امکان بررسی محدودیت درخواست‌ها وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.";
const INTERNAL_SERVER_ERROR_MESSAGE = "خطای غیرمنتظره‌ای رخ داد.";

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/** Create a valid password-reset FormData object. */
function createValidFormData({
  newPassword = NEW_PASSWORD,
  confirmPassword = CONFIRM_PASSWORD,
} = {}) {
  const formData = new FormData();
  formData.set("newPassword", newPassword);
  formData.set("confirmPassword", confirmPassword);
  return formData;
}

/** Validate the standard successful Action response. */
async function expectResetPasswordSuccess(formData = createValidFormData()) {
  const response = await resetPasswordAction(formData);

  expect(response).toEqual({
    success: true,
    data: null,
    message: null,
  });

  return response;
}

/** Validate a standard failed Action response. */
function expectErrorResponse(response, code) {
  expect(response).toMatchObject({
    success: false,
    error: {
      code,
      message: expect.any(String),
      fieldErrors: expect.any(Object),
      formErrors: expect.any(Array),
    },
  });

  // Internal error details must not be exposed to the Client Component.
  expect(response.error).not.toHaveProperty("details");
}

/** Assert that the request did not reach the database or the Service. */
function expectPasswordResetWorkNotStarted() {
  expect(mocks.connectDB).not.toHaveBeenCalled();
  expect(mocks.resetPasswordService).not.toHaveBeenCalled();
}

/** Create a rate-limit exceeded error. */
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

/** Create a rate-limit infrastructure error. */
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

/** Assert that the Action did not attempt to modify the reset cookie. */
function expectResetTokenCookiePreserved() {
  expect(mocks.cookieStore.set).not.toHaveBeenCalled();
}

/** Assert that the Action expires the cookie using its shared attributes. */
function expectResetTokenCookieCleared() {
  expect(mocks.cookieStore.set).toHaveBeenCalledOnce();

  expect(mocks.cookieStore.set).toHaveBeenCalledWith(
    PASSWORD_RESET_TOKEN_COOKIE_NAME,
    "",
    {
      ...PASSWORD_RESET_TOKEN_COOKIE_OPTIONS,
      maxAge: 0,
      expires: new Date(0),
    }
  );
}

/*
 * ============================================================================
 * Reset Authorization Error Cases
 * ============================================================================
 */

const INVALID_RESET_AUTHORIZATION_CASES = [
  {
    description: "an invalid reset token",
    code: ERROR_CODES.PASSWORD_RESET_CODE_INVALID,
  },
  {
    description: "an expired reset token",
    code: ERROR_CODES.PASSWORD_RESET_TOKEN_EXPIRED,
  },
  {
    description: "a missing user",
    code: ERROR_CODES.USER_NOT_FOUND,
  },
  {
    description: "an ineligible account",
    code: ERROR_CODES.FORBIDDEN,
  },
  {
    description: "a session-version limit error",
    code: ERROR_CODES.SESSION_VERSION_LIMIT_REACHED,
  },
];

/*
 * ============================================================================
 * Setup
 * ============================================================================
 */

beforeEach(() => {
  vi.resetAllMocks();

  mocks.getClientIpAddress.mockResolvedValue(CLIENT_IP);
  mocks.createIpIdentifier.mockReturnValue(IP_RATE_LIMIT_IDENTIFIER);

  mocks.checkRateLimit.mockResolvedValue({
    success: true,
    limit: 5,
    remaining: 4,
    reset: Date.now() + 600_000,
  });

  mocks.connectDB.mockResolvedValue(undefined);
  mocks.resetPasswordService.mockResolvedValue({
    id: "507f1f77bcf86cd799439011",
  });

  mocks.cookies.mockResolvedValue(mocks.cookieStore);
  mocks.cookieStore.get.mockReturnValue({ value: RESET_TOKEN });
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
    await expectResetPasswordSuccess();

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );
    expect(mocks.checkRateLimit).toHaveBeenCalledWith({
      limiter: mocks.resetPasswordLimiter,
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

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);
    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
  });

  it("returns an internal error when retrieving the client IP throws unexpectedly", async () => {
    const helperError = new Error("Client IP helper failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getClientIpAddress.mockRejectedValueOnce(helperError);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(JSON.stringify(response)).not.toContain(helperError.message);
    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.cookies).not.toHaveBeenCalled();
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

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
    expect(consoleErrorSpy).toHaveBeenCalledWith(identifierError);
  });
});

/*
 * ============================================================================
 * Rate Limiting
 * ============================================================================
 */

describe("Rate limiting", () => {
  it("uses the reset-password IP limiter and its dedicated identifier", async () => {
    await expectResetPasswordSuccess();

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.checkRateLimit).toHaveBeenCalledWith({
      limiter: mocks.resetPasswordLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });
  });

  it("stops before reading the Cookie when the IP limit is exceeded", async () => {
    mocks.checkRateLimit.mockRejectedValueOnce(createRateLimitExceededError());

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(response.error.retryAfter).toBe(45);
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.cookieStore.get).not.toHaveBeenCalled();
    expectResetTokenCookiePreserved();
    expectPasswordResetWorkNotStarted();
  });

  it("stops before reading the Cookie when the rate-limit service is unavailable", async () => {
    mocks.checkRateLimit.mockRejectedValueOnce(
      createRateLimitUnavailableError()
    );

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);
    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.cookieStore.get).not.toHaveBeenCalled();
    expectResetTokenCookiePreserved();
    expectPasswordResetWorkNotStarted();
  });

  it("returns an internal error when the rate-limit check fails unexpectedly", async () => {
    const rateLimitError = new Error("Unexpected rate-limit failure");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.checkRateLimit.mockRejectedValueOnce(rateLimitError);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.cookies).not.toHaveBeenCalled();
    expect(mocks.cookieStore.get).not.toHaveBeenCalled();
    expectResetTokenCookiePreserved();
    expectPasswordResetWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(rateLimitError);
  });
});

/*
 * ============================================================================
 * FormData Extraction and Validation
 * ============================================================================
 */

describe("FormData extraction and validation", () => {
  it("rejects a non-FormData input", async () => {
    const response = await resetPasswordAction({
      newPassword: NEW_PASSWORD,
      confirmPassword: CONFIRM_PASSWORD,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

    // IP-based limiting intentionally happens before FormData validation.
    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
  });

  it.each(["newPassword", "confirmPassword"])(
    "rejects a missing %s field",
    async (field) => {
      const formData = createValidFormData();
      formData.delete(field);

      const response = await resetPasswordAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
      expect(response.error.fieldErrors).toHaveProperty(field);
      expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
      expect(mocks.cookies).not.toHaveBeenCalled();
      expectPasswordResetWorkNotStarted();
    }
  );

  it.each(["newPassword", "confirmPassword"])(
    "rejects duplicate %s values",
    async (field) => {
      const formData = createValidFormData();
      formData.append(field, "AnotherPassword123!");

      expect(formData.getAll(field)).toHaveLength(2);

      const response = await resetPasswordAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
      expect(response.error.fieldErrors).toHaveProperty(field);
      expect(mocks.cookies).not.toHaveBeenCalled();
      expectPasswordResetWorkNotStarted();
    }
  );

  it.each([
    {
      description: "an empty new password",
      newPassword: "",
      expectedField: "newPassword",
    },
    {
      description: "a password shorter than the minimum length",
      newPassword: "short",
      expectedField: "newPassword",
    },
    {
      description: "a password longer than the maximum length",
      newPassword: "A".repeat(129),
      expectedField: "newPassword",
    },
    {
      description: "a password exceeding bcrypt's UTF-8 byte limit",
      newPassword: "é".repeat(37),
      expectedField: "newPassword",
    },
  ])("rejects $description", async ({ newPassword, expectedField }) => {
    const response = await resetPasswordAction(
      createValidFormData({ newPassword, confirmPassword: newPassword })
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty(expectedField);
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
  });

  it("accepts a password at bcrypt's exact 72-byte UTF-8 limit", async () => {
    const passwordAtByteLimit = "é".repeat(36);

    await expectResetPasswordSuccess(
      createValidFormData({
        newPassword: passwordAtByteLimit,
        confirmPassword: passwordAtByteLimit,
      })
    );

    expect(mocks.resetPasswordService).toHaveBeenCalledWith({
      resetToken: RESET_TOKEN,
      newPassword: passwordAtByteLimit,
    });
  });

  it.each([
    {
      description: "an empty confirmation password",
      confirmPassword: "",
    },
    {
      description: "a confirmation password longer than the maximum length",
      confirmPassword: "A".repeat(129),
    },
  ])("rejects $description", async ({ confirmPassword }) => {
    const response = await resetPasswordAction(
      createValidFormData({ confirmPassword })
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("confirmPassword");
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
  });

  it("rejects passwords that do not match", async () => {
    const response = await resetPasswordAction(
      createValidFormData({ confirmPassword: "DifferentPassword123!" })
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("confirmPassword");
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
  });

  it("rejects a File value for a password field", async () => {
    const formData = createValidFormData();
    formData.set(
      "newPassword",
      new File([NEW_PASSWORD], "password.txt", { type: "text/plain" })
    );

    const response = await resetPasswordAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("newPassword");
    expect(mocks.cookies).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
  });

  it("ignores unsupported fields and never accepts a reset token from FormData", async () => {
    const formData = createValidFormData();
    formData.set("resetToken", "attacker-controlled-token");

    await expectResetPasswordSuccess(formData);

    expect(mocks.cookieStore.get).toHaveBeenCalledWith(
      PASSWORD_RESET_TOKEN_COOKIE_NAME
    );
    expect(mocks.resetPasswordService).toHaveBeenCalledWith({
      resetToken: RESET_TOKEN,
      newPassword: NEW_PASSWORD,
    });
    expect(JSON.stringify(mocks.resetPasswordService.mock.calls)).not.toContain(
      "attacker-controlled-token"
    );
  });

  it("preserves password values exactly as submitted", async () => {
    const passwordWithWhitespace = " StrongPassword123! ";

    await expectResetPasswordSuccess(
      createValidFormData({
        newPassword: passwordWithWhitespace,
        confirmPassword: passwordWithWhitespace,
      })
    );

    expect(mocks.resetPasswordService).toHaveBeenCalledWith({
      resetToken: RESET_TOKEN,
      newPassword: passwordWithWhitespace,
    });
  });
});

/*
 * ============================================================================
 * Database Connection
 * ============================================================================
 */

describe("Database connection", () => {
  it("connects only after rate limiting, validation, and Cookie lookup", async () => {
    await expectResetPasswordSuccess();

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.cookies).toHaveBeenCalledOnce();
    expect(mocks.cookieStore.get).toHaveBeenCalledOnce();
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.resetPasswordService).toHaveBeenCalledOnce();

    const callOrder = [
      mocks.checkRateLimit.mock.invocationCallOrder[0],
      mocks.cookies.mock.invocationCallOrder[0],
      mocks.cookieStore.get.mock.invocationCallOrder[0],
      mocks.connectDB.mock.invocationCallOrder[0],
      mocks.resetPasswordService.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);
    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });

  it("returns an internal error when the database connection fails", async () => {
    const databaseError = new Error("Database connection failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.resetPasswordService).not.toHaveBeenCalled();
    expectResetTokenCookiePreserved();
    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });
});

/*
 * ============================================================================
 * Reset Token Cookie
 * ============================================================================
 */

describe("Reset token cookie", () => {
  it("reads the reset token only from the shared HttpOnly cookie", async () => {
    await expectResetPasswordSuccess();

    expect(mocks.cookies).toHaveBeenCalledOnce();
    expect(mocks.cookieStore.get).toHaveBeenCalledOnce();
    expect(mocks.cookieStore.get).toHaveBeenCalledWith(
      PASSWORD_RESET_TOKEN_COOKIE_NAME
    );
    expect(mocks.resetPasswordService).toHaveBeenCalledWith({
      resetToken: RESET_TOKEN,
      newPassword: NEW_PASSWORD,
    });
  });

  it("does not connect to the database when the reset cookie is missing", async () => {
    mocks.cookieStore.get.mockReturnValueOnce(undefined);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.PASSWORD_RESET_CODE_INVALID);
    expect(response.error.message).toBe(INVALID_RESET_TOKEN_MESSAGE);
    expect(mocks.cookies).toHaveBeenCalledOnce();
    expect(mocks.cookieStore.get).toHaveBeenCalledWith(
      PASSWORD_RESET_TOKEN_COOKIE_NAME
    );
    expectResetTokenCookiePreserved();
    expectPasswordResetWorkNotStarted();
  });

  it("clears an existing reset cookie whose value is empty", async () => {
    mocks.cookieStore.get.mockReturnValueOnce({ value: "" });

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.PASSWORD_RESET_CODE_INVALID);
    expect(response.error.message).toBe(INVALID_RESET_TOKEN_MESSAGE);
    expectResetTokenCookieCleared();
    expectPasswordResetWorkNotStarted();
  });

  it("clears an existing reset cookie whose value is not a string", async () => {
    mocks.cookieStore.get.mockReturnValueOnce({ value: 12345 });

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.PASSWORD_RESET_CODE_INVALID);
    expectResetTokenCookieCleared();
    expectPasswordResetWorkNotStarted();
  });

  it("returns an internal error when accessing the Cookie store fails", async () => {
    const cookieError = new Error("Cookie store access failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.cookies.mockRejectedValueOnce(cookieError);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(mocks.cookieStore.get).not.toHaveBeenCalled();
    expectResetTokenCookiePreserved();
    expectPasswordResetWorkNotStarted();
    expect(consoleErrorSpy).toHaveBeenCalledWith(cookieError);
  });

  it("returns an internal error when reading the Cookie value fails", async () => {
    const cookieError = new Error("Cookie value lookup failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.cookieStore.get.mockImplementationOnce(() => {
      throw cookieError;
    });

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(mocks.cookieStore.set).not.toHaveBeenCalled();
    expectPasswordResetWorkNotStarted();
    expect(consoleErrorSpy).toHaveBeenCalledWith(cookieError);
  });

  it("expires the cookie after a successful password reset", async () => {
    await expectResetPasswordSuccess();

    expect(mocks.resetPasswordService).toHaveBeenCalledOnce();
    expectResetTokenCookieCleared();

    expect(mocks.resetPasswordService.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.cookieStore.set.mock.invocationCallOrder[0]
    );
  });

  it("preserves the successful Action response when cookie cleanup fails", async () => {
    const cookieError = new Error("Cookie cleanup failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.cookieStore.set.mockImplementationOnce(() => {
      throw cookieError;
    });

    await expectResetPasswordSuccess();

    expect(mocks.resetPasswordService).toHaveBeenCalledOnce();
    expect(mocks.cookieStore.set).toHaveBeenCalledOnce();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not clear the password-reset token cookie.",
      { errorName: "Error" }
    );
  });
});

/*
 * ============================================================================
 * Password Reset Service
 * ============================================================================
 */

describe("Password reset Service", () => {
  it("passes the Cookie token and validated new password to the Service", async () => {
    await expectResetPasswordSuccess();

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.resetPasswordService).toHaveBeenCalledOnce();
    expect(mocks.resetPasswordService).toHaveBeenCalledWith({
      resetToken: RESET_TOKEN,
      newPassword: NEW_PASSWORD,
    });

    // The confirmation password is only used for form validation.
    expect(mocks.resetPasswordService.mock.calls[0][0]).not.toHaveProperty(
      "confirmPassword"
    );
  });

  it("returns an internal error when the Service throws unexpectedly", async () => {
    const serviceError = new Error("Password reset Service failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.resetPasswordService.mockRejectedValueOnce(serviceError);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(JSON.stringify(response)).not.toContain(serviceError.message);
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.resetPasswordService).toHaveBeenCalledOnce();
    expectResetTokenCookiePreserved();
    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
  });

  it.each(INVALID_RESET_AUTHORIZATION_CASES)(
    "clears the reset cookie when the Service reports $description",
    async ({ code }) => {
      const serviceError = new AppError(
        code,
        "Reset authorization is unusable.",
        { statusCode: 400 }
      );

      mocks.resetPasswordService.mockRejectedValueOnce(serviceError);

      const response = await resetPasswordAction(createValidFormData());

      expectErrorResponse(response, code);
      expect(response.error.message).toBe("Reset authorization is unusable.");
      expect(mocks.resetPasswordService).toHaveBeenCalledOnce();
      expectResetTokenCookieCleared();
    }
  );

  it("preserves the reset cookie when the new password matches the current password", async () => {
    const serviceError = new AppError(
      ERROR_CODES.PASSWORD_SAME_AS_CURRENT,
      "رمز عبور جدید باید با رمز عبور فعلی متفاوت باشد.",
      { statusCode: 400 }
    );

    mocks.resetPasswordService.mockRejectedValueOnce(serviceError);

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.PASSWORD_SAME_AS_CURRENT);
    expect(response.error.message).toBe(serviceError.message);
    expect(mocks.resetPasswordService).toHaveBeenCalledOnce();
    expectResetTokenCookiePreserved();
  });

  it("preserves the original Service error when stale-cookie cleanup fails", async () => {
    const serviceError = new AppError(
      ERROR_CODES.PASSWORD_RESET_TOKEN_EXPIRED,
      "توکن بازیابی رمز عبور منقضی شده است.",
      { statusCode: 400 }
    );
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.resetPasswordService.mockRejectedValueOnce(serviceError);
    mocks.cookieStore.set.mockImplementationOnce(() => {
      throw new Error("Cookie cleanup failed");
    });

    const response = await resetPasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.PASSWORD_RESET_TOKEN_EXPIRED);
    expect(response.error.message).toBe(serviceError.message);
    expect(mocks.cookieStore.set).toHaveBeenCalledOnce();
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not clear the password-reset token cookie.",
      { errorName: "Error" }
    );
  });
});

/*
 * ============================================================================
 * Successful Password Reset
 * ============================================================================
 */

describe("Successful password reset", () => {
  it("completes the reset flow and returns a standard success response", async () => {
    const response = await expectResetPasswordSuccess();

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      CLIENT_IP
    );
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.resetPasswordService).toHaveBeenCalledWith({
      resetToken: RESET_TOKEN,
      newPassword: NEW_PASSWORD,
    });
    expectResetTokenCookieCleared();

    // The raw reset token must never be included in the Action response.
    expect(JSON.stringify(response)).not.toContain(RESET_TOKEN);
  });

  it("performs operations in the expected order", async () => {
    await expectResetPasswordSuccess();

    const callOrder = [
      mocks.getClientIpAddress.mock.invocationCallOrder[0],
      mocks.createIpIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[0],
      mocks.cookies.mock.invocationCallOrder[0],
      mocks.cookieStore.get.mock.invocationCallOrder[0],
      mocks.connectDB.mock.invocationCallOrder[0],
      mocks.resetPasswordService.mock.invocationCallOrder[0],
      mocks.cookieStore.set.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);
    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });
});
