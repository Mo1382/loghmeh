export const USERNAME_PATTERN =
  /^[a-zA-Z0-9_اآبپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی-]+$/;

export const INSTAGRAM_PATTERN = /^https:\/\/(www\.)?instagram\.com\//i;
export const TELEGRAM_PATTERN = /^https:\/\/(www\.)?(t\.me|telegram\.me)\//i;
export const X_PATTERN = /^https:\/\/(www\.)?(x\.com|twitter\.com)\//i;

export const EMAIL_PATTERN = /^(?!.*\.\.)[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DECIMAL_TOLERANCE = 1e-10;

export const SLUG_PATTERN = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*$/u;
