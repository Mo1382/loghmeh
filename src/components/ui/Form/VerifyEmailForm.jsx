import { verifyEmailAction } from "@/app/actions/auth/verify-email";
import { resendVerificationCodeAction } from "@/app/actions/auth/resend-verification-code";

import VerificationCodeForm from "./VerificationCodeForm";

import { RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS } from "@/constants/auth";

/*
 * ============================================================================
 * VerifyEmailForm
 * ============================================================================
 */

export default function VerifyEmailForm({
  email,
  emailSubmissionStatus = null,
}) {
  return (
    <VerificationCodeForm
      email={email}
      submitAction={verifyEmailAction}
      resendAction={resendVerificationCodeAction}
      successPath="/login"
      backPath="/register"
      submitLabel="تأیید ایمیل"
      submitLoadingLabel="در حال تأیید..."
      ariaLabelledBy="verify-email-heading"
      resendCooldownSeconds={RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS}
      initialResendCooldownSeconds={
        emailSubmissionStatus === "failed"
          ? 0
          : RESEND_VERIFICATION_CODE_COOLDOWN_SECONDS
      }
    />
  );
}
