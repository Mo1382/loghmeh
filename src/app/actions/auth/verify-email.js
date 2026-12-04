"use server";

import { redirect, RedirectType } from "next/navigation";

import {
  createEmailIdentifier,
  createIpIdentifier,
} from "@/lib/rate-limit/identifiers";

import {
  verifyEmailIpLimiter,
  verifyEmailEmailLimiter,
} from "@/lib/rate-limit/policies";

import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import { createActionErrorResponse } from "@/lib/actions/action-response";

import { verifyEmail as verifyEmailService } from "@/services/auth.service";

import { emailAndVerificationCodeSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";

import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";

import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import AppError from "@/lib/errors/AppError";
import { ERROR_CODES } from "@/constants/error-codes";

const EMAIL_VERIFICATION_FAILED_MESSAGE =
  "در حال حاضر امکان تأیید ایمیل با اطلاعات واردشده وجود ندارد. لطفاً اطلاعات را بررسی کرده و دوباره تلاش کنید.";

/**
 * Internal errors that must not reveal the user's account state
 * or verification-code status to the client.
 */
const HIDDEN_EMAIL_VERIFICATION_ERROR_CODES = new Set([
  ERROR_CODES.USER_NOT_FOUND,
  ERROR_CODES.EMAIL_ALREADY_VERIFIED,
  ERROR_CODES.FORBIDDEN,
  ERROR_CODES.VERIFICATION_CODE_NOT_FOUND,
  ERROR_CODES.INVALID_VERIFICATION_CODE,
]);

/**
 * Log an email-verification failure without exposing user data.
 */
function logEmailVerificationFailure(error) {
  console.warn("Email verification attempt rejected.", {
    event: "auth.email_verification.rejected",
    errorCode: error.code,
  });
}

/**
 * Create a public error response without exposing sensitive
 * email-verification states.
 */
function createVerifyEmailErrorResponse(error) {
  if (
    error instanceof AppError &&
    HIDDEN_EMAIL_VERIFICATION_ERROR_CODES.has(error.code)
  ) {
    logEmailVerificationFailure(error);

    return {
      success: false,
      error: {
        code: ERROR_CODES.EMAIL_VERIFICATION_FAILED,
        message: EMAIL_VERIFICATION_FAILED_MESSAGE,
        fieldErrors: {},
        formErrors: [],
      },
    };
  }

  return createActionErrorResponse(error);
}

// ============================================================================
// FormData Extraction
// ============================================================================

/**
 * Extract the supported email-verification fields from FormData.
 *
 * Additional fields are intentionally ignored.
 *
 * Missing and duplicate values are returned as undefined and null,
 * respectively, so validation can reject invalid input.
 *
 * @throws {AppError} If the input is not a FormData instance.
 */
function extractVerifyEmailInput(formData) {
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

// ============================================================================
// Verify Email Action
// ============================================================================

/**
 * Verify a user's email address using the submitted verification code.
 *
 * Applies IP-based and email-based rate limits, validates the submitted
 * data, and delegates verification and code consumption to the service.
 *
 * Returns a standardized Action error response when verification fails.
 * Redirects to the login page after successful verification.
 */
export async function verifyEmailAction(formData) {
  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing the submitted data.
    await checkRateLimit({
      limiter: verifyEmailIpLimiter,
      identifier: createIpIdentifier("auth:verify-email", clientIp),
    });

    const input = extractVerifyEmailInput(formData);

    // Validate and normalize the submitted fields.
    const parsedInput = emailAndVerificationCodeSchema.safeParse(input);

    if (!parsedInput.success) {
      throw parsedInput.error;
    }

    // Apply the email-based limit after validating both fields.
    await checkRateLimit({
      limiter: verifyEmailEmailLimiter,
      identifier: createEmailIdentifier(
        "auth:verify-email",
        parsedInput.data.email
      ),
    });

    await connectDB();

    // Verify the code and consume it atomically through the service.
    await verifyEmailService(parsedInput.data);
  } catch (error) {
    return createVerifyEmailErrorResponse(error);
  }

  // Redirect only after successful email verification.
  redirect("/login", RedirectType.replace);
}
