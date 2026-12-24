import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

/*
 * ============================================================================
 * Module Mocks
 * ============================================================================
 */

const mocks = vi.hoisted(() => ({
  getClientIpAddress: vi.fn(),

  createIpIdentifier: vi.fn(),
  createUserIdentifier: vi.fn(),

  changePasswordLimiter: { name: "change-password-limiter" },
  checkRateLimit: vi.fn(),

  connectDB: vi.fn(),
  getCurrentSession: vi.fn(),

  changePasswordService: vi.fn(),

  createSessionForUser: vi.fn(),
  revokeSessionByToken: vi.fn(),

  setSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
}));

vi.mock("@/lib/rate-limit/get-client-ip-address", () => ({
  getClientIpAddress: mocks.getClientIpAddress,
}));

vi.mock("@/lib/rate-limit/identifiers", () => ({
  createIpIdentifier: mocks.createIpIdentifier,
  createUserIdentifier: mocks.createUserIdentifier,
}));

vi.mock("@/lib/rate-limit/policies", () => ({
  changePasswordLimiter: mocks.changePasswordLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/lib/auth/session-resolver", () => ({
  getCurrentSession: mocks.getCurrentSession,
}));

vi.mock("@/services/auth.service", () => ({
  changePassword: mocks.changePasswordService,
}));

vi.mock("@/services/session.service", () => ({
  createSessionForUser: mocks.createSessionForUser,
  revokeSessionByToken: mocks.revokeSessionByToken,
}));

vi.mock("@/lib/auth/session-cookie", () => ({
  setSessionCookie: mocks.setSessionCookie,
  clearSessionCookie: mocks.clearSessionCookie,
}));

import { changePasswordAction } from "@/app/actions/auth/change-password";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const CLIENT_IP = "203.0.113.42";
const USER_ID = "507f1f77bcf86cd799439011";

const CURRENT_PASSWORD = "CurrentPassword123";
const NEW_PASSWORD = "NewPassword123";

const SESSION_TOKEN = "opaque-replacement-session-token";

const IP_RATE_LIMIT_IDENTIFIER = "mock-change-password-ip-identifier";
const USER_RATE_LIMIT_IDENTIFIER = "mock-change-password-user-identifier";

const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "در حال حاضر امکان بررسی محدودیت درخواست‌ها وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.";

const RATE_LIMIT_EXCEEDED_MESSAGE =
  "تعداد درخواست‌ها بیش از حد مجاز است. لطفاً بعداً دوباره تلاش کنید.";

const INVALID_REQUEST_MESSAGE = "داده‌های ارسال‌شده نامعتبر هستند.";

const UNAUTHORIZED_MESSAGE =
  "برای انجام این کار باید ابتدا وارد حساب کاربری خود شوید.";

const CURRENT_PASSWORD_ERROR_MESSAGE = "رمز عبور فعلی نادرست است.";

const PASSWORD_CHANGE_SUCCESS_MESSAGE = "رمز عبور با موفقیت تغییر کرد.";

const SESSION_REISSUE_FAILED_MESSAGE =
  "رمز عبور با موفقیت تغییر کرد، اما ورود مجدد خودکار انجام نشد. لطفاً دوباره وارد شوید.";

const INTERNAL_SERVER_ERROR_MESSAGE = "خطای غیرمنتظره‌ای رخ داد.";

const CURRENT_USER = {
  _id: USER_ID,
  sessionVersion: 4,
};

const CURRENT_SESSION = {
  user: CURRENT_USER,
  session: { id: "current-session-id" },
};

const SAFE_USER = {
  id: USER_ID,
  username: "test_user",
  email: "test@example.com",
};

const SESSION_CONTEXT = {
  userId: USER_ID,
  sessionVersion: 5,
};

const REPLACEMENT_SESSION = {
  _id: "replacement-session-id",
  userId: USER_ID,
  sessionVersion: 5,
};

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

/**
 * Create valid password-change FormData.
 *
 * Overrides are useful for validation tests. Use delete() or append()
 * directly when testing missing or duplicate FormData values.
 */
