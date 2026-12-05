import { describe, expect, test } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";

import { getServerActionErrorMessage } from "@/utils/get-server-action-error-message";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const FALLBACK_MESSAGE = "خطای پیش‌فرض.";

const FORM_ERROR_MESSAGE = "خطای مربوط به فرم.";

const SERVER_ERROR_MESSAGE = "خطای عمومی سرور.";

/*
 * ============================================================================
 * Rate Limit Errors
 * ============================================================================
 */

describe("when the error is a rate-limit error", () => {
  test("returns the retry-after message for a valid retryAfter value", () => {
    const error = {
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfter: 45,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      "لطفاً ۴۵ ثانیه دیگر تلاش کنید."
    );
  });

  test("prioritizes retryAfter over form and general error messages", () => {
    const error = {
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfter: 60,
      formErrors: [FORM_ERROR_MESSAGE],
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      "لطفاً ۶۰ ثانیه دیگر تلاش کنید."
    );
  });

  test.each([
    ["zero", 0],
    ["negative", -1],
    ["fractional", 1.5],
    ["string", "45"],
    ["null", null],
    ["undefined", undefined],
    ["NaN", NaN],
    ["infinity", Infinity],
    ["unsafe integer", Number.MAX_SAFE_INTEGER + 1],
  ])("does not use an invalid retryAfter value: %s", (_label, retryAfter) => {
    const error = {
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfter,
      formErrors: [FORM_ERROR_MESSAGE],
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FORM_ERROR_MESSAGE
    );
  });

  test("ignores retryAfter when the error code is not RATE_LIMIT_EXCEEDED", () => {
    const error = {
      code: ERROR_CODES.INTERNAL_SERVER_ERROR,
      retryAfter: 45,
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      SERVER_ERROR_MESSAGE
    );
  });

  test("uses the fallback message when retryAfter is invalid and no other message exists", () => {
    const error = {
      code: ERROR_CODES.RATE_LIMIT_EXCEEDED,
      retryAfter: 0,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FALLBACK_MESSAGE
    );
  });
});

/*
 * ============================================================================
 * Form Error Messages
 * ============================================================================
 */

describe("when formErrors are available", () => {
  test("returns the first valid form error even when a general message exists", () => {
    const error = {
      formErrors: ["", FORM_ERROR_MESSAGE, "خطای دوم."],
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FORM_ERROR_MESSAGE
    );
  });

  test("skips invalid and whitespace-only form errors", () => {
    const error = {
      formErrors: [null, undefined, 123, "", "   ", "\n\t", FORM_ERROR_MESSAGE],
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FORM_ERROR_MESSAGE
    );
  });

  test("falls back to the general error message when formErrors are empty", () => {
    const error = {
      formErrors: [],
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      SERVER_ERROR_MESSAGE
    );
  });

  test("falls back to the general error message when formErrors are invalid", () => {
    const error = {
      formErrors: [null, undefined, 123, "", "   "],
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      SERVER_ERROR_MESSAGE
    );
  });
});

/*
 * ============================================================================
 * General Error Messages
 * ============================================================================
 */

describe("when no valid form error is available", () => {
  test("returns the general error message", () => {
    const error = {
      message: SERVER_ERROR_MESSAGE,
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      SERVER_ERROR_MESSAGE
    );
  });

  test("returns the first valid message when message is an array", () => {
    const error = {
      message: ["", SERVER_ERROR_MESSAGE, "خطای دوم."],
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      SERVER_ERROR_MESSAGE
    );
  });

  test("uses the fallback message when the general error message is empty", () => {
    const error = {
      message: "",
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FALLBACK_MESSAGE
    );
  });

  test("uses the fallback message when the general error message contains only whitespace", () => {
    const error = {
      message: "   \n\t  ",
    };

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FALLBACK_MESSAGE
    );
  });

  test("uses the fallback message when no error messages exist", () => {
    const error = {};

    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FALLBACK_MESSAGE
    );
  });
});

/*
 * ============================================================================
 * Invalid Error Inputs
 * ============================================================================
 */

describe("when the error input is invalid", () => {
  test.each([
    ["null", null],
    ["undefined", undefined],
    ["string", "invalid error"],
    ["number", 123],
    ["boolean", false],
  ])("returns the fallback message for %s input", (_label, error) => {
    expect(getServerActionErrorMessage(error, FALLBACK_MESSAGE)).toBe(
      FALLBACK_MESSAGE
    );
  });
});
