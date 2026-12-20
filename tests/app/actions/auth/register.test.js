import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";
import { USER_TITLES } from "@/constants/enums";
import AppError from "@/lib/errors/AppError";

const mocks = vi.hoisted(() => ({
  connectDB: vi.fn(),
  getClientIpAddress: vi.fn(),
  createIpIdentifier: vi.fn(),
  checkRateLimit: vi.fn(),
  registerIpLimiter: { name: "register-ip-limiter" },
  registerUser: vi.fn(),
  createEmailIdentifier: vi.fn(),
  resendVerificationCodeEmailCooldownLimiter: {
    limit: vi.fn(),
  },
}));

/*
 * ============================================================================
 * Module Mocks
 * ============================================================================
 */

vi.mock("@/lib/db", () => ({
  connectDB: mocks.connectDB,
}));

vi.mock("@/lib/rate-limit/get-client-ip-address", () => ({
  getClientIpAddress: mocks.getClientIpAddress,
}));

vi.mock("@/lib/rate-limit/identifiers", () => ({
  createIpIdentifier: mocks.createIpIdentifier,
  createEmailIdentifier: mocks.createEmailIdentifier,
}));

vi.mock("@/lib/rate-limit/policies", () => ({
  registerIpLimiter: mocks.registerIpLimiter,
  resendVerificationCodeEmailCooldownLimiter:
    mocks.resendVerificationCodeEmailCooldownLimiter,
}));

vi.mock("@/lib/rate-limit/rate-limit", () => ({
  checkRateLimit: mocks.checkRateLimit,
}));

vi.mock("@/services/auth.service", () => ({
  registerUser: mocks.registerUser,
}));

import { registerAction } from "@/app/actions/auth/register";

/*
 * ============================================================================
 * Test Constants
 * ============================================================================
 */

const CLIENT_IP = "203.0.113.42";
const IP_RATE_LIMIT_IDENTIFIER = "mock-register-ip-rate-limit-identifier";

const REGISTRATION_USERNAME = "کاربر_یک";
const REGISTRATION_EMAIL = "user+tag@example.com";
const REGISTRATION_PASSWORD = "ValidPassword123";

const RATE_LIMIT_UNAVAILABLE_MESSAGE =
  "در حال حاضر امکان بررسی محدودیت درخواست‌ها وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.";

const INVALID_REQUEST_MESSAGE = "درخواست نامعتبر است.";
const INTERNAL_SERVER_ERROR_MESSAGE = "خطای غیرمنتظره‌ای رخ داد.";

const NOW = 1_800_000_000_000;

/*
 * ============================================================================
 * Test Helpers
 * ============================================================================
 */

function createValidFormData() {
  const formData = new FormData();

  formData.set("username", " کاربر_يك ");
  formData.set("email", " User+Tag@Example.COM ");
  formData.set("password", REGISTRATION_PASSWORD);

  // title is intentionally omitted to test the Zod default.

  return formData;
}

/**
 * Validate a successful registration Action response.
 */
function expectRegisterSuccess(response, expectedData) {
  expect(response).toEqual({
    success: true,
    data: expectedData,
    message: null,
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
      message: expect.any(String),
      fieldErrors: expect.any(Object),
      formErrors: expect.any(Array),
    },
  });
}