function createValidFormData({
  currentPassword = CURRENT_PASSWORD,
  newPassword = NEW_PASSWORD,
  confirmPassword = NEW_PASSWORD,
} = {}) {
  const formData = new FormData();

  formData.set("currentPassword", currentPassword);
  formData.set("newPassword", newPassword);
  formData.set("confirmPassword", confirmPassword);

  return formData;
}

/**
 * Assert the standard successful Action response.
 */
function expectSuccessResponse(
  response,
  sessionReissued = true,
  message = sessionReissued
    ? PASSWORD_CHANGE_SUCCESS_MESSAGE
    : SESSION_REISSUE_FAILED_MESSAGE
) {
  expect(response).toEqual({
    success: true,
    data: { sessionReissued },
    message,
  });

  return response;
}

/**
 * Assert the standard failed Action response.
 */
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

  return response;
}

/**
 * Create a rate-limit exceeded error with a retry interval.
 */
function createRateLimitExceededError(retryAfter = 45) {
  return new AppError(
    ERROR_CODES.RATE_LIMIT_EXCEEDED,
    RATE_LIMIT_EXCEEDED_MESSAGE,
    {
      statusCode: 429,
      details: {
        retryAfter,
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
 * Assert that the password-changing Service and replacement-Session flow
 * have not started.
 */
function expectPasswordChangeWorkNotStarted() {
  expect(mocks.changePasswordService).not.toHaveBeenCalled();

  expect(mocks.createSessionForUser).not.toHaveBeenCalled();
  expect(mocks.setSessionCookie).not.toHaveBeenCalled();

  expect(mocks.revokeSessionByToken).not.toHaveBeenCalled();
  expect(mocks.clearSessionCookie).not.toHaveBeenCalled();
}

/*
 * ============================================================================
 * Setup
 * ============================================================================
 */

beforeEach(() => {
  vi.resetAllMocks();

  mocks.getClientIpAddress.mockResolvedValue(CLIENT_IP);

  mocks.createIpIdentifier.mockReturnValue(IP_RATE_LIMIT_IDENTIFIER);
  mocks.createUserIdentifier.mockReturnValue(USER_RATE_LIMIT_IDENTIFIER);

  mocks.checkRateLimit.mockResolvedValue({ success: true });

  mocks.connectDB.mockResolvedValue(undefined);

  mocks.getCurrentSession.mockResolvedValue(CURRENT_SESSION);

  mocks.changePasswordService.mockResolvedValue({
    user: SAFE_USER,
    sessionContext: SESSION_CONTEXT,
  });

  mocks.createSessionForUser.mockResolvedValue({
    token: SESSION_TOKEN,
    session: REPLACEMENT_SESSION,
  });

  mocks.revokeSessionByToken.mockResolvedValue(true);

  mocks.setSessionCookie.mockResolvedValue(undefined);
  mocks.clearSessionCookie.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/*
 * ============================================================================
 * Client IP and IP-based Rate Limiting
 * ============================================================================
 */

describe("Client IP and IP-based rate limiting", () => {
  it("retrieves the client IP and applies the IP-based limit before other work", async () => {
    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();

    expect(mocks.createIpIdentifier).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      "auth:change-password",
      CLIENT_IP
    );

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.changePasswordLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    const callOrder = [
      mocks.getClientIpAddress.mock.invocationCallOrder[0],
      mocks.createIpIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[0],
      mocks.connectDB.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);
    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });

  it("returns the rate-limit infrastructure error when the client IP cannot be retrieved", async () => {
    mocks.getClientIpAddress.mockRejectedValueOnce(
      createRateLimitUnavailableError()
    );

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expect(mocks.connectDB).not.toHaveBeenCalled();
    expect(mocks.getCurrentSession).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();
  });

  it("stops immediately when the IP-based rate limit is exceeded", async () => {
    mocks.checkRateLimit.mockRejectedValueOnce(
      createRateLimitExceededError(60)
    );

    // A malformed payload confirms the rate limit is checked before FormData.
    const response = await changePasswordAction(null);

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(response.error.message).toBe(RATE_LIMIT_EXCEEDED_MESSAGE);
    expect(response.error.retryAfter).toBe(60);

    expect(mocks.getClientIpAddress).toHaveBeenCalledOnce();
    expect(mocks.createIpIdentifier).toHaveBeenCalledOnce();
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

    expect(mocks.connectDB).not.toHaveBeenCalled();
    expect(mocks.getCurrentSession).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();
  });

  it("preserves an unexpected client-IP helper error as a safe internal error", async () => {
    const helperError = new Error("Client IP helper failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getClientIpAddress.mockRejectedValueOnce(helperError);

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.connectDB).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(helperError);
    expect(JSON.stringify(response)).not.toContain(helperError.message);
  });
});

/*
 * ============================================================================
 * FormData Extraction and Validation
 * ============================================================================
 */

describe("FormData extraction and validation", () => {
  it("rejects a non-FormData input", async () => {
    const response = await changePasswordAction({
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
      confirmPassword: NEW_PASSWORD,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.message).toBe("درخواست نامعتبر است.");

    // The IP-based limit is intentionally applied before input validation.
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.connectDB).not.toHaveBeenCalled();
    expect(mocks.getCurrentSession).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();
  });

  it.each(["currentPassword", "newPassword", "confirmPassword"])(
    "rejects a missing %s field",
    async (field) => {
      const formData = createValidFormData();
      formData.delete(field);

      const response = await changePasswordAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
      expect(mocks.connectDB).not.toHaveBeenCalled();

      expectPasswordChangeWorkNotStarted();
    }
  );

  it.each(["currentPassword", "newPassword", "confirmPassword"])(
    "rejects duplicate values for the %s field",
    async (field) => {
      const formData = createValidFormData();
      formData.append(field, "DuplicatePassword123");

      const response = await changePasswordAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
      expect(mocks.connectDB).not.toHaveBeenCalled();
      expectPasswordChangeWorkNotStarted();
    }
  );

  it.each(["currentPassword", "newPassword", "confirmPassword"])(
    "rejects an empty %s field",
    async (field) => {
      const formData = createValidFormData();
      formData.set(field, "");

      const response = await changePasswordAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.connectDB).not.toHaveBeenCalled();
      expectPasswordChangeWorkNotStarted();
    }
  );

  it.each(["currentPassword", "newPassword", "confirmPassword"])(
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

      const response = await changePasswordAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledOnce();

      expect(mocks.connectDB).not.toHaveBeenCalled();

      expectPasswordChangeWorkNotStarted();
    }
  );

  it("rejects password confirmation that does not match the new password", async () => {
    const response = await changePasswordAction(
      createValidFormData({ confirmPassword: "DifferentPassword123" })
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("confirmPassword");

    expect(mocks.connectDB).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();
  });

  it("rejects a new password that matches the current password", async () => {
    const response = await changePasswordAction(
      createValidFormData({
        newPassword: CURRENT_PASSWORD,
        confirmPassword: CURRENT_PASSWORD,
      })
    );

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);
    expect(response.error.fieldErrors).toHaveProperty("newPassword");

    expect(mocks.connectDB).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();
  });

  it("ignores unsupported FormData fields", async () => {
    const formData = createValidFormData();
    formData.set("userId", "attacker-controlled-user-id");
    formData.set("sessionVersion", "999");
    formData.set("unexpectedField", "unexpected-value");

    const response = await changePasswordAction(formData);

    expectSuccessResponse(response);

    expect(mocks.changePasswordService).toHaveBeenCalledWith(CURRENT_USER, {
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(mocks.changePasswordService.mock.calls[0][1]).not.toHaveProperty(
      "confirmPassword"
    );

    // User identity and Session version must come from the resolved Session.
    expect(mocks.createUserIdentifier).toHaveBeenCalledWith(
      "auth:change-password",
      USER_ID
    );

    expect(
      JSON.stringify(mocks.changePasswordService.mock.calls)
    ).not.toContain("attacker-controlled-user-id");
  });
});

/*
 * ============================================================================
 * Database Connection and Current Session
 * ============================================================================
 */

describe("Database connection and current Session", () => {
  it("connects to the database before resolving the current Session", async () => {
    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.getCurrentSession).toHaveBeenCalledOnce();

    expect(mocks.connectDB.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getCurrentSession.mock.invocationCallOrder[0]
    );
  });

  it("returns an internal error when the database connection fails", async () => {
    const databaseError = new Error("Database connection failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.getCurrentSession).not.toHaveBeenCalled();
    expectPasswordChangeWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });

  it("uses the User returned by the current Session resolver", async () => {
    const resolvedUserId = "507f1f77bcf86cd799439012";

    const resolvedUser = {
      _id: {
        toString: vi.fn(() => resolvedUserId),
      },
      sessionVersion: 4,
      username: "resolved-user",
    };

    mocks.getCurrentSession.mockResolvedValueOnce({
      user: resolvedUser,
      session: { id: "resolved-session" },
    });

    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response);

    expect(resolvedUser._id.toString).toHaveBeenCalledOnce();

    expect(mocks.createUserIdentifier).toHaveBeenCalledWith(
      "auth:change-password",
      resolvedUserId
    );

    expect(mocks.changePasswordService).toHaveBeenCalledWith(resolvedUser, {
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });
  });

  it("does not apply the User-based limit when no authenticated Session exists", async () => {
    mocks.getCurrentSession.mockResolvedValueOnce(null);

    mocks.changePasswordService.mockRejectedValueOnce(
      new AppError(ERROR_CODES.UNAUTHORIZED, UNAUTHORIZED_MESSAGE, {
        statusCode: 401,
      })
    );

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.UNAUTHORIZED);
    expect(response.error.message).toBe(UNAUTHORIZED_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createUserIdentifier).not.toHaveBeenCalled();

    expect(mocks.changePasswordService).toHaveBeenCalledOnce();
    expect(mocks.changePasswordService).toHaveBeenCalledWith(null, {
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(mocks.createSessionForUser).not.toHaveBeenCalled();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();
    expect(mocks.revokeSessionByToken).not.toHaveBeenCalled();
    expect(mocks.clearSessionCookie).not.toHaveBeenCalled();
  });

  it("does not apply the User-based limit when the resolved Session has an undefined User", async () => {
    mocks.getCurrentSession.mockResolvedValueOnce({
      user: undefined,
      session: { id: "session-without-user" },
    });

    mocks.changePasswordService.mockRejectedValueOnce(
      new AppError(ERROR_CODES.UNAUTHORIZED, UNAUTHORIZED_MESSAGE, {
        statusCode: 401,
      })
    );

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.UNAUTHORIZED);
    expect(response.error.message).toBe(UNAUTHORIZED_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createUserIdentifier).not.toHaveBeenCalled();

    expect(mocks.changePasswordService).toHaveBeenCalledOnce();
    expect(mocks.changePasswordService).toHaveBeenCalledWith(null, {
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(mocks.createSessionForUser).not.toHaveBeenCalled();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();

    expect(mocks.revokeSessionByToken).not.toHaveBeenCalled();
    expect(mocks.clearSessionCookie).not.toHaveBeenCalled();
  });

  it("returns an internal error when the resolved User has no ID", async () => {
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getCurrentSession.mockResolvedValueOnce({
      user: {
        _id: undefined,
        sessionVersion: 4,
      },
      session: { id: "session-without-user-id" },
    });

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getCurrentSession).toHaveBeenCalledOnce();

    // Only the IP-based limit should have been applied.
    expect(mocks.checkRateLimit).toHaveBeenCalledOnce();
    expect(mocks.createUserIdentifier).not.toHaveBeenCalled();

    // Password-changing and Session operations must not start.
    expectPasswordChangeWorkNotStarted();

    // The internal error must be logged without exposing its details.
    expect(consoleErrorSpy).toHaveBeenCalledOnce();
    expect(consoleErrorSpy).toHaveBeenCalledWith(expect.any(Error));
  });

  it("returns an internal error when resolving the current Session fails unexpectedly", async () => {
    const resolverError = new Error("Session resolution failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getCurrentSession.mockRejectedValueOnce(resolverError);

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.connectDB).toHaveBeenCalledOnce();
    expect(mocks.getCurrentSession).toHaveBeenCalledOnce();

    expect(mocks.createUserIdentifier).not.toHaveBeenCalled();

    expectPasswordChangeWorkNotStarted();

    expect(consoleErrorSpy).toHaveBeenCalledWith(resolverError);
  });
});

/*
 * ============================================================================
 * User-based Rate Limiting
 * ============================================================================
 */

describe("User-based rate limiting", () => {
  it("applies both IP-based and User-based limits with distinct identifiers", async () => {
    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(1, {
      limiter: mocks.changePasswordLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.checkRateLimit).toHaveBeenNthCalledWith(2, {
      limiter: mocks.changePasswordLimiter,
      identifier: USER_RATE_LIMIT_IDENTIFIER,
    });

    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      "auth:change-password",
      CLIENT_IP
    );

    expect(mocks.createUserIdentifier).toHaveBeenCalledWith(
      "auth:change-password",
      USER_ID
    );
  });

  it("stops before the Service when the User-based limit is exceeded", async () => {
    mocks.checkRateLimit
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce(createRateLimitExceededError(30));

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);
    expect(response.error.retryAfter).toBe(30);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);
    expect(mocks.createUserIdentifier).toHaveBeenCalledWith(
      "auth:change-password",
      USER_ID
    );

    expectPasswordChangeWorkNotStarted();
  });

  it("does not start password-changing work when the User limiter is unavailable", async () => {
    mocks.checkRateLimit
      .mockResolvedValueOnce({ success: true })
      .mockRejectedValueOnce(createRateLimitUnavailableError());

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);
    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(2);
    expectPasswordChangeWorkNotStarted();
  });
});

/*
 * ============================================================================
 * Auth Service
 * ============================================================================
 */

describe("Auth Service", () => {
  it("passes the authenticated User and only validated password fields to the Service", async () => {
    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response);

    expect(mocks.changePasswordService).toHaveBeenCalledOnce();
    expect(mocks.changePasswordService).toHaveBeenCalledWith(CURRENT_USER, {
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(mocks.changePasswordService.mock.calls[0][1]).not.toHaveProperty(
      "confirmPassword"
    );
  });

  it("does not create a replacement Session when the Auth Service rejects the current password", async () => {
    mocks.changePasswordService.mockRejectedValueOnce(
      new AppError(
        ERROR_CODES.CURRENT_PASSWORD_INCORRECT,
        CURRENT_PASSWORD_ERROR_MESSAGE,
        { statusCode: 400 }
      )
    );

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.CURRENT_PASSWORD_INCORRECT);
    expect(response.error.message).toBe(CURRENT_PASSWORD_ERROR_MESSAGE);

    expect(mocks.changePasswordService).toHaveBeenCalledOnce();
    expect(mocks.createSessionForUser).not.toHaveBeenCalled();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();
    expect(mocks.revokeSessionByToken).not.toHaveBeenCalled();
    expect(mocks.clearSessionCookie).not.toHaveBeenCalled();
  });

  it("does not expose unexpected Service errors to the Client", async () => {
    const serviceError = new Error("Sensitive Service failure details");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.changePasswordService.mockRejectedValueOnce(serviceError);

    const response = await changePasswordAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);
    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);
    expect(JSON.stringify(response)).not.toContain(serviceError.message);

    expect(mocks.createSessionForUser).not.toHaveBeenCalled();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();
    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
  });
});

