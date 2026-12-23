"use server";

import {
  createEmailIdentifier,
  createIpIdentifier,
} from "@/lib/rate-limit/identifiers";

import {
  forgotPasswordIpLimiter,
  forgotPasswordEmailLimiter,
  forgotPasswordEmailCooldownLimiter,
} from "@/lib/rate-limit/policies";

import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import {
  createActionSuccessResponse,
  createActionErrorResponse,
} from "@/lib/actions/action-response";

import { requestPasswordReset as requestPasswordResetService } from "@/services/auth.service";

import { forgotPasswordSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";

import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";

import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import AppError from "@/lib/errors/AppError";
import { ERROR_CODES } from "@/constants/error-codes";

import { PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS } from "@/constants/auth";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:forgot-password";

/*
 * ============================================================================
 * FormData Extraction
 * ============================================================================
 */

/**
 * Extract the supported email field from FormData.
 *
 * Additional fields are intentionally ignored.
 *
 * Missing and duplicate values are returned as undefined and null,
 * respectively, so validation can reject invalid input.
 *
 * @throws {AppError} If the input is not a FormData instance.
 */
function extractResendPasswordResetCodeInput(formData) {
  if (!(formData instanceof FormData)) {
    throw new AppError(ERROR_CODES.INVALID_REQUEST, "درخواست نامعتبر است.", {
      statusCode: 400,
    });
  }

  return {
    email: getSingleFormDataValue(formData, "email"),
  };
}

/*
 * ============================================================================
 * Resend Password Reset Code Action
 * ============================================================================
 */

/**
 * Request a new password-reset code.
 *
 * Applies IP-based and email-based rate limits, validates the submitted
 * email address, and delegates code replacement and email submission
 * to the authentication service.
 *
 * The Service returns the same generic response regardless of account
 * existence or password-reset eligibility.
 *
 * A successful response does not guarantee email delivery.
 *
 * Returns a standardized Action error response when validation,
 * rate limiting, or request processing fails.
 */
export async function requestPasswordResetCodeAction(formData) {
  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing the submitted data.
    await checkRateLimit({
      limiter: forgotPasswordIpLimiter,
      identifier: createIpIdentifier(RATE_LIMIT_IDENTIFIER_PREFIX, clientIp),
    });

    const input = extractResendPasswordResetCodeInput(formData);

    // Validate and normalize the submitted email.
    const parsedInput = forgotPasswordSchema.safeParse(input);

    if (!parsedInput.success) {
      throw parsedInput.error;
    }

    const { email } = parsedInput.data;

    const emailIdentifier = createEmailIdentifier(
      RATE_LIMIT_IDENTIFIER_PREFIX,
      email
    );

    // Enforce the minimum interval between password-reset requests.
    const cooldownCheckResult = await checkRateLimit({
      limiter: forgotPasswordEmailCooldownLimiter,
      identifier: emailIdentifier,
    });

    // Enforce the email-based request limit.
    await checkRateLimit({
      limiter: forgotPasswordEmailLimiter,
      identifier: emailIdentifier,
    });

    await connectDB();

    // Replace the previous reset code and submit a new reset email.
    const serviceResult = await requestPasswordResetService({ email });

    // A successful request must always provide a valid public message.
    const successMessage = serviceResult?.message;

    if (
      typeof successMessage !== "string" ||
      successMessage.trim().length === 0
    ) {
      throw new Error(
        "Password-reset request service returned an invalid success message."
      );
    }

    const cooldownSeconds = Math.min(
      PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
      Math.max(0, Math.ceil((cooldownCheckResult.reset - Date.now()) / 1000))
    );

    return createActionSuccessResponse({ cooldownSeconds }, successMessage);
  } catch (error) {
    return createActionErrorResponse(error);
  }
}
