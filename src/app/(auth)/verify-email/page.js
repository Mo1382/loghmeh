import { redirect } from "next/navigation";

import { MailIcon } from "@/components/icons";

import VerificationCodePage from "@/components/ui/Auth/VerificationCodePage";
import VerifyEmailForm from "@/components/ui/Form/VerifyEmailForm";

import { isValidEmail } from "@/lib/validation/isValidEmail";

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
        emailSubmissionStatus={emailSubmissionStatus}
      />
    </VerificationCodePage>
  );
}
