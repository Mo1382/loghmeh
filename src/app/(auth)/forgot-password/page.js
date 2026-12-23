import { RefreshIcon } from "@/components/icons";

import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";
import ForgotPasswordForm from "@/components/ui/Form/ForgotPasswordForm";

/*
 * ============================================================================
 * Metadata
 * ============================================================================
 */

export const metadata = {
  title: "بازیابی رمز عبور",
  description: "بازیابی رمز عبور حساب کاربری لقمه",
};

/*
 * ============================================================================
 * Forgot Password Page
 * ============================================================================
 */

export default function ForgotPasswordPage() {
  return (
    <>
      <AuthDesktopIllustration />

      <AuthPageContent
        title="بازیابی رمز عبور"
        icon={RefreshIcon}
        headingId="forgot-password-heading"
      >
        <ForgotPasswordForm />
      </AuthPageContent>
    </>
  );
}
