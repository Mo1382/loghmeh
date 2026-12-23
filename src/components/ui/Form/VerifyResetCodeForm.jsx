import { verifyResetCodeAction } from "@/app/actions/auth/verify-reset-code";
import { requestPasswordResetCodeAction } from "@/app/actions/auth/request-password-reset-code";

import VerificationCodeForm from "./VerificationCodeForm";

import { PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS } from "@/constants/auth";

/*
 * ============================================================================
 * VerifyResetCodeForm
 * ============================================================================
 */

export default function VerifyResetCodeForm({
  email,
  initialResendCooldownSeconds = PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS,
}) {
  return (
    <VerificationCodeForm
      email={email}
      submitAction={verifyResetCodeAction}
      resendAction={requestPasswordResetCodeAction}
      successPath="/reset-password"
      backPath="/forgot-password"
      successNavigation="push"
      submitLabel="تأیید"
      submitLoadingLabel="در حال بررسی..."
      ariaLabelledBy="verify-reset-code-heading"
      resendCooldownSeconds={PASSWORD_RESET_CODE_RESEND_COOLDOWN_SECONDS}
      initialResendCooldownSeconds={initialResendCooldownSeconds}
    />
  );
}
