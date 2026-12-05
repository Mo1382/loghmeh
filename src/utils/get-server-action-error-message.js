import { ERROR_CODES } from "@/constants/error-codes";

import { getFirstErrorMessage } from "@/utils/get-first-error-message";

/**
 * Get a user-facing message from a standardized Server Action error.
 *
 * Rate-limit responses use their retryAfter value when available.
 */
export function getServerActionErrorMessage(error, fallbackMessage) {
  const retryAfter =
    error?.code === ERROR_CODES.RATE_LIMIT_EXCEEDED &&
    Number.isSafeInteger(error.retryAfter) &&
    error.retryAfter > 0
      ? error.retryAfter
      : null;

  if (retryAfter !== null) {
    return `لطفاً ${retryAfter.toLocaleString("fa-IR")} ثانیه دیگر تلاش کنید.`;
  }

  return (
    getFirstErrorMessage(error?.formErrors) ||
    getFirstErrorMessage(error?.message) ||
    fallbackMessage
  );
}
