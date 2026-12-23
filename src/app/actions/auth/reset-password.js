"use server";

import { cookies } from "next/headers";

import {
  createActionErrorResponse,
  createActionSuccessResponse,
} from "@/lib/actions/action-response";

import { createIpIdentifier } from "@/lib/rate-limit/identifiers";

import { resetPasswordLimiter } from "@/lib/rate-limit/policies";
import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import { resetPassword as resetPasswordService } from "@/services/auth.service";
import { resetPasswordSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";
import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";
import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import {
  PASSWORD_RESET_TOKEN_COOKIE_NAME,
  PASSWORD_RESET_TOKEN_COOKIE_OPTIONS,
} from "@/lib/auth/password-reset-cookie";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:reset-password";

const INVALID_RESET_TOKEN_MESSAGE =
  "نشست بازیابی رمز عبور معتبر نیست. لطفاً فرایند بازیابی رمز عبور را از ابتدا انجام دهید.";

// These errors mean the reset authorization is no longer usable. Keep the
// cookie when validation, rate limiting, or transient infrastructure fails.
const INVALID_RESET_AUTHORIZATION_CODES = new Set([
  ERROR_CODES.PASSWORD_RESET_CODE_INVALID,
  ERROR_CODES.PASSWORD_RESET_TOKEN_EXPIRED,
  ERROR_CODES.USER_NOT_FOUND,
  ERROR_CODES.FORBIDDEN,
  ERROR_CODES.SESSION_VERSION_LIMIT_REACHED,
]);

/*
 * ============================================================================
 * FormData Extraction
 * ============================================================================
 */

/**
 * Extract the supported new-password fields from FormData.
 *
 * Additional fields are intentionally ignored.
 * Missing and duplicate values are returned as undefined and null,
 * respectively, so the validation schema can reject them.
 *
 * @throws {AppError} If the input is not a FormData instance.
 */
function extractResetPasswordInput(formData) {
  if (!(formData instanceof FormData)) {
    throw new AppError(ERROR_CODES.INVALID_REQUEST, "درخواست نامعتبر است.", {
      statusCode: 400,
    });
  }

  return {
    newPassword: getSingleFormDataValue(formData, "newPassword"),
    confirmPassword: getSingleFormDataValue(formData, "confirmPassword"),
  };
}

/*
 * ============================================================================
 * Password Reset Cookie Cleanup
 * ============================================================================
 */

/**
 * Expire the password-reset token cookie while preserving its original
 * path and security attributes.
 *
 * Cleanup is best-effort after the token has been consumed or determined to
 * be unusable. A cleanup failure must not replace the primary Action result.
 */
function clearPasswordResetCookie(cookieStore) {
  try {
    cookieStore.set(PASSWORD_RESET_TOKEN_COOKIE_NAME, "", {
      ...PASSWORD_RESET_TOKEN_COOKIE_OPTIONS,
      maxAge: 0,
      expires: new Date(0),
    });
  } catch (error) {
    // Never log the reset token or cookie value.
    console.error("Could not clear the password-reset token cookie.", {
      errorName: error?.name,
    });
  }
}

/*
 * ============================================================================
 * Reset Password Action
 * ============================================================================
 */

/**
 * Reset the account password using the short-lived token stored in the
 * HttpOnly password-reset cookie.
 *
 * The reset token is never accepted from FormData or returned to the Client.
 * The IP-based rate limit is applied before processing the submitted fields.
 *
 * On success, the Service consumes the reset authorization and updates the
 * password atomically. The reset cookie is then expired and a standardized
 * success response is returned.
 *
 * An expired or invalid reset authorization also causes the stale cookie to
 * be expired. Validation, rate-limit, and transient infrastructure failures
 * preserve the cookie so the user can correct the input or retry.
 *
 * Returns a standardized Action error response when rate limiting,
 * validation, token verification, or password reset fails.
 */
export async function resetPasswordAction(formData) {
  let cookieStore;
  let hasResetTokenCookie = false;

  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing the submitted data.
    await checkRateLimit({
      limiter: resetPasswordLimiter,
      identifier: createIpIdentifier(RATE_LIMIT_IDENTIFIER_PREFIX, clientIp),
    });

    const input = extractResetPasswordInput(formData);

    // Validate both password fields and their equality.
    const parsedInput = resetPasswordSchema.safeParse(input);

    if (!parsedInput.success) {
      throw parsedInput.error;
    }

    // Read the reset token only from the HttpOnly cookie.
    cookieStore = await cookies();

    const resetTokenCookie = cookieStore.get(PASSWORD_RESET_TOKEN_COOKIE_NAME);

    hasResetTokenCookie = Boolean(resetTokenCookie);

    const resetToken = resetTokenCookie?.value;

    if (typeof resetToken !== "string" || resetToken.length === 0) {
      throw new AppError(
        ERROR_CODES.PASSWORD_RESET_CODE_INVALID,
        INVALID_RESET_TOKEN_MESSAGE,
        { statusCode: 400 }
      );
    }

    await connectDB();

    // The Service verifies the token, consumes the reset authorization,
    // hashes the new password, and updates the user in a transaction.
    await resetPasswordService({
      resetToken,
      newPassword: parsedInput.data.newPassword,
    });

    // The token has been consumed; expire its browser cookie.
    clearPasswordResetCookie(cookieStore);

    return createActionSuccessResponse();
  } catch (error) {
    // An invalid or expired authorization cannot be used again. Clear only
    // that stale cookie; keep it for correctable or transient failures.
    if (
      cookieStore &&
      hasResetTokenCookie &&
      INVALID_RESET_AUTHORIZATION_CODES.has(error?.code)
    ) {
      clearPasswordResetCookie(cookieStore);
    }

    return createActionErrorResponse(error);
  }
}
