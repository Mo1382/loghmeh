import { ERROR_CODES } from "@/constants/error-codes";

const PERSISTENT_ROOT_ERROR_CODES = new Set([
  ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
]);

export function clearNonPersistentRootError({ getFieldState, clearErrors }) {
  const rootError = getFieldState("root.server").error;

  if (rootError && !PERSISTENT_ROOT_ERROR_CODES.has(rootError.type)) {
    clearErrors("root.server");
  }
}
