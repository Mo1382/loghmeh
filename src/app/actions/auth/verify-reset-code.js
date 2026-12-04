"use server";

import { cookies } from "next/headers";
import { redirect, RedirectType } from "next/navigation";

import {
  createEmailIdentifier,
  createIpIdentifier,
} from "@/lib/rate-limit/identifiers";

import { verifyPasswordResetLimiter } from "@/lib/rate-limit/policies";

import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import { createActionErrorResponse } from "@/lib/actions/action-response";

import { verifyPasswordResetCode as verifyPasswordResetCodeService } from "@/services/auth.service";

import { emailAndVerificationCodeSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";

import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";

import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import AppError from "@/lib/errors/AppError";
import { ERROR_CODES } from "@/constants/error-codes";

import {
  PASSWORD_RESET_TOKEN_COOKIE_NAME,
  PASSWORD_RESET_TOKEN_COOKIE_OPTIONS,
} from "@/lib/auth/password-reset-cookie";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:verify-password-reset";

/*
 * ============================================================================
 * FormData Extraction
 * ============================================================================
 */

/**
 * Extract the supported email and verification-code fields from FormData.
 *
 * Additional fields are intentionally ignored.
 *
 * Missing and duplicate values are returned as undefined and null,
 * respectively, so validation can reject invalid input.
 *
 * @throws {AppError} If the input is not a FormData instance.
 */
function extractVerifyResetCodeInput(formData) {
  if (!(formData instanceof FormData)) {
    throw new AppError(ERROR_CODES.INVALID_REQUEST, "درخواست نامعتبر است.", {
      statusCode: 400,
    });
  }

  return {
    email: getSingleFormDataValue(formData, "email"),
    code: getSingleFormDataValue(formData, "code"),
  };
}

/*
 * ============================================================================
 * Verify Reset Code Action
 * ============================================================================
 */

/**
 * Verify a password-reset code and issue a short-lived reset token.
 *
 * Applies IP-based and email-based rate limits, validates the submitted
 * data, and delegates code verification and token generation to the Service.
 *
 * On success, stores the reset token in an HttpOnly cookie and redirects
 * the user to the password-reset page.
 *
 * Returns a standardized Action error response when validation,
 * rate limiting, or verification fails.
 */
export async function verifyResetCodeAction(formData) {
  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing the submitted data.
    await checkRateLimit({
      limiter: verifyPasswordResetLimiter,
      identifier: createIpIdentifier(RATE_LIMIT_IDENTIFIER_PREFIX, clientIp),
    });

    const input = extractVerifyResetCodeInput(formData);

    // Validate and normalize the submitted fields.
    const parsedInput = emailAndVerificationCodeSchema.safeParse(input);

    if (!parsedInput.success) {
      throw parsedInput.error;
    }

    const { email, code } = parsedInput.data;

    // Apply the email-based limit after validating both fields.
    await checkRateLimit({
      limiter: verifyPasswordResetLimiter,
      identifier: createEmailIdentifier(RATE_LIMIT_IDENTIFIER_PREFIX, email),
    });

    await connectDB();

    // Verify the reset code and generate a short-lived reset token.
    const serviceResult = await verifyPasswordResetCodeService({
      email,
      code,
    });

    const resetToken = serviceResult?.resetToken;

    // A successful verification must always produce a usable reset token.
    if (typeof resetToken !== "string" || resetToken.trim().length === 0) {
      throw new Error(
        "Password-reset verification service returned an invalid reset token."
      );
    }

    // Store the reset token in a secure, HttpOnly cookie.
    const cookieStore = await cookies();

    cookieStore.set(
      PASSWORD_RESET_TOKEN_COOKIE_NAME,
      resetToken,
      PASSWORD_RESET_TOKEN_COOKIE_OPTIONS
    );
  } catch (error) {
    return createActionErrorResponse(error);
  }

  // Redirect only after successful code verification and cookie creation.
  redirect("/reset-password", RedirectType.replace);
}
