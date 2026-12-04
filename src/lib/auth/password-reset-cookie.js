import { PASSWORD_RESET_TOKEN_TTL_SECONDS } from "@/constants/auth";

export const PASSWORD_RESET_TOKEN_COOKIE_NAME = "loghmeh-password-reset-token";

export const PASSWORD_RESET_TOKEN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/reset-password",
  maxAge: PASSWORD_RESET_TOKEN_TTL_SECONDS,
};
