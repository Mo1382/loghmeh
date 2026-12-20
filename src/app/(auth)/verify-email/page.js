import { redirect } from "next/navigation";

import { MailIcon } from "@/components/icons";

import { ERROR_CODES } from "@/constants/error-codes";

import VerificationCodePage from "@/components/ui/Auth/VerificationCodePage";
import VerifyEmailForm from "@/components/ui/Form/VerifyEmailForm";

import { isValidEmail } from "@/lib/validation/isValidEmail";

import { RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS } from "@/constants/auth";

import { resendVerificationCodeEmailCooldownLimiter } from "@/lib/rate-limit/policies";

import { createEmailIdentifier } from "@/lib/rate-limit/identifiers";

import { getRateLimitCooldownSeconds } from "@/lib/rate-limit/rate-limit";

/*
 * ============================================================================
 * Metadata
 * ============================================================================
 */

export const metadata = {
  title: "تأیید ایمیل",
  description: "تأیید آدرس ایمیل حساب کاربری لقمه",
};

/*
 * ============================================================================
 * Verify Email Page
 * ============================================================================
 */

export default async function VerifyEmailPage({ searchParams }) {
  const query = await searchParams;

  const email =
    typeof query?.email === "string" ? query.email.trim().toLowerCase() : "";

  const emailSubmissionStatus =
    query?.emailSubmissionStatus === "accepted" ||
    query?.emailSubmissionStatus === "failed"
      ? query.emailSubmissionStatus
      : null;

  // A valid email address is required to continue email verification.
  if (!isValidEmail(email)) {
    redirect("/register");
  }

  let initialResendCooldownSeconds = RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS;

  try {
    initialResendCooldownSeconds = await getRateLimitCooldownSeconds({
      limiter: resendVerificationCodeEmailCooldownLimiter,
      identifier: createEmailIdentifier("auth:resend-verification-code", email),
    });
  } catch (error) {
    if (error?.code !== ERROR_CODES.RATE_LIMIT_UNAVAILABLE) {
      console.error(
        "Could not read email verification resend cooldown.",
        error
      );
    }
  }

  return (
    <VerificationCodePage
      title="تأیید ایمیل"
      icon={MailIcon}
      headingId="verify-email-heading"
      email={email}
      emailSubmissionStatus={emailSubmissionStatus}
    >
      <VerifyEmailForm
        email={email}
        initialResendCooldownSeconds={initialResendCooldownSeconds}
      />
    </VerificationCodePage>
  );
}
