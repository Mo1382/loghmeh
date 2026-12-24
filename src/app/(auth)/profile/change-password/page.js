import { redirect } from "next/navigation";

import { LockIcon } from "@/components/icons";

import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";
import ChangePasswordForm from "@/components/ui/Form/ChangePasswordForm";

import { connectDB } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session-resolver";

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
  // Connect to MongoDB before resolving the authenticated User.
  await connectDB();

  // Resolve the User exclusively from the current browser Session.
  const currentUser = await getCurrentUser();

  // Only authenticated Users can access this page.
  if (!currentUser) {
    redirect("/login");
  }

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
