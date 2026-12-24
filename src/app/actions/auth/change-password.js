"use server";

import {
  createActionErrorResponse,
  createActionSuccessResponse,
} from "@/lib/actions/action-response";

import {
  clearSessionCookie,
  setSessionCookie,
} from "@/lib/auth/session-cookie";

import { getCurrentSession } from "@/lib/auth/session-resolver";

import {
  createIpIdentifier,
  createUserIdentifier,
} from "@/lib/rate-limit/identifiers";

import { changePasswordLimiter } from "@/lib/rate-limit/policies";
import { checkRateLimit } from "@/lib/rate-limit/rate-limit";

import {
  createSessionForUser,
  revokeSessionByToken,
} from "@/services/session.service";

import { changePassword as changePasswordService } from "@/services/auth.service";

import { changePasswordSchema } from "@/validations/auth.validation";

import { connectDB } from "@/lib/db";

import { getClientIpAddress } from "@/lib/rate-limit/get-client-ip-address";

import { getSingleFormDataValue } from "@/lib/form-data/get-single-form-data-value";

import AppError from "@/lib/errors/AppError";
import { ERROR_CODES } from "@/constants/error-codes";

/*
 * ============================================================================
 * Constants
 * ============================================================================
 */

const RATE_LIMIT_IDENTIFIER_PREFIX = "auth:change-password";

const PASSWORD_CHANGE_SUCCESS_MESSAGE = "رمز عبور با موفقیت تغییر کرد.";

const SESSION_REISSUE_FAILED_MESSAGE =
  "رمز عبور با موفقیت تغییر کرد، اما ورود مجدد خودکار انجام نشد. لطفاً دوباره وارد شوید.";

/*
 * ============================================================================
 * FormData Extraction
 * ============================================================================
 */

/**
 * Extract the supported password-change fields from FormData.
 *
 * Additional fields are intentionally ignored.
 * Missing and duplicate values are returned as undefined and null,
 * respectively, so the validation schema can reject invalid input.
 *
 * @throws {AppError} If the input is not a FormData instance.
 */
function extractChangePasswordInput(formData) {
  if (!(formData instanceof FormData)) {
    throw new AppError(ERROR_CODES.INVALID_REQUEST, "درخواست نامعتبر است.", {
      statusCode: 400,
    });
  }

  return {
    currentPassword: getSingleFormDataValue(formData, "currentPassword"),
    newPassword: getSingleFormDataValue(formData, "newPassword"),
    confirmPassword: getSingleFormDataValue(formData, "confirmPassword"),
  };
}

/*
 * ============================================================================
 * Replacement Session
 * ============================================================================
 */

/**
 * Revoke a newly created Session when its browser Cookie cannot be written.
 *
 * The raw Session token is used only for the server-side revocation operation
 * and is never logged or returned to the Client.
 */
async function revokeReplacementSession(token) {
  try {
    await revokeSessionByToken(token);
  } catch (error) {
    console.error(
      "Failed to revoke a replacement Session after Cookie setup failed.",
      { errorName: error?.name }
    );
  }
}

/**
 * Clear the previous browser Session Cookie when a replacement Session
 * cannot be issued.
 *
 * The previous Session has already become invalid because the password
 * change incremented the User's sessionVersion.
 *
 * Cleanup is best-effort and must not replace the successful password-change
 * result.
 */
async function clearPreviousSessionCookie() {
  try {
    await clearSessionCookie();
  } catch (error) {
    console.error(
      "Failed to clear the stale Session Cookie after password change.",
      { errorName: error?.name }
    );
  }
}

/**
 * Create a replacement Session using the updated User sessionVersion
 * and store its opaque token in the HttpOnly browser Cookie.
 *
 * Returns true when the replacement Session is successfully issued.
 * Returns false when Session creation or Cookie setup fails.
 *
 * The password has already been changed before this function runs.
 * Therefore, a Session-reissue failure must not be reported as a
 * password-change failure.
 */
async function issueReplacementSession(sessionContext) {
  let token;

  try {
    const replacementSession = await createSessionForUser(sessionContext);

    token = replacementSession.token;

    await setSessionCookie(token, replacementSession.session);

    return true;
  } catch (error) {
    // Revoke the newly created database Session if Cookie setup failed.
    if (typeof token === "string" && token.length > 0) {
      await revokeReplacementSession(token);
    }

    // The previous Session is already invalid because sessionVersion
    // was incremented. Remove its stale browser Cookie when possible.
    await clearPreviousSessionCookie();

    console.error(
      "Could not issue a replacement Session after password change.",
      { errorName: error?.name }
    );

    return false;
  }
}

/*
 * ============================================================================
 * Change Password Action
 * ============================================================================
 */

/**
 * Change the authenticated User's password.
 *
 * The action:
 * 1. Applies the IP-based rate limit.
 * 2. Extracts and validates the submitted password fields.
 * 3. Connects to MongoDB and resolves the current authenticated Session.
 * 4. Applies the User-based rate limit.
 * 5. Delegates password verification and updating to the Auth Service.
 * 6. Creates a replacement Session using the updated sessionVersion.
 * 7. Sets the replacement Session's HttpOnly browser Cookie.
 *
 * The confirmation password is used only for input validation and is
 * never passed to the Auth Service.
 *
 * The raw Session token is never returned to the Client.
 *
 * Returns a standardized Action response.
 */
export async function changePasswordAction(formData) {
  try {
    const clientIp = await getClientIpAddress();

    // Apply the IP-based limit before processing the submitted data.
    await checkRateLimit({
      limiter: changePasswordLimiter,
      identifier: createIpIdentifier(RATE_LIMIT_IDENTIFIER_PREFIX, clientIp),
    });

    // Extract and validate the submitted fields.
    const input = extractChangePasswordInput(formData);

    const parsedInput = changePasswordSchema.safeParse(input);

    if (!parsedInput.success) {
      throw parsedInput.error;
    }

    // Session resolution and password operations require MongoDB.
    await connectDB();

    // Resolve the authenticated User exclusively from the browser Session.
    const currentSession = await getCurrentSession();

    const currentUser = currentSession?.user ?? null;

    // Apply the User-based limit when an authenticated User exists.
    // Unauthenticated requests are rejected by the Service's authentication
    // guard after the IP-based limit has already been applied.
    if (currentUser) {
      await checkRateLimit({
        limiter: changePasswordLimiter,
        identifier: createUserIdentifier(
          RATE_LIMIT_IDENTIFIER_PREFIX,
          currentUser._id.toString()
        ),
      });
    }

    // confirmPassword has already been validated by the schema.
    // Only the current and new passwords are required by the Service.
    const { sessionContext } = await changePasswordService(currentUser, {
      currentPassword: parsedInput.data.currentPassword,
      newPassword: parsedInput.data.newPassword,
    });

    // The password has been changed and the previous Sessions invalidated.
    // Issue a replacement Session for the current browser.
    const sessionReissued = await issueReplacementSession(sessionContext);

    return createActionSuccessResponse(
      { sessionReissued },
      sessionReissued
        ? PASSWORD_CHANGE_SUCCESS_MESSAGE
        : SESSION_REISSUE_FAILED_MESSAGE
    );
  } catch (error) {
    return createActionErrorResponse(error);
  }
}
