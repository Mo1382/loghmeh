import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { RefreshIcon } from "@/components/icons";

import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";
import ResetPasswordForm from "@/components/ui/Form/ResetPasswordForm";

import { PASSWORD_RESET_TOKEN_COOKIE_NAME } from "@/lib/auth/password-reset-cookie";

/*
 * ============================================================================
 * Metadata
 * ============================================================================
 */

export const metadata = {
  title: "بازیابی رمز عبور",
  description: "تعیین رمز عبور جدید برای حساب کاربری لقمه",
};

/*
 * ============================================================================
 * Reset Password Page
 * ============================================================================
 */

export default async function ResetPasswordPage() {
  // Read the password-reset token from the HttpOnly cookie.
  const cookieStore = await cookies();

  const resetToken = cookieStore.get(PASSWORD_RESET_TOKEN_COOKIE_NAME)?.value;

  // A reset token must exist before displaying the password-reset form.
  if (typeof resetToken !== "string" || resetToken.trim().length === 0) {
    redirect("/forgot-password");
  }

  return (
    <>
      <AuthDesktopIllustration />

      <AuthPageContent
        title="بازیابی رمز عبور"
        icon={RefreshIcon}
        headingId="reset-password-heading"
      >
        <ResetPasswordForm />
      </AuthPageContent>
    </>
  );
}
