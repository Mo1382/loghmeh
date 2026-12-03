import { redirect } from "next/navigation";

import { LockIcon } from "@/components/icons";

import VerificationCodePage from "@/components/ui/Auth/VerificationCodePage";
import VerifyResetCodeForm from "@/components/ui/Form/VerifyResetCodeForm";

import { isValidEmail } from "@/lib/validation/isValidEmail";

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

  return (
    <VerificationCodePage
      title="تأیید کد بازیابی رمز عبور"
      icon={LockIcon}
      headingId="verify-reset-code-heading"
      email={email}
    >
      <VerifyResetCodeForm email={email} />
    </VerificationCodePage>
  );
}