/*
 * ============================================================================
 * Successful Password Change and Replacement Session
 * ============================================================================
 */

describe("Successful password change", () => {
  it("changes the password, creates a replacement Session, and sets its Cookie", async () => {
    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response, true);

    expect(mocks.changePasswordService).toHaveBeenCalledOnce();
    expect(mocks.changePasswordService).toHaveBeenCalledWith(CURRENT_USER, {
      currentPassword: CURRENT_PASSWORD,
      newPassword: NEW_PASSWORD,
    });

    expect(mocks.createSessionForUser).toHaveBeenCalledOnce();
    expect(mocks.createSessionForUser).toHaveBeenCalledWith(SESSION_CONTEXT);

    expect(mocks.setSessionCookie).toHaveBeenCalledOnce();
    expect(mocks.setSessionCookie).toHaveBeenCalledWith(
      SESSION_TOKEN,
      REPLACEMENT_SESSION
    );

    expect(mocks.revokeSessionByToken).not.toHaveBeenCalled();
    expect(mocks.clearSessionCookie).not.toHaveBeenCalled();

    // The opaque token must never be included in the Action response.
    expect(JSON.stringify(response)).not.toContain(SESSION_TOKEN);
  });

  it("performs the critical operations in the expected order", async () => {
    await changePasswordAction(createValidFormData());

    const callOrder = [
      mocks.getClientIpAddress.mock.invocationCallOrder[0],
      mocks.createIpIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[0],
      mocks.connectDB.mock.invocationCallOrder[0],
      mocks.getCurrentSession.mock.invocationCallOrder[0],
      mocks.createUserIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[1],
      mocks.changePasswordService.mock.invocationCallOrder[0],
      mocks.createSessionForUser.mock.invocationCallOrder[0],
      mocks.setSessionCookie.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);
    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });

  it("preserves the success response and clears the stale Cookie when replacement Session creation fails", async () => {
    const sessionError = new Error("Replacement Session creation failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.createSessionForUser.mockRejectedValueOnce(sessionError);

    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response, false);

    expect(mocks.changePasswordService).toHaveBeenCalledOnce();
    expect(mocks.createSessionForUser).toHaveBeenCalledOnce();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();

    // No replacement token exists to revoke when creation itself fails.
    expect(mocks.revokeSessionByToken).not.toHaveBeenCalled();
    expect(mocks.clearSessionCookie).toHaveBeenCalledOnce();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not issue a replacement Session after password change.",
      { errorName: "Error" }
    );

    expect(JSON.stringify(response)).not.toContain(sessionError.message);
  });

  it("revokes a newly created Session and clears the stale Cookie when Cookie setup fails", async () => {
    const cookieError = new Error("Replacement Cookie setup failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.setSessionCookie.mockRejectedValueOnce(cookieError);

    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response, false);

    expect(mocks.createSessionForUser).toHaveBeenCalledOnce();
    expect(mocks.setSessionCookie).toHaveBeenCalledOnce();

    expect(mocks.revokeSessionByToken).toHaveBeenCalledOnce();
    expect(mocks.revokeSessionByToken).toHaveBeenCalledWith(SESSION_TOKEN);

    expect(mocks.clearSessionCookie).toHaveBeenCalledOnce();

    const cleanupOrder = [
      mocks.setSessionCookie.mock.invocationCallOrder[0],
      mocks.revokeSessionByToken.mock.invocationCallOrder[0],
      mocks.clearSessionCookie.mock.invocationCallOrder[0],
    ];

    expect(cleanupOrder).toEqual([...cleanupOrder].sort((a, b) => a - b));

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not issue a replacement Session after password change.",
      { errorName: "Error" }
    );

    // Neither the raw token nor the underlying Cookie error reaches the Client.
    expect(JSON.stringify(response)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(response)).not.toContain(cookieError.message);
  });

  it("still returns the password-change success response when revoking the replacement Session fails", async () => {
    const revokeError = new Error("Replacement Session revocation failed");
    const cookieError = new Error("Replacement Cookie setup failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.setSessionCookie.mockRejectedValueOnce(cookieError);
    mocks.revokeSessionByToken.mockRejectedValueOnce(revokeError);

    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response, false);

    expect(mocks.revokeSessionByToken).toHaveBeenCalledWith(SESSION_TOKEN);
    expect(mocks.clearSessionCookie).toHaveBeenCalledOnce();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to revoke a replacement Session after Cookie setup failed.",
      { errorName: "Error" }
    );

    expect(JSON.stringify(response)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(response)).not.toContain(revokeError.message);
  });

  it("preserves the password-change result when clearing the stale Cookie also fails", async () => {
    const sessionError = new Error("Replacement Session creation failed");
    const cookieCleanupError = new Error("Stale Cookie cleanup failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.createSessionForUser.mockRejectedValueOnce(sessionError);
    mocks.clearSessionCookie.mockRejectedValueOnce(cookieCleanupError);

    const response = await changePasswordAction(createValidFormData());

    expectSuccessResponse(response, false);

    expect(mocks.clearSessionCookie).toHaveBeenCalledOnce();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Failed to clear the stale Session Cookie after password change.",
      { errorName: "Error" }
    );

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not issue a replacement Session after password change.",
      { errorName: "Error" }
    );

    expect(JSON.stringify(response)).not.toContain(sessionError.message);
    expect(JSON.stringify(response)).not.toContain(cookieCleanupError.message);
  });
});
