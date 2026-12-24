import { LockIcon, ProfileIcon } from "@/components/icons";

import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";
import PasswordSuccessCard from "@/components/ui/Feedback/PasswordSuccessCard";

import { requireAuthenticatedUser } from "@/lib/auth/require-authenticated-user";

/*
 * ============================================================================
 * Metadata
 * ============================================================================
 */

export const metadata = {
  title: "تغییر رمز عبور",
  description: "رمز عبور حساب کاربری شما با موفقیت تغییر کرد.",
};

/*
 * ============================================================================
 * Change Password Success Page
 * ============================================================================
 */

export default async function ChangePasswordSuccessPage() {
  await requireAuthenticatedUser();

  return (
    <>
      <AuthDesktopIllustration />

      <AuthPageContent
        title="تغییر رمز عبور"
        icon={LockIcon}
        headingId="change-password-success-heading"
      >
        <PasswordSuccessCard
          title="رمز عبور شما با موفقیت تغییر کرد."
          description="از این پس با رمز عبور جدیدتان وارد حساب شوید. اکنون می‌توانید به پروفایل خود بازگردید."
          actionHref="/profile"
          actionLabel="پروفایل"
          actionIcon={ProfileIcon}
        />
      </AuthPageContent>
    </>
  );
}