/**
 * Create an IP rate-limit error.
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

  mocks.connectDB.mockResolvedValue(undefined);

  // Client IP helper succeeds by default.
  mocks.getClientIpAddress.mockResolvedValue(CLIENT_IP);

  // Identifier generation succeeds by default.
  mocks.createIpIdentifier.mockReturnValue(IP_RATE_LIMIT_IDENTIFIER);

  // Rate limit passes by default.
  mocks.checkRateLimit.mockResolvedValue({
    success: true,
  });

  mocks.createEmailIdentifier.mockReturnValue(
    "mock-resend-verification-email-cooldown-identifier"
  );

  mocks.resendVerificationCodeEmailCooldownLimiter.limit.mockResolvedValue({
    success: true,
    remaining: 0,
    limit: 1,
    reset: NOW + 120_000,
  });

  // Registration succeeds by default.
  mocks.registerUser.mockImplementation(async ({ email }) => ({
    user: {
      email,
    },
    verificationEmailSubmissionAccepted: true,
  }));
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
  it("stops when retrieving the client IP fails with a rate-limit error", async () => {
    const ipError = createRateLimitUnavailableError();

    mocks.getClientIpAddress.mockRejectedValueOnce(ipError);

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);

    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expect(mocks.registerUser).not.toHaveBeenCalled();
  });

  it("returns an internal error when the client IP helper throws an unexpected error", async () => {
    const helperError = new Error("Client IP helper failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.getClientIpAddress.mockRejectedValueOnce(helperError);

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).not.toHaveBeenCalled();
    expect(mocks.checkRateLimit).not.toHaveBeenCalled();

    expect(mocks.registerUser).not.toHaveBeenCalled();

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

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);
    expect(mocks.createIpIdentifier).toHaveBeenCalledTimes(1);

    expect(mocks.checkRateLimit).not.toHaveBeenCalled();
    expect(mocks.registerUser).not.toHaveBeenCalled();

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
    const response = await registerAction({
      username: "test_user",
      email: "test@example.com",
      password: REGISTRATION_PASSWORD,
    });

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.message).toBe(INVALID_REQUEST_MESSAGE);

    // IP-based rate limiting happens before FormData validation.
    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);
    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.registerUser).not.toHaveBeenCalled();
  });

  it.each(["username", "email", "password"])(
    "rejects a missing %s field",
    async (field) => {
      const formData = createValidFormData();

      formData.delete(field);

      const response = await registerAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

      expect(mocks.registerUser).not.toHaveBeenCalled();
    }
  );

  it.each(["username", "email", "password", "title"])(
    "rejects duplicate values for the %s field",
    async (field) => {
      const formData = createValidFormData();

      const firstValues = {
        username: "another_user",
        email: "another@example.com",
        password: "AnotherPassword123",
        title: USER_TITLES.COOK,
      };

      const secondValues = {
        username: "second_user",
        email: "second@example.com",
        password: "DifferentPassword456",
        title: USER_TITLES.HEAD_CHEF,
      };

      formData.set(field, firstValues[field]);
      formData.append(field, secondValues[field]);

      expect(formData.getAll(field)).toHaveLength(2);

      const response = await registerAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
      expect(mocks.registerUser).not.toHaveBeenCalled();
    }
  );

  it.each(["username", "email", "password", "title"])(
    "rejects an empty %s field",
    async (field) => {
      const formData = createValidFormData();

      formData.set(field, "");

      const response = await registerAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

      expect(mocks.registerUser).not.toHaveBeenCalled();
    }
  );

  it.each(["username", "email", "password", "title"])(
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

      const response = await registerAction(formData);

      expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

      expect(response.error.fieldErrors).toHaveProperty(field);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

      expect(mocks.registerUser).not.toHaveBeenCalled();
    }
  );

  it("rejects invalid registration data before calling the service", async () => {
    const formData = createValidFormData();

    formData.set("username", "x");
    formData.set("email", "invalid-email");
    formData.set("password", "short");
    formData.set("title", "INVALID_TITLE");

    const response = await registerAction(formData);

    expectErrorResponse(response, ERROR_CODES.INVALID_REQUEST);

    expect(response.error.fieldErrors).toMatchObject({
      username: expect.any(Array),
      email: expect.any(Array),
      password: expect.any(Array),
      title: expect.any(Array),
    });

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.registerUser).not.toHaveBeenCalled();
  });

  it("ignores unsupported FormData fields", async () => {
    const formData = createValidFormData();

    formData.set("role", "ADMIN");
    formData.set("isAdmin", "true");
    formData.set("unexpectedField", "unexpected-value");

    const response = await registerAction(formData);

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.registerUser).toHaveBeenCalledTimes(1);

    expect(mocks.registerUser).toHaveBeenCalledWith({
      username: REGISTRATION_USERNAME,
      email: REGISTRATION_EMAIL,
      password: REGISTRATION_PASSWORD,
      title: USER_TITLES.USER,
    });
  });

  it("passes an explicitly selected title to the registration service", async () => {
    const formData = createValidFormData();

    formData.set("title", USER_TITLES.COOK);

    const response = await registerAction(formData);

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.registerUser).toHaveBeenCalledWith({
      username: REGISTRATION_USERNAME,
      email: REGISTRATION_EMAIL,
      password: REGISTRATION_PASSWORD,
      title: USER_TITLES.COOK,
    });
  });

  it("preserves the password exactly as submitted", async () => {
    const formData = createValidFormData();
    const password = "  ValidPassword123  ";

    formData.set("password", password);

    const response = await registerAction(formData);

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.registerUser).toHaveBeenCalledWith({
      username: REGISTRATION_USERNAME,
      email: REGISTRATION_EMAIL,
      password,
      title: USER_TITLES.USER,
    });
  });
});

/*
 * ============================================================================
 * Rate Limiting
 * ============================================================================
 */

