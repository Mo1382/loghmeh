import { RefreshIcon } from "@/components/icons";

import AuthPageContent from "@/components/ui/Auth/AuthPageContent";
import AuthDesktopIllustration from "@/components/ui/Auth/AuthDesktopIllustration";
import PasswordSuccessCard from "@/components/ui/Feedback/PasswordSuccessCard";

export const metadata = {
  title: "بازیابی رمز عبور",
  description: "رمز عبور حساب کاربری شما با موفقیت بازیابی شد.",
};

export default function ResetPasswordSuccessPage() {
  return (
    <>
      <AuthDesktopIllustration />

      <AuthPageContent
        title="بازیابی رمز عبور"
        icon={RefreshIcon}
        headingId="reset-password-heading"
      >
        <PasswordSuccessCard title="رمز عبور شما با موفقیت بازیابی شد." />
      </AuthPageContent>
    </>
  );
}
