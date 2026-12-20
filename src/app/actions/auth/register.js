"use server";

import {
  createEmailIdentifier,
  createIpIdentifier,
} from "@/lib/rate-limit/identifiers";

import {
  registerIpLimiter,
  resendVerificationCodeEmailCooldownLimiter,
} from "@/lib/rate-limit/policies";
import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import {
  createActionErrorResponse,
  createActionSuccessResponse,
} from "@/lib/actions/action-response";

import { registerUser } from "@/services/auth.service";

import { registerUserSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";

import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";

import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import { ERROR_CODES } from "@/constants/error-codes";
import AppError from "@/lib/errors/AppError";

/*
 * ============================================================================
 * FormData Extraction
 * ============================================================================
 */

/**
 * Extract the supported registration fields from FormData.
 *
 * Additional fields are intentionally ignored.
 * Missing and duplicate values are passed to the schema as undefined
 * and null, respectively, so validation can reject invalid input
 * or apply the declared defaults.
 *
 * @throws {AppError} If the input is not a FormData instance.
 */
function extractRegisterInput(formData) {
  if (!(formData instanceof FormData)) {
    throw new AppError(ERROR_CODES.INVALID_REQUEST, "درخواست نامعتبر است.", {
      statusCode: 400,
    });
  }

  return {
    username: getSingleFormDataValue(formData, "username"),
    email: getSingleFormDataValue(formData, "email"),
    password: getSingleFormDataValue(formData, "password"),
    title: getSingleFormDataValue(formData, "title"),
  };
}

/*
 * ============================================================================
 * Register Action
 * ============================================================================
 */

/**
 * Register a new user and submit an email-verification code.
 *
 * The account and verification code are created atomically by the
 * authentication service.
 *
 * A failed email submission does not undo a successfully created account.
 *
 * On successful account creation, returns the email address and
 * verification-email submission status.
 *
 * Returns a standardized Action error response when registration fails.
 */
export async function registerAction(formData) {
  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing registration data.
    await checkRateLimit({
      limiter: registerIpLimiter,
      identifier: createIpIdentifier("auth:register", clientIp),
    });

    const input = extractRegisterInput(formData);

    const parsedInput = registerUserSchema.safeParse(input);

    if (!parsedInput.success) {
      throw parsedInput.error;
    }

    await connectDB();

    const result = await registerUser(parsedInput.data);

    const email = result.user.email;

    const verificationEmailSubmissionAccepted =
      result.verificationEmailSubmissionAccepted;

    if (result.verificationEmailSubmissionAccepted) {
      try {
        const cooldownIdentifier = createEmailIdentifier(
          "auth:resend-verification-code",
          email
        );

        const cooldownResult =
          await resendVerificationCodeEmailCooldownLimiter.limit(
            cooldownIdentifier
          );

        if (
          !cooldownResult ||
          cooldownResult.reason === "timeout" ||
          typeof cooldownResult.success !== "boolean"
        ) {
          throw new Error(
            "Could not confirm email verification cooldown initialization."
          );
        }
      } catch (error) {
        console.error(
          "Could not initialize email verification cooldown.",
          error
        );
      }
    }

    return createActionSuccessResponse({
      email,
      emailSubmissionStatus: verificationEmailSubmissionAccepted
        ? "accepted"
        : "failed",
    });
  } catch (error) {
    return createActionErrorResponse(error);
  }
}