describe("Rate limiting", () => {
  it("uses only the registration IP limiter", async () => {
    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.checkRateLimit).toHaveBeenCalledWith({
      limiter: mocks.registerIpLimiter,
      identifier: IP_RATE_LIMIT_IDENTIFIER,
    });
  });

  it("stops registration when the IP-based rate limit rejects the request", async () => {
    const rateLimitError = createRateLimitError();

    mocks.checkRateLimit.mockRejectedValueOnce(rateLimitError);

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_EXCEEDED);

    expect(response.error.retryAfter).toBe(45);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.registerUser).not.toHaveBeenCalled();
  });

  it("stops registration when the rate limiter is unavailable", async () => {
    const rateLimitError = createRateLimitUnavailableError();

    mocks.checkRateLimit.mockRejectedValueOnce(rateLimitError);

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.RATE_LIMIT_UNAVAILABLE);

    expect(response.error.message).toBe(RATE_LIMIT_UNAVAILABLE_MESSAGE);

    // Internal limiter details must not be exposed to the client.
    expect(response.error).not.toHaveProperty("details");

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.registerUser).not.toHaveBeenCalled();
  });
});

/*
 * ============================================================================
 * Registration Service
 * ============================================================================
 */

describe("Registration service", () => {
  it.each([
    {
      code: ERROR_CODES.EMAIL_ALREADY_EXISTS,
      field: "email",
      message: "حسابی با این ایمیل از قبل وجود دارد.",
    },
    {
      code: ERROR_CODES.USERNAME_ALREADY_EXISTS,
      field: "username",
      message: "این نام کاربری قبلاً استفاده شده است.",
    },
  ])(
    "returns duplicate $field errors as field errors",
    async ({ code, field, message }) => {
      const registrationError = new AppError(code, message, {
        statusCode: 409,
        details: {
          fieldErrors: {
            [field]: [message],
          },
        },
      });

      mocks.registerUser.mockRejectedValueOnce(registrationError);

      const response = await registerAction(createValidFormData());

      expectErrorResponse(response, code);

      expect(response.error.message).toBe(message);

      expect(response.error.fieldErrors).toEqual({
        [field]: [message],
      });

      expect(response.error.formErrors).toEqual([]);

      expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
      expect(mocks.registerUser).toHaveBeenCalledTimes(1);
    }
  );

  it("returns an internal error when the registration service throws an unexpected error", async () => {
    const serviceError = new Error("Registration service failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.registerUser.mockRejectedValueOnce(serviceError);

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.registerUser).toHaveBeenCalledTimes(1);

    expect(consoleErrorSpy).toHaveBeenCalledWith(serviceError);
  });
});

/*
 * ============================================================================
 * Successful Registration
 * ============================================================================
 */

