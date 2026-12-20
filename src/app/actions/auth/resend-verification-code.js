"use server";

import {
  createEmailIdentifier,
  createIpIdentifier,
} from "@/lib/rate-limit/identifiers";

import {
  resendVerificationCodeIpLimiter,
  resendVerificationCodeEmailLimiter,
  resendVerificationCodeEmailCooldownLimiter,
} from "@/lib/rate-limit/policies";

import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import {
  createActionSuccessResponse,
  createActionErrorResponse,
} from "@/lib/actions/action-response";

import { resendVerificationCode as resendVerificationCodeService } from "@/services/auth.service";

import { forgotPasswordSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";

import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";

import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import AppError from "@/lib/errors/AppError";
import { ERROR_CODES } from "@/constants/error-codes";

import { RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS } from "@/constants/auth";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const RESEND_VERIFICATION_CODE_SUCCESS_MESSAGE =
  "در صورت واجد شرایط بودن حساب، کد تأیید ارسال خواهد شد.";

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:resend-verification-code";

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
function extractResendVerificationCodeInput(formData) {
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
 * Resend Verification Code Action
 * ============================================================================
 */

/**
 * Request a new email-verification code.
 *
 * Applies IP-based and email-based rate limits, validates the submitted
 * email address, and delegates code replacement and email submission
 * to the authentication service.
 *
 * Returns the same generic success response when the request passes
 * validation and rate limiting and the Service completes without throwing,
 * regardless of account existence or email-verification eligibility.
 *
 * A successful response does not guarantee email delivery.
 *
 * Returns a standardized Action error response when validation,
 * rate limiting, or request processing fails.
 */
export async function resendVerificationCodeAction(formData) {
  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing the submitted data.
    await checkRateLimit({
      limiter: resendVerificationCodeIpLimiter,
      identifier: createIpIdentifier(RATE_LIMIT_IDENTIFIER_PREFIX, clientIp),
    });

    const input = extractResendVerificationCodeInput(formData);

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

    // Enforce the minimum interval between resend requests.
    const cooldownCheckResult = await checkRateLimit({
      limiter: resendVerificationCodeEmailCooldownLimiter,
      identifier: emailIdentifier,
    });

    // Enforce the overall email-based request limit.
    await checkRateLimit({
      limiter: resendVerificationCodeEmailLimiter,
      identifier: emailIdentifier,
    });

    await connectDB();

    // Delegate code replacement and email submission to the Service.
    await resendVerificationCodeService({ email });

    const cooldownSeconds = Math.min(
      RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS,
      Math.max(0, Math.ceil((cooldownCheckResult.reset - Date.now()) / 1000))
    );

    // Keep the public response independent of the Service result.
    return createActionSuccessResponse(
      { cooldownSeconds },
      RESEND_VERIFICATION_CODE_SUCCESS_MESSAGE
    );
  } catch (error) {
    return createActionErrorResponse(error);
  }
}
