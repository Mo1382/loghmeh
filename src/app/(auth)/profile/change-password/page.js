import { LockIcon } from "@/components/icons";

import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";
import ChangePasswordForm from "@/components/ui/Form/ChangePasswordForm";

import { requireAuthenticatedUser } from "@/lib/auth/require-authenticated-user";

/*
 * ============================================================================
 * Metadata
 * ============================================================================
 */

export const metadata = {
  title: "تغییر رمز عبور",
  description: "تغییر رمز عبور حساب کاربری در لقمه.",
};

/*
 * ============================================================================
 * Change Password Page
 * ============================================================================
 */

export default async function ChangePasswordPage() {
  await requireAuthenticatedUser();

  return (
    <>
      <AuthDesktopIllustration />

      <AuthPageContent
        title="تغییر رمز عبور"
        icon={LockIcon}
        headingId="change-password-heading"
      >
        <ChangePasswordForm />
      </AuthPageContent>
    </>
  );
}