describe("Successful registration", () => {
  it("returns the verification email data when email submission is accepted", async () => {
    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.connectDB).toHaveBeenCalledTimes(1);

    expect(mocks.getClientIpAddress).toHaveBeenCalledTimes(1);

    expect(mocks.createIpIdentifier).toHaveBeenCalledWith(
      "auth:register",
      CLIENT_IP
    );

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);

    expect(mocks.registerUser).toHaveBeenCalledTimes(1);

    // Username and email are normalized by the registration schema.
    // The missing title receives its default value.
    expect(mocks.registerUser).toHaveBeenCalledWith({
      username: REGISTRATION_USERNAME,
      email: REGISTRATION_EMAIL,
      password: REGISTRATION_PASSWORD,
      title: USER_TITLES.USER,
    });

    const callOrder = [
      mocks.getClientIpAddress.mock.invocationCallOrder[0],
      mocks.createIpIdentifier.mock.invocationCallOrder[0],
      mocks.checkRateLimit.mock.invocationCallOrder[0],
      mocks.connectDB.mock.invocationCallOrder[0],
      mocks.registerUser.mock.invocationCallOrder[0],
    ];

    expect(callOrder.every(Number.isInteger)).toBe(true);

    expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
  });

  it("returns a successful response with failed email submission status", async () => {
    mocks.registerUser.mockResolvedValueOnce({
      user: {
        email: REGISTRATION_EMAIL,
      },
      verificationEmailSubmissionAccepted: false,
    });

    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "failed",
    });

    expect(mocks.registerUser).toHaveBeenCalledTimes(1);
  });

  it("uses the email returned by the registration service in the success data", async () => {
    const serviceEmail = "normalized@example.com";

    mocks.registerUser.mockResolvedValueOnce({
      user: {
        email: serviceEmail,
      },
      verificationEmailSubmissionAccepted: true,
    });

    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: serviceEmail,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.registerUser).toHaveBeenCalledTimes(1);
  });

  it("initializes the resend cooldown after the verification email is accepted", async () => {
    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(mocks.createEmailIdentifier).toHaveBeenCalledWith(
      "auth:resend-verification-code",
      REGISTRATION_EMAIL
    );

    expect(
      mocks.resendVerificationCodeEmailCooldownLimiter.limit
    ).toHaveBeenCalledOnce();

    expect(
      mocks.resendVerificationCodeEmailCooldownLimiter.limit
    ).toHaveBeenCalledWith(
      "mock-resend-verification-email-cooldown-identifier"
    );

    expect(mocks.registerUser.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.resendVerificationCodeEmailCooldownLimiter.limit.mock
        .invocationCallOrder[0]
    );
  });

  it("does not initialize the resend cooldown when email submission fails", async () => {
    mocks.registerUser.mockResolvedValueOnce({
      user: {
        email: REGISTRATION_EMAIL,
      },
      verificationEmailSubmissionAccepted: false,
    });

    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "failed",
    });

    expect(mocks.createEmailIdentifier).not.toHaveBeenCalled();

    expect(
      mocks.resendVerificationCodeEmailCooldownLimiter.limit
    ).not.toHaveBeenCalled();
  });

  it("keeps registration successful when the cooldown is already active", async () => {
    mocks.resendVerificationCodeEmailCooldownLimiter.limit.mockResolvedValueOnce(
      {
        success: false,
        remaining: 0,
        limit: 1,
        reset: NOW + 60_000,
      }
    );

    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });
  });

  it("keeps registration successful when cooldown initialization fails", async () => {
    const limiterError = new Error("Redis connection failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.resendVerificationCodeEmailCooldownLimiter.limit.mockRejectedValueOnce(
      limiterError
    );

    const response = await registerAction(createValidFormData());

    expectRegisterSuccess(response, {
      email: REGISTRATION_EMAIL,
      emailSubmissionStatus: "accepted",
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "Could not initialize email verification cooldown.",
      limiterError
    );
  });
});

/*
 * ============================================================================
 * Database Connection
 * ============================================================================
 */

describe("Database connection", () => {
  it("returns an internal error when the database connection fails", async () => {
    const databaseError = new Error("MongoDB connection failed");

    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    mocks.connectDB.mockRejectedValueOnce(databaseError);

    const response = await registerAction(createValidFormData());

    expectErrorResponse(response, ERROR_CODES.INTERNAL_SERVER_ERROR);

    expect(response.error.message).toBe(INTERNAL_SERVER_ERROR_MESSAGE);

    expect(mocks.checkRateLimit).toHaveBeenCalledTimes(1);
    expect(mocks.connectDB).toHaveBeenCalledTimes(1);

    expect(mocks.registerUser).not.toHaveBeenCalled();

    expect(consoleErrorSpy).toHaveBeenCalledWith(databaseError);
  });
});
