import { redirect } from "next/navigation";

import { RefreshIcon } from "@/components/icons";

import VerificationCodePage from "@/components/ui/Auth/VerificationCodePage";
import VerifyResetCodeForm from "@/components/ui/Form/VerifyResetCodeForm";

import { isValidEmail } from "@/lib/validation/isValidEmail";

import { PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS } from "@/constants/auth";

import { forgotPasswordEmailCooldownLimiter } from "@/lib/rate-limit/policies";

import { createEmailIdentifier } from "@/lib/rate-limit/identifiers";

import { getRateLimitCooldownSeconds } from "@/lib/rate-limit/rate-limit";

import { ERROR_CODES } from "@/constants/error-codes";

/*
 * ============================================================================
 * Metadata
 * ============================================================================
 */

export const metadata = {
  title: "تأیید کد بازیابی رمز عبور",
  description: "تأیید کد بازیابی رمز عبور حساب کاربری لقمه",
};

/*
 * ============================================================================
 * Verify Reset Code Page
 * ============================================================================
 */

export default async function VerifyResetCodePage({ searchParams }) {
  const params = await searchParams;

  const email =
    typeof params?.email === "string" ? params.email.trim().toLowerCase() : "";

  // A valid email address is required to continue password recovery.
  if (!isValidEmail(email)) {
    redirect("/forgot-password");
  }

  let initialResendCooldownSeconds =
    PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS;

  try {
    initialResendCooldownSeconds = await getRateLimitCooldownSeconds({
      limiter: forgotPasswordEmailCooldownLimiter,
      identifier: createEmailIdentifier("auth:forgot-password", email),
    });
  } catch (error) {
    if (error?.code !== ERROR_CODES.RATE_LIMIT_UNAVAILABLE) {
      console.error("Could not read password reset resend cooldown.", error);
    }
  }

  return (
    <VerificationCodePage
      title="بازیابی رمز عبور"
      icon={RefreshIcon}
      headingId="verify-reset-code-heading"
      email={email}
    >
      <VerifyResetCodeForm
        email={email}
        initialResendCooldownSeconds={initialResendCooldownSeconds}
      />
    </VerificationCodePage>
  );
}
