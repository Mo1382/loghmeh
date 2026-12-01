import { describe, expect, test, vi } from "vitest";

import { ERROR_CODES } from "@/constants/error-codes";

import { clearNonPersistentRootError } from "@/utils/clear-non-persistent-root-error";

describe("clearNonPersistentRootError", () => {
  test("clears a non-persistent root error", () => {
    const getFieldState = vi.fn().mockReturnValue({
      error: {
        type: ERROR_CODES.RATE_LIMIT_EXCEEDED,
        message: "Please try again later.",
      },
    });

    const clearErrors = vi.fn();

    clearNonPersistentRootError({
      getFieldState,
      clearErrors,
    });

    expect(getFieldState).toHaveBeenCalledOnce();
    expect(getFieldState).toHaveBeenCalledWith("root.server");

    expect(clearErrors).toHaveBeenCalledOnce();
    expect(clearErrors).toHaveBeenCalledWith("root.server");
  });

  test("preserves RATE_LIMIT_UNAVAILABLE errors", () => {
    const getFieldState = vi.fn().mockReturnValue({
      error: {
        type: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
        message: "Rate limit service is unavailable.",
      },
    });

    const clearErrors = vi.fn();

    clearNonPersistentRootError({
      getFieldState,
      clearErrors,
    });

    expect(getFieldState).toHaveBeenCalledOnce();
    expect(getFieldState).toHaveBeenCalledWith("root.server");

    expect(clearErrors).not.toHaveBeenCalled();
  });

  test("does not call clearErrors when no root error exists", () => {
    const getFieldState = vi.fn().mockReturnValue({
      error: undefined,
    });

    const clearErrors = vi.fn();

    clearNonPersistentRootError({
      getFieldState,
      clearErrors,
    });

    expect(getFieldState).toHaveBeenCalledOnce();
    expect(getFieldState).toHaveBeenCalledWith("root.server");

    expect(clearErrors).not.toHaveBeenCalled();
  });
});
